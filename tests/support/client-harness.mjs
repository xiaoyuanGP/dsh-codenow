// Deterministic mini React hook runtime + fake DOM + module loader for differential client tests.
// No external dependencies. Plain Node .mjs, runs both baseline and candidate bundles symmetrically.
import vm from 'node:vm'
import { setImmediate as hostSetImmediate } from 'node:timers'

const FIXED_EPOCH = Date.UTC(2026, 3, 15, 8, 30, 0) // 2026-04-15T08:30:00Z — fixed wall clock for both sides

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k)

function depsChanged(prev, next) {
  if (next === undefined) return true
  if (!prev || prev.length !== next.length) return true
  for (let i = 0; i < next.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true
  }
  return false
}

function deepClone(value) {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    const out = []
    for (const item of value) out.push(deepClone(item))
    return out
  }
  const out = {}
  for (const key of Object.keys(value)) {
    if (key === '__proto__') continue
    out[key] = deepClone(value[key])
  }
  return out
}

function matchesSelector(el, selector) {
  if (!el || el.nodeType === 3) return false
  let sel = String(selector).trim()
  const notMatch = sel.match(/:not\(([^)]+)\)$/)
  if (notMatch) {
    if (matchesSelector(el, notMatch[1])) return false
    sel = sel.slice(0, notMatch.index).trim()
  }
  const tagMatch = sel.match(/^[a-zA-Z][a-zA-Z0-9-]*|^\*/)
  if (tagMatch) {
    const tag = tagMatch[0]
    if (tag !== '*' && el.tagName !== tag.toUpperCase()) return false
    sel = sel.slice(tagMatch[0].length).trim()
  } else if (sel === '') {
    return true
  }
  const rest = sel.match(/(\[[^\]]+\]|\.[a-zA-Z0-9_-]+)/g) ?? []
  for (const token of rest) {
    if (token.startsWith('.')) {
      const classes = String(el.getAttribute('class') ?? '').split(/\s+/)
      if (!classes.includes(token.slice(1))) return false
    } else {
      const inner = token.slice(1, -1)
      const eq = inner.indexOf('=')
      if (eq === -1) {
        if (!el.hasAttribute(inner.trim())) return false
      } else {
        const attr = inner.slice(0, eq).trim()
        const val = inner.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '')
        if (el.getAttribute(attr) !== val) return false
      }
    }
  }
  return true
}

class FakeElement {
  constructor(tag, doc, label) {
    this.nodeType = 1
    this.tagName = String(tag || 'div').toUpperCase()
    this.ownerDocument = doc
    this.__label = label ?? null
    this.style = {}
    this.dataset = {}
    this.attributes = {}
    this.__imperativeAttrs = {}
    this.childNodes = []
    this.parentNode = null
    this.parentElement = null
    this.isConnected = label != null // head/body/html/container start connected; created divs don't
    this.textContent = ''
    this.disabled = false
    this.clientWidth = 1200
    this.clientHeight = 480
    this.scrollHeight = 1200
    this.scrollTop = 0
    this.__listeners = new Map()
    this.focusCalls = 0
  }

  get className() {
    return this.attributes.class ?? ''
  }

  set className(v) {
    this.attributes.class = String(v)
  }

  setAttribute(name, value) {
    const v = String(value)
    this.attributes[name] = v
    this.__imperativeAttrs[name] = v
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
      this.dataset[key] = v
    }
    if (name === 'class') this.className = v
  }

  getAttribute(name) {
    return hasOwn(this.attributes, name) ? this.attributes[name] : null
  }

  hasAttribute(name) {
    return hasOwn(this.attributes, name)
  }

  removeAttribute(name) {
    delete this.attributes[name]
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
      delete this.dataset[key]
    }
  }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child)
    this.childNodes.push(child)
    child.parentNode = this
    child.parentElement = this
    child.isConnected = this.isConnected
    return child
  }

  insertBefore(child, ref) {
    if (child.parentNode) child.parentNode.removeChild(child)
    const idx = ref ? this.childNodes.indexOf(ref) : -1
    if (idx === -1) this.childNodes.push(child)
    else this.childNodes.splice(idx, 0, child)
    child.parentNode = this
    child.parentElement = this
    child.isConnected = this.isConnected
    return child
  }

  removeChild(child) {
    const idx = this.childNodes.indexOf(child)
    if (idx !== -1) this.childNodes.splice(idx, 1)
    child.parentNode = null
    child.parentElement = null
    child.isConnected = false
    return child
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this)
  }

  querySelectorAll(selector) {
    const out = []
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType !== 1) continue
        if (matchesSelector(child, selector)) out.push(child)
        walk(child)
      }
    }
    walk(this)
    return out
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null
  }

  focus() {
    this.focusCalls += 1
    if (this.ownerDocument) this.ownerDocument.activeElement = this
  }

  blur() {
    if (this.ownerDocument && this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = this.ownerDocument.body
    }
  }

  getBoundingClientRect() {
    return { x: 0, y: 0, top: 0, left: 0, right: this.clientWidth, bottom: this.clientHeight, width: this.clientWidth, height: this.clientHeight }
  }

  addEventListener(type, fn) {
    if (!this.__listeners.has(type)) this.__listeners.set(type, new Set())
    this.__listeners.get(type).add(fn)
  }

  removeEventListener(type, fn) {
    this.__listeners.get(type)?.delete(fn)
  }

  dispatchEvent(event) {
    event.target = event.target ?? this
    event.currentTarget = this
    for (const fn of [...(this.__listeners.get(event.type) ?? [])]) fn(event)
  }
}

export function createHarness(options = {}) {
  let now = FIXED_EPOCH
  let timerSeq = 0
  const timers = new Map() // id -> { id, cb, ms, interval, nextAt }

  let resizeSeq = 0
  const resizeObservers = new Set()
  const mutationObservers = new Set()
  const mediaQueries = new Map() // query -> { query, matches, listeners: Set }
  const winListeners = new Map()
  const docListeners = new Map()

  let currentFiber = null
  let rootFiber = null
  let allFibers = new Set()
  let rendering = false
  let needsRender = false
  let mounted = false
  let unmounted = false
  let tree = []
  const knownDoms = new Set()
  const knownRefDoms = new Map() // dom -> ref
  const refsToCommit = new Map() // dom -> ref

  let loadedModule = null
  const registrations = new Map() // slot name -> { desc, Comp }
  const registrationsList = []
  const rpcLog = []

  // router(endpoint, payload, meta) -> result object (sync or Promise) or throws Error
  const router = options.rpc ?? (() => ({ ok: true, value: {} }))

  const env = {
    darkMedia: options.darkMedia ?? false,
    computedColor: options.computedColor ?? 'rgb(30, 30, 30)',
  }

  function makeEvent(target, extra = {}) {
    const ev = {
      type: extra.type ?? 'event',
      target: extra.target ?? target,
      currentTarget: target,
      defaultPrevented: false,
      propagationStopped: false,
      shiftKey: Boolean(extra.shiftKey),
      key: extra.key,
      ...extra,
    }
    ev.preventDefault = () => {
      ev.defaultPrevented = true
    }
    ev.stopPropagation = () => {
      ev.propagationStopped = true
    }
    ev.stopImmediatePropagation = ev.stopPropagation
    return ev
  }

  const doc = {
    visibilityState: options.visibilityState ?? 'visible',
    activeElement: null,
    createElement(tag) {
      return new FakeElement(tag, doc)
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text), childNodes: [] }
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set())
      docListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn)
    },
    querySelector(sel) {
      return doc.documentElement.querySelector(sel)
    },
    querySelectorAll(sel) {
      return doc.documentElement.querySelectorAll(sel)
    },
  }
  doc.documentElement = new FakeElement('html', doc, 'html')
  doc.head = new FakeElement('head', doc, 'head')
  doc.body = new FakeElement('body', doc, 'body')
  doc.documentElement.isConnected = true
  doc.head.isConnected = true
  doc.body.isConnected = true
  doc.documentElement.appendChild(doc.head)
  doc.documentElement.appendChild(doc.body)
  doc.activeElement = doc.body

  function getMql(query) {
    if (!mediaQueries.has(query)) {
      mediaQueries.set(query, {
        query,
        media: query,
        get matches() {
          return query.includes('dark') ? env.darkMedia : false
        },
        onchange: null,
        listeners: new Set(),
        addEventListener(type, fn) {
          if (type === 'change') this.listeners.add(fn)
        },
        removeEventListener(type, fn) {
          if (type === 'change') this.listeners.delete(fn)
        },
        addListener(fn) {
          this.listeners.add(fn)
        },
        removeListener(fn) {
          this.listeners.delete(fn)
        },
        dispatchEvent(ev) {
          for (const fn of [...this.listeners]) fn(ev)
          return true
        },
      })
    }
    return mediaQueries.get(query)
  }

  class FakeResizeObserver {
    constructor(cb) {
      this.cb = cb
      this.targets = new Set()
      this.disconnected = false
      resizeObservers.add(this)
    }
    observe(el) {
      this.targets.add(el)
    }
    unobserve(el) {
      this.targets.delete(el)
    }
    disconnect() {
      this.targets.clear()
      this.disconnected = true
      resizeObservers.delete(this)
    }
  }

  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb
      this.records = []
      this.disconnected = false
      mutationObservers.add(this)
    }
    observe(target, opts) {
      this.records.push({ target, opts })
    }
    takeRecords() {
      return []
    }
    disconnect() {
      this.records = []
      this.disconnected = true
      mutationObservers.delete(this)
    }
  }

  class FakeDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(now)
      else super(...args)
    }
    static now() {
      return now
    }
  }

  function fakeSetTimeout(cb, ms = 0, ...args) {
    const delay = Math.max(0, Number(ms) || 0)
    const id = ++timerSeq
    timers.set(id, { id, cb: () => cb(...args), ms: delay, interval: false, nextAt: now + delay })
    return id
  }
  function fakeSetInterval(cb, ms = 0, ...args) {
    const delay = Math.max(1, Number(ms) || 0)
    const id = ++timerSeq
    timers.set(id, { id, cb: () => cb(...args), ms: delay, interval: true, nextAt: now + delay })
    return id
  }
  function fakeClearTimer(id) {
    timers.delete(id)
  }

  async function fetchStub(url, init = {}) {
    const parsed = init.body ? JSON.parse(init.body) : {}
    const endpoint = String(url).replace(/^\/codenow\//, '')
    rpcLog.push({
      transport: 'fetch',
      url: String(url),
      method: init.method ?? 'GET',
      headers: deepClone(init.headers ?? {}),
      credentials: init.credentials ?? null,
      type: parsed.type,
      methodField: parsed.method,
      rpcId: '<rpcId>',
      endpoint,
      payload: deepClone(parsed.payload),
    })
    const result = await Promise.resolve().then(() => router(endpoint, parsed.payload, { transport: 'fetch', url: String(url) }))
    if (result && typeof result === 'object' && result.__httpError != null) {
      const status = result.__httpError
      const text = result.text ?? ''
      return {
        ok: false,
        status,
        statusText: result.statusText ?? 'HTTP Error',
        text: async () => text,
        json: async () => ({}),
      }
    }
    const body = result && typeof result === 'object' && '__rawBody' in result
      ? result.__rawBody
      : { type: 'server-response', result }
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => JSON.stringify(body),
      json: async () => body,
    }
  }

  const win = {
    __label: 'window',
    document: doc,
    navigator: { userAgent: 'client-harness/1.0' },
    innerWidth: options.innerWidth ?? 1440,
    innerHeight: options.innerHeight ?? 900,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimer,
    setInterval: fakeSetInterval,
    clearInterval: fakeClearTimer,
    ResizeObserver: options.noResizeObserver ? undefined : FakeResizeObserver,
    MutationObserver: options.noMutationObserver ? undefined : FakeMutationObserver,
    matchMedia: (q) => getMql(q),
    getComputedStyle: (el) => ({ color: env.computedColor, ...(el?.style ?? {}) }),
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set())
      winListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn)
    },
    dispatchEvent(ev) {
      for (const fn of [...(winListeners.get(ev.type) ?? [])]) fn(ev)
    },
    __ModuleLoader__: {
      load(mod) {
        loadedModule = mod
      },
    },
  }
  win.window = win
  doc.defaultView = win

  // ---- Mini React hook runtime ----
  function createFiber(type) {
    const fiber = {
      type,
      hooks: [],
      hookIndex: 0,
      pendingEffects: [],
      childFibers: new Map(),
      domCache: new Map(),
      touchChildren: new Set(),
      touchDom: new Set(),
      pendingRefs: new Map(),
      alive: true,
    }
    allFibers.add(fiber)
    return fiber
  }

  function unmountFiber(fiber) {
    if (!fiber || !fiber.alive) return
    fiber.alive = false
    for (let i = fiber.hooks.length - 1; i >= 0; i -= 1) {
      const hook = fiber.hooks[i]
      if (hook && typeof hook.cleanup === 'function') {
        const cleanup = hook.cleanup
        hook.cleanup = undefined
        cleanup()
      }
    }
    fiber.pendingEffects = []
  }

  function makeHookScope(owner) {
    // owner is a fiber or rootScope object with childFibers/domCache/touch sets
    return {
      childFibers: owner.childFibers,
      domCache: owner.domCache,
      touchChildren: owner.touchChildren,
      touchDom: owner.touchDom,
    }
  }

  function normalizeChildren(input, out = []) {
    if (input === null || input === undefined || typeof input === 'boolean') return out
    if (Array.isArray(input)) {
      for (const item of input) normalizeChildren(item, out)
      return out
    }
    out.push(input)
    return out
  }

  // Like React's child positions: null/boolean children keep their positional slot
  // so a conditional sibling toggling null <-> element never shifts sibling indices.
  function flattenRawChildren(input, out = []) {
    if (Array.isArray(input)) {
      for (const item of input) flattenRawChildren(item, out)
      return out
    }
    out.push(input)
    return out
  }

  function createElement(type, props, ...children) {
    const nextProps = {}
    let key = null
    let ref = null
    if (props) {
      for (const k of Object.keys(props)) {
        if (k === 'key') {
          key = props[k] == null ? null : String(props[k])
        } else if (k === 'ref') {
          ref = props[k]
        } else {
          nextProps[k] = props[k]
        }
      }
    }
    if (children.length > 0) {
      nextProps.children = children.length === 1 ? children[0] : children
    } else if (hasOwn(props ?? {}, 'children')) {
      nextProps.children = props.children
    }
    return { $$type: 'el', type, key, ref, props: nextProps }
  }

  const Fragment = Symbol('react.fragment')

  function renderNode(node, scope, slotKey, out) {
    if (node === null || node === undefined || typeof node === 'boolean') return
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        renderNode(node[i], scope, `${slotKey}.${i}`, out)
      }
      return
    }
    if (typeof node === 'string' || typeof node === 'number') {
      out.push(String(node))
      return
    }
    if (node.$$portal) {
      const containerLabel = node.container?.__label ?? 'body'
      const kids = []
      const childList = normalizeChildren(node.children)
      for (let i = 0; i < childList.length; i += 1) {
        const child = childList[i]
        const sub = `${slotKey}.p${i}${child?.key != null ? 'k' + child.key : ''}`
        renderNode(child, scope, sub, kids)
      }
      out.push({ kind: 'portal', containerLabel, container: node.container ?? doc.body, children: kids })
      return
    }
    if (node.type === Fragment) {
      const childList = flattenRawChildren(node.props?.children)
      for (let i = 0; i < childList.length; i += 1) {
        const child = childList[i]
        const sub = `${slotKey}.f${i}${child?.key != null ? 'k' + child.key : ''}`
        renderNode(child, scope, sub, out)
      }
      return
    }
    if (typeof node.type === 'function') {
      const mapKey = node.key != null ? `k:${node.key}` : `i:${slotKey}`
      scope.touchChildren.add(mapKey)
      let fiber = scope.childFibers.get(mapKey)
      if (fiber && fiber.type !== node.type) {
        unmountFiber(fiber)
        fiber = null
      }
      if (!fiber) {
        fiber = createFiber(node.type)
        scope.childFibers.set(mapKey, fiber)
      }
      const prevFiber = currentFiber
      currentFiber = fiber
      fiber.hookIndex = 0
      fiber.pendingEffects = []
      fiber.touchChildren = new Set()
      fiber.touchDom = new Set()
      const childScope = makeHookScope(fiber)
      let rendered
      try {
        rendered = node.type(node.props ?? {})
      } finally {
        currentFiber = prevFiber
      }
      const childOut = []
      const childList = normalizeChildren(rendered)
      for (let i = 0; i < childList.length; i += 1) {
        const child = childList[i]
        const sub = `${i}${child?.key != null ? 'k' + child.key : ''}`
        renderNode(child, childScope, sub, childOut)
      }
      // Prune fibers/dom caches directly owned by this fiber that did not re-render.
      for (const [k, subFiber] of [...fiber.childFibers.entries()]) {
        if (!fiber.touchChildren.has(k)) {
          unmountFiber(subFiber)
          fiber.childFibers.delete(k)
        }
      }
      for (const k of [...fiber.domCache.keys()]) {
        if (!fiber.touchDom.has(k)) fiber.domCache.delete(k)
      }
      for (const childNode of childOut) out.push(childNode)
      return
    }
    if (typeof node.type === 'string') {
      const domKey = `i:${slotKey}`
      scope.touchDom.add(domKey)
      let dom = scope.domCache.get(domKey)
      if (!dom || dom.tagName !== node.type.toUpperCase()) {
        dom = new FakeElement(node.type, doc)
        scope.domCache.set(domKey, dom)
      }
      knownDoms.add(dom)
      dom.__props = node.props ?? {}
      dom.disabled = Boolean(node.props?.disabled)
      dom.attributes = {}
      dom.dataset = {}
      for (const [pk, pv] of Object.entries(node.props ?? {})) {
        if (pk === 'children' || pk === 'style' || pk === 'ref' || pk === 'key' || typeof pv === 'function') continue
        const attr = pk === 'className' ? 'class' : pk === 'htmlFor' ? 'for' : pk
        if (pv === true) {
          dom.attributes[attr] = ''
        } else if (pv !== false && pv !== null && pv !== undefined) {
          dom.attributes[attr] = String(pv)
        }
        if (attr.startsWith('data-')) {
          const dkey = attr.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
          dom.dataset[dkey] = pv === true ? 'true' : pv === false || pv == null ? '' : String(pv)
        }
      }
      const childOut = []
      const props = node.props ?? {}
      const childList = flattenRawChildren(props.children)
      for (let i = 0; i < childList.length; i += 1) {
        const child = childList[i]
        const sub = `${i}${child?.key != null ? 'k' + child.key : ''}`
        renderNode(child, scope, `${slotKey}.${sub}`, childOut)
      }
      const hostNode = { kind: 'host', tag: node.type, key: node.key, props, ref: node.ref ?? null, dom, children: childOut }
      if (hostNode.ref) refsToCommit.set(dom, hostNode.ref)
      out.push(hostNode)
    }
  }

  const rootContainer = new FakeElement('div', doc, 'root-container')
  rootContainer.isConnected = true
  rootContainer.parentNode = doc.body
  rootContainer.parentElement = doc.body

  function syncDom() {
    const visited = new Set()
    const portalDoms = new Map() // target container -> Set of direct host doms

    function linkHostTree(nodes, hostParentDom) {
      const direct = []
      for (const child of nodes) {
        if (typeof child === 'string') continue
        if (child.kind === 'portal') {
          const target = child.container ?? doc.body
          if (!portalDoms.has(target)) portalDoms.set(target, new Set())
          const pDirect = linkHostTree(child.children, target)
          for (const d of pDirect) portalDoms.get(target).add(d)
          continue
        }
        if (child.kind === 'host') {
          visited.add(child.dom)
          direct.push(child.dom)
          const kids = linkHostTree(child.children, child.dom)
          child.dom.childNodes = kids
          for (const k of kids) {
            k.parentNode = child.dom
            k.parentElement = child.dom
            k.isConnected = true
          }
        }
      }
      return direct
    }

    const rootDoms = linkHostTree(tree, rootContainer)
    rootContainer.childNodes = rootDoms
    for (const d of rootDoms) {
      d.parentNode = rootContainer
      d.parentElement = rootContainer
      d.isConnected = true
    }

    for (const [container, set] of portalDoms) {
      for (const d of set) {
        d.parentNode = container
        d.parentElement = container
        d.isConnected = true
      }
      if (container !== doc.body) {
        container.childNodes = [...(container.childNodes.filter((n) => !set.has(n))), ...set]
      }
    }
    doc.body.childNodes = [rootContainer, ...(portalDoms.get(doc.body) ? [...portalDoms.get(doc.body)] : [])]

    for (const dom of knownDoms) {
      if (!visited.has(dom)) {
        dom.isConnected = false
        dom.parentNode = null
        dom.parentElement = null
      }
    }
  }

  function commitRefsAndEffects(visitFibers) {
    // Ref detachment for removed doms
    for (const [dom, ref] of [...knownRefDoms.entries()]) {
      if (!refsToCommit.has(dom) || refsToCommit.get(dom) !== ref) {
        if (typeof ref === 'function') ref(null)
        else if (ref && typeof ref === 'object') ref.current = null
        knownRefDoms.delete(dom)
      }
    }
    for (const [dom, ref] of refsToCommit.entries()) {
      if (knownRefDoms.get(dom) !== ref) {
        if (typeof ref === 'function') ref(dom)
        else if (ref && typeof ref === 'object') ref.current = dom
        knownRefDoms.set(dom, ref)
      } else if (ref && typeof ref === 'object') {
        ref.current = dom
      }
    }
    refsToCommit.clear()

    // Passive effects: run children before parents (reverse render visit order).
    const ordered = [...visitFibers].reverse()
    for (const fiber of ordered) {
      if (!fiber.alive || fiber.pendingEffects.length === 0) continue
      const pending = fiber.pendingEffects.slice()
      fiber.pendingEffects = []
      for (const hook of pending) {
        if (!fiber.alive) continue
        if (typeof hook.cleanup === 'function') {
          const cleanup = hook.cleanup
          hook.cleanup = undefined
          cleanup()
        }
        const cleanup = hook.cb()
        hook.cleanup = typeof cleanup === 'function' ? cleanup : undefined
        hook.deps = hook.nextDeps === undefined ? undefined : [...hook.nextDeps]
      }
    }
  }

  let lastVisitFibers = []
  function renderRoot() {
    if (!mounted || unmounted) return
    if (rendering) throw new Error('Recursive render in harness')
    rendering = true
    needsRender = false
    refsToCommit.clear()
    const visitSet = new Set()
    const rootScope = {
      childFibers: rootFiber.childFibers,
      domCache: rootFiber.domCache,
      touchChildren: new Set(),
      touchDom: new Set(),
    }
    // Track rendered fibers by wrapping: after render, live fibers are all fibers reachable from childFibers maps.
    const out = []
    try {
      renderNode(rootElement, rootScope, 'root', out)
      tree = out
      // Collect reachable live fibers from fiber graph
      const stack = [...rootFiber.childFibers.values()]
      while (stack.length) {
        const f = stack.pop()
        if (!f || !f.alive || visitSet.has(f)) continue
        visitSet.add(f)
        for (const cf of f.childFibers.values()) stack.push(cf)
      }
      for (const f of [...allFibers]) {
        if (!visitSet.has(f)) {
          unmountFiber(f)
          allFibers.delete(f)
        }
      }
      syncDom()
      lastVisitFibers = [...visitSet]
      commitRefsAndEffects(lastVisitFibers)
    } finally {
      rendering = false
    }
  }

  let rootElement = null

  function useState(initial) {
    const fiber = currentFiber
    if (!fiber) throw new Error('useState outside component render')
    const idx = fiber.hookIndex++
    if (!(idx in fiber.hooks)) {
      fiber.hooks[idx] = { value: typeof initial === 'function' ? initial() : initial }
    }
    const hook = fiber.hooks[idx]
    if (!hook.set) {
      hook.set = (action) => {
        const next = typeof action === 'function' ? action(hook.value) : action
        if (!Object.is(next, hook.value)) {
          hook.value = next
          needsRender = true
        }
      }
    }
    return [hook.value, hook.set]
  }

  function useRef(initial) {
    const fiber = currentFiber
    if (!fiber) throw new Error('useRef outside component render')
    const idx = fiber.hookIndex++
    if (!(idx in fiber.hooks)) fiber.hooks[idx] = { current: initial }
    return fiber.hooks[idx]
  }

  function useMemo(factory, deps) {
    const fiber = currentFiber
    if (!fiber) throw new Error('useMemo outside component render')
    const idx = fiber.hookIndex++
    const prev = fiber.hooks[idx]
    if (!prev || depsChanged(prev.deps, deps)) {
      const entry = { value: factory(), deps: deps === undefined ? undefined : [...deps] }
      fiber.hooks[idx] = entry
      return entry.value
    }
    return prev.value
  }

  function useCallback(fn, deps) {
    return useMemo(() => fn, deps)
  }

  function useEffect(cb, deps) {
    const fiber = currentFiber
    if (!fiber) throw new Error('useEffect outside component render')
    const idx = fiber.hookIndex++
    let hook = fiber.hooks[idx]
    if (!hook) {
      hook = { deps: undefined, nextDeps: deps, cb, cleanup: undefined }
      fiber.hooks[idx] = hook
      fiber.pendingEffects.push(hook)
    } else if (depsChanged(hook.deps, deps)) {
      hook.cb = cb
      hook.nextDeps = deps
      fiber.pendingEffects.push(hook)
    }
  }

  function createPortal(children, container) {
    return { $$portal: true, container, children }
  }

  const React = {
    createElement,
    useState,
    useRef,
    useMemo,
    useCallback,
    useEffect,
    useLayoutEffect: useEffect,
    Fragment,
    version: '18.3.0-harness',
  }

  function requireFn(name) {
    if (name === 'react') return React
    if (name === 'react-dom') {
      if (options.noReactDom) throw new Error("Cannot find module 'react-dom'")
      return { createPortal: options.noCreatePortal ? undefined : createPortal }
    }
    throw new Error(`Unsupported require('${name}') in client harness`)
  }

  const sandbox = {
    window: win,
    document: doc,
    navigator: win.navigator,
    fetch: fetchStub,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimer,
    setInterval: fakeSetInterval,
    clearInterval: fakeClearTimer,
    ResizeObserver: options.noResizeObserver ? undefined : FakeResizeObserver,
    MutationObserver: options.noMutationObserver ? undefined : FakeMutationObserver,
    getComputedStyle: win.getComputedStyle,
    matchMedia: win.matchMedia,
    Date: FakeDate,
    console,
  }
  vm.createContext(sandbox)

  let codeEvaluated = false

  const ctx = {
    inject(deps, cb) {
      const mode = options.connectionMode ?? 'rpc'
      if (mode === 'never-call') return
      cb({
        get(name) {
          if (name !== 'connection' || mode === 'none') return undefined
          if (mode === 'noRpc') return {}
          return {
            rpc: {
              call(channel, endpoint, payload) {
                rpcLog.push({
                  transport: 'connection',
                  channel,
                  endpoint,
                  payload: deepClone(payload),
                })
                return Promise.resolve().then(() => router(endpoint, payload, { transport: 'connection', channel }))
              },
            },
          }
        },
      })
    },
    slots: {
      inject(name, fn) {
        fn()
      },
      register(desc, Comp) {
        registrations.set(desc.name, { desc, Comp })
        registrationsList.push({ desc, Comp })
      },
    },
  }

  function flush(maxPasses = 50) {
    if (unmounted) return
    for (let pass = 0; pass < maxPasses; pass += 1) {
      if (needsRender || !mounted) {
        if (unmounted) return
        renderRoot()
      }
      // If effects scheduled state updates (or timers/observers scheduled renders), loop again.
      if (!needsRender) return
    }
    throw new Error(`Harness flush exceeded ${maxPasses} passes (possible infinite render/effect loop)`)
  }

  async function settle(turns = 12) {
    for (let i = 0; i < turns; i += 1) {
      await new Promise((resolve) => hostSetImmediate(resolve))
      flush()
    }
    flush()
  }

  function mount(CompOrElement, props = {}) {
    if (mounted) throw new Error('Harness already mounted')
    mounted = true
    unmounted = false
    rootFiber = createFiber('root')
    needsRender = true
    if (CompOrElement && typeof CompOrElement === 'object' && CompOrElement.$$type === 'el') {
      rootElement = CompOrElement
    } else {
      rootElement = createElement(CompOrElement, props)
    }
    flush()
    return harness
  }

  function unmount() {
    if (unmounted) return harness
    for (const f of [...allFibers].reverse()) unmountFiber(f)
    allFibers.clear()
    for (const [dom, ref] of [...knownRefDoms.entries()]) {
      if (typeof ref === 'function') ref(null)
      else if (ref && typeof ref === 'object') ref.current = null
      dom.isConnected = false
    }
    knownRefDoms.clear()
    for (const dom of knownDoms) dom.isConnected = false
    tree = []
    unmounted = true
    mounted = false
    return harness
  }

  function serializeNodes(nodes) {
    const out = []
    const push = (item) => {
      if (item === null || item === undefined) return
      const prev = out.length ? out[out.length - 1] : undefined
      if (typeof item === 'string' && typeof prev === 'string') {
        out[out.length - 1] = prev + item
      } else {
        out.push(item)
      }
    }
    const visit = (node) => {
      if (node === null || node === undefined || typeof node === 'boolean') return
      if (typeof node === 'string' || typeof node === 'number') {
        push(String(node))
        return
      }
      if (Array.isArray(node)) {
        for (const n of node) visit(n)
        return
      }
      if (node.kind === 'portal') {
        const kids = []
        for (const c of node.children) collectSerialized(c, kids)
        push({ portal: true, target: node.containerLabel, children: kids })
        return
      }
      if (node.kind === 'host') {
        const propsOut = {}
        const handlers = []
        const props = node.props ?? {}
        for (const key of Object.keys(props).sort()) {
          if (key === 'children' || key === 'ref' || key === 'key') continue
          const value = props[key]
          if (value === undefined) continue
          if (typeof value === 'function' && /^on[A-Z]/.test(key)) {
            handlers.push(key)
            continue
          }
          if (typeof value === 'function') {
            handlers.push(key)
            continue
          }
          propsOut[key] = deepClone(value)
        }
        const domAttrs = {}
        for (const key of Object.keys(node.dom.__imperativeAttrs).sort()) {
          domAttrs[key] = node.dom.__imperativeAttrs[key]
        }
        const kids = []
        for (const c of node.children) collectSerialized(c, kids)
        const entry = {
          tag: node.tag,
          key: node.key ?? null,
          props: propsOut,
          handlers,
          children: kids,
        }
        if (Object.keys(domAttrs).length > 0) entry.domAttrs = domAttrs
        push(entry)
      }
    }
    const collectSerialized = (node, target) => {
      const before = out.length
      visit(node)
      while (out.length > before) target.push(out.pop())
    }
    for (const n of nodes) visit(n)
    return out
  }

  function snapshot() {
    flush()
    const styles = []
    for (const child of doc.head.childNodes) {
      if (child.tagName === 'STYLE') {
        styles.push({ attrs: deepClone(child.__imperativeAttrs), textContent: String(child.textContent) })
      }
    }
    return {
      styles,
      tree: serializeNodes(tree),
    }
  }

  function descriptorSnapshot() {
    return {
      inject: deepClone(currentExports?.inject ?? null),
      slots: registrationsList.map(({ desc }) => {
        const clean = {}
        for (const k of Object.keys(desc).sort()) {
          if (typeof desc[k] === 'function') clean[k] = `fn:${desc[k]()}`
          else clean[k] = deepClone(desc[k])
        }
        return clean
      }),
    }
  }

  // Tree inspection helpers on RAW rendered host tree (live handlers preserved).
  function walk(nodes, fn) {
    for (const n of nodes) {
      if (typeof n === 'string' || n === null || typeof n !== 'object') continue
      fn(n)
      if (n.children?.length) walk(n.children, fn)
    }
  }

  function textOf(node) {
    if (node === null || node === undefined || typeof node === 'boolean') return ''
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(textOf).join('')
    if (!node.children) return ''
    return node.children.map(textOf).join('')
  }

  function findAll(pred, root = null) {
    const out = []
    walk(root ?? tree, (n) => {
      if (pred(n)) out.push(n)
    })
    return out
  }

  function runHandler(handler, ev) {
    if (typeof handler !== 'function') throw new Error('Expected event handler prop to be a function')
    handler(ev)
    flush()
  }

  function clickNode(node, extra = {}) {
    if (!node) throw new Error('clickNode: node not found')
    const ev = makeEvent(node.dom, { type: 'click', ...extra })
    runHandler(node.props.onClick, ev)
    return ev
  }

  function clickButton(labelOrPred, extra = {}, root = null) {
    const pred =
      typeof labelOrPred === 'function'
        ? labelOrPred
        : (n) => n.tag === 'button' && textOf(n).includes(labelOrPred)
    const matches = findAll((n) => n.kind === 'host' && pred(n), root)
    if (!matches.length) {
      throw new Error(`Button not found: ${typeof labelOrPred === 'string' ? labelOrPred : '<predicate>'}`)
    }
    const node = extra.index != null ? matches[extra.index] : matches[0]
    const ev = makeEvent(node.dom, { type: 'click', ...extra })
    runHandler(node.props.onClick, ev)
    return ev
  }

  function changeNode(node, value, extra = {}) {
    if (!node) throw new Error('changeNode: node not found')
    const target = { ...(node.dom ?? {}), value, tagName: node.tag?.toUpperCase(), type: node.props?.type }
    const ev = makeEvent(node.dom, { type: 'change', target, ...extra })
    runHandler(node.props.onChange, ev)
    return ev
  }

  function inputById(id, root = null) {
    const list = findAll((n) => n.kind === 'host' && n.props.id === id, root)
    return list[0] ?? null
  }

  function changeById(id, value) {
    const node = inputById(id)
    if (!node) throw new Error(`Input not found for id=${id}`)
    return changeNode(node, value)
  }

  function keyDownNode(node, key, extra = {}) {
    if (!node) throw new Error('keyDownNode: node not found')
    const ev = makeEvent(node.dom, { type: 'keydown', key, ...extra })
    runHandler(node.props.onKeyDown, ev)
    return ev
  }

  function fireEvent(node, handlerName, extra = {}) {
    if (!node) throw new Error('fireEvent: node not found')
    const ev = makeEvent(node.dom, { type: handlerName, ...extra })
    runHandler(node.props[handlerName], ev)
    return ev
  }

  function fireKey(key, extra = {}) {
    const ev = makeEvent(doc.activeElement ?? doc.body, { type: 'keydown', key, ...extra })
    for (const fn of [...(winListeners.get('keydown') ?? [])]) fn(ev)
    flush()
    return ev
  }

  const harness = {
    fireEvent,
    activeElementInfo() {
      const el = doc.activeElement
      if (!el) return null
      const match = findAll((n) => n.kind === 'host' && n.dom === el)[0]
      return {
        tag: el.tagName ?? null,
        id: (typeof el.getAttribute === 'function' && el.getAttribute('id')) || null,
        text: match ? textOf(match) : String(el.textContent ?? ''),
        isConnected: Boolean(el.isConnected),
      }
    },
    options,
    env,
    window: win,
    document: doc,
    sandbox,
    get code() {
      return options.code
    },
    load() {
      if (!codeEvaluated) {
        vm.runInContext(options.code, sandbox, { filename: options.filename ?? 'client.bundle.js' })
        codeEvaluated = true
      }
      if (!currentExports) {
        if (!loadedModule || typeof loadedModule.factory !== 'function') {
          throw new Error('Bundle did not register module via window.__ModuleLoader__.load')
        }
        currentExports = loadedModule.factory(requireFn)
      }
      return { id: loadedModule.id, exports: currentExports }
    },
    apply() {
      const { exports: mod } = harness.load()
      mod.apply(ctx)
      return mod
    },
    get moduleExports() {
      return currentExports
    },
    get registrations() {
      return registrations
    },
    get tree() {
      return tree
    },
    get rpcLog() {
      return rpcLog
    },
    get timers() {
      return timers
    },
    flush,
    settle,
    mount,
    createElement,
    updateProps(nextProps) {
      if (rootElement && rootElement.$$type === 'el') {
        rootElement = { ...rootElement, props: { ...rootElement.props, ...nextProps } }
        needsRender = true
        flush()
      }
      return harness
    },
    unmount,
    snapshot,
    descriptorSnapshot,
    findAll,
    textOf,
    clickNode,
    clickButton,
    changeNode,
    changeById,
    inputById,
    keyDownNode,
    fireKey,
    serializeNodes,
    advanceTimers(ms) {
      const target = now + ms
      let guard = 0
      while (guard++ < 1000) {
        let next = null
        for (const t of timers.values()) {
          if (t.nextAt <= target && (!next || t.nextAt < next.nextAt || (t.nextAt === next.nextAt && t.id < next.id))) next = t
        }
        if (!next) break
        now = next.nextAt
        if (next.interval) next.nextAt += Math.max(1, next.ms)
        else timers.delete(next.id)
        next.cb()
        flush()
      }
      now = target
      flush()
      return harness
    },
    runIntervals() {
      for (const t of [...timers.values()]) {
        if (t.interval && timers.has(t.id)) {
          t.cb()
          flush()
        }
      }
      return harness
    },
    runTimeouts() {
      const pending = [...timers.values()].filter((t) => !t.interval).sort((a, b) => a.id - b.id)
      for (const t of pending) {
        if (!timers.has(t.id)) continue
        timers.delete(t.id)
        t.cb()
        flush()
      }
      return harness
    },
    setVisibility(state) {
      doc.visibilityState = state
      return harness
    },
    triggerResize(width) {
      for (const ro of [...resizeObservers]) {
        const targets = [...ro.targets]
        for (const t of targets) t.clientWidth = width
        if (targets.length) {
          ro.cb(targets.map((target) => ({ target, contentRect: { width, height: target.clientHeight } })), ro)
        }
      }
      flush()
      return harness
    },
    triggerMutation() {
      for (const mo of [...mutationObservers]) mo.cb([], mo)
      flush()
      return harness
    },
    setDarkMedia(matches) {
      env.darkMedia = matches
      for (const mql of mediaQueries.values()) {
        for (const fn of [...mql.listeners]) fn({ matches, media: mql.query, type: 'change' })
      }
      flush()
      return harness
    },
    setComputedColor(color) {
      env.computedColor = color
      return harness
    },
    setColorScheme(value) {
      doc.documentElement.style.colorScheme = value
      return harness
    },
    setBodyDarkAttr(on) {
      if (on) doc.body.setAttribute('data-ds-dark-theme', '')
      else doc.body.removeAttribute('data-ds-dark-theme')
      return harness
    },
    setActiveElement(el) {
      doc.activeElement = el
    },
    listenerSummary() {
      const countSet = (m) => {
        let n = 0
        for (const s of m.values()) n += s.size
        return n
      }
      let mql = 0
      for (const mq of mediaQueries.values()) mql += mq.listeners.size
      let elListeners = 0
      for (const dom of knownDoms) {
        for (const s of dom.__listeners.values()) if (dom.isConnected) elListeners += s.size
      }
      return {
        window: countSet(winListeners),
        document: countSet(docListeners),
        media: mql,
        element: elListeners,
      }
    },
    resourceCounts() {
      let timeoutCount = 0
      let intervalCount = 0
      for (const t of timers.values()) {
        if (t.interval) intervalCount += 1
        else timeoutCount += 1
      }
      return {
        timeouts: timeoutCount,
        intervals: intervalCount,
        resizeObservers: resizeObservers.size,
        mutationObservers: mutationObservers.size,
        listeners: harness.listenerSummary(),
      }
    },
    activeTimerSnapshot() {
      return [...timers.values()]
        .map((t) => ({ ms: t.ms, interval: t.interval }))
        .sort((a, b) => Number(a.interval) - Number(b.interval) || a.ms - b.ms)
    },
  }

  let currentExports = null
  return harness
}

// Recursive diff finder for readable mismatch reports (returns first `limit` leaf differences).
export function findDiffs(actual, expected, path = '$', diffs = [], limit = 20) {
  if (diffs.length >= limit) return diffs
  if (Object.is(actual, expected)) return diffs
  if (typeof actual !== typeof expected || actual === null || expected === null || typeof actual !== 'object') {
    diffs.push({ path, baseline: summarizeVal(actual), candidate: summarizeVal(expected) })
    return diffs
  }
  if (Array.isArray(actual) !== Array.isArray(expected)) {
    diffs.push({ path, baseline: summarizeVal(actual), candidate: summarizeVal(expected) })
    return diffs
  }
  if (Array.isArray(actual)) {
    if (actual.length !== expected.length) {
      diffs.push({ path: `${path}.length`, baseline: actual.length, candidate: expected.length })
      if (diffs.length >= limit) return diffs
    }
    const len = Math.min(actual.length, expected.length)
    for (let i = 0; i < len && diffs.length < limit; i += 1) {
      findDiffs(actual[i], expected[i], `${path}[${i}]`, diffs, limit)
    }
    return diffs
  }
  const keys = new Set([...Object.keys(actual), ...Object.keys(expected)])
  for (const key of [...keys].sort()) {
    if (diffs.length >= limit) break
    if (!hasOwn(actual, key)) {
      diffs.push({ path: `${path}.${key}`, baseline: '<missing>', candidate: summarizeVal(expected[key]) })
    } else if (!hasOwn(expected, key)) {
      diffs.push({ path: `${path}.${key}`, baseline: summarizeVal(actual[key]), candidate: '<missing>' })
    } else {
      findDiffs(actual[key], expected[key], `${path}.${key}`, diffs, limit)
    }
  }
  return diffs
}

function summarizeVal(v) {
  if (typeof v === 'string' && v.length > 160) return `${v.slice(0, 160)}…(${v.length} chars)`
  if (v !== null && typeof v === 'object') {
    try {
      const s = JSON.stringify(v)
      return s.length > 220 ? `${s.slice(0, 220)}…` : v
    } catch {
      return String(v)
    }
  }
  return v
}

export function textContentOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textContentOf).join('')
  if (!node.children) return ''
  return node.children.map(textContentOf).join('')
}
