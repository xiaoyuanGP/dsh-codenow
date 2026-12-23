import { entriesOf } from './util.ts'
import { DSH_HOME } from './constants.ts'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const EMPTY_USAGE = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, calls: 0, cost: 0 })

export const TREND_DAYS = 30

/** 账本日期键 `YYYY-MM-DD` → 当天 0 点毫秒（只用来自增日期，不参与时区换算）。 */
export function dayKeyMs(key) {
  const hit = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key))
  if (!hit) return null
  const ms = Date.UTC(Number(hit[1]), Number(hit[2]) - 1, Number(hit[3]))
  return Number.isNaN(ms) ? null : ms
}

/** 本地日期键 `YYYY-MM-DD`：trend 的锚点必须是「用户眼里的今天」。 */
export function localDayKey(now = Date.now()) {
  const at = new Date(now)
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
}

/**
 * 自然日窗口：以**本地今天**为锚往回数 30 个自然日，缺的那天标 missing:true。
 * 锚点不能用「账本里最新一天」—— 停用几天后折线右端会停在旧日子，看着像今天也在用；
 * 也不能只排出账本里存在的日期，那样断层看不出来（折线直接连过去）。
 */
export function trendWindow(trend, days = TREND_DAYS, now = Date.now()) {
  const byDate = new Map(trend.map((day) => [day.date, day]))
  const anchorMs = dayKeyMs(localDayKey(now))
  if (anchorMs === null) return []
  const out = []
  for (let i = days - 1; i >= 0; i -= 1) {
    const date = new Date(anchorMs - i * 86400000).toISOString().slice(0, 10)
    out.push(byDate.get(date) ?? { date, missing: true, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0, cost: 0 })
  }
  return out
}

/** 账本 byProviderModel 的 key 是 `provider:model`，模型名自身可能带冒号 → 只按第一个冒号切。 */
export function providerModelOf(key) {
  const at = key.indexOf(':')
  return at === -1 ? { provider: key, model: '' } : { provider: key.slice(0, at), model: key.slice(at + 1) }
}

// 账本 2.8 MB，整份 JSON.parse + 聚合实测 27ms；state 每 4 秒轮询一次，按 mtime:size 印迹缓存。
// 日期键带上本地今天：跨零点后即使账本没写，trend 窗口的锚点也必须跟着变。
let usageCache = null

/** 用量与缓存：直接复用 dsh-cost-meter 的账本，不自己数 token。 */
export function readUsage() {
  const file = join(DSH_HOME, 'storages', 'cost-meter', 'ledger.json')
  let stamp = 'missing'
  try {
    const info = statSync(file)
    stamp = `${info.mtimeMs}:${info.size}:${localDayKey()}`
  } catch {
    stamp = `missing:${localDayKey()}`
  }
  if (usageCache && usageCache.stamp === stamp) return usageCache.value
  const perSession = new Map()
  const byProviderModel = new Map()
  const trend = []
  const totals: any = EMPTY_USAGE()
  let totalsCostCny
  let ledgerFound = false
  let currency = 'USD'
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    ledgerFound = true
    currency = String(parsed?.config?.currency ?? 'USD') || 'USD'
    for (const [date, day] of entriesOf(parsed?.days ?? {})) {
      trend.push({
        date,
        input: Number(day?.input) || 0,
        output: Number(day?.output) || 0,
        cacheRead: Number(day?.cacheRead) || 0,
        cacheWrite: Number(day?.cacheWrite) || 0,
        calls: Number(day?.calls) || 0,
        cost: Number(day?.cost) || 0,
      })
      for (const key of Object.keys(totals)) {
        if (key === 'cost') totals.cost += Number(day?.cost) || 0
        else totals[key] += Number(day?.[key]) || 0
      }
      // costCny 只在账本真给了数值时才算：没见到就保持 undefined（序列化时字段消失），
      // 不能填 0 —— 有些 provider 只有 cost 没有 costCny，填 0 会把「花过钱」显示成 0.0000 CNY。
      if (typeof day?.costCny === 'number' && Number.isFinite(day.costCny)) totalsCostCny = (totalsCostCny ?? 0) + day.costCny
      for (const session of Array.isArray(day?.sessions) ? day.sessions : []) {
        const id = String(session?.id ?? '')
        if (!id) continue
        const acc = perSession.get(id) ?? { ...EMPTY_USAGE(), lastAt: 0, days: 0, cnyDays: 0 }
        for (const key of Object.keys(EMPTY_USAGE())) acc[key] += Number(session?.[key]) || 0
        acc.lastAt = Math.max(acc.lastAt, Number(session?.at) || 0)
        // 会话的 costCny 要「所有贡献它的日记录都带数值」才敢给（见循环后的收尾）：
        // 半截账本凑出来的金额比没有更危险，宁可让前端退回 cost。
        acc.days += 1
        if (typeof session?.costCny === 'number' && Number.isFinite(session.costCny)) {
          acc.costCny = (acc.costCny ?? 0) + session.costCny
          acc.cnyDays += 1
        }
        perSession.set(id, acc)
      }
      // 天级 byProviderModel 只按天累加：session 级里也有同名字段，再叠一次会把用量翻倍。
      // cost 是账本原币种（USD）；costCny 只在账本给了数值时透传累加，没给就不输出该字段。
      for (const [key, model] of entriesOf(day?.byProviderModel ?? {})) {
        const acc = byProviderModel.get(key) ?? { key, ...providerModelOf(key), ...EMPTY_USAGE() }
        for (const field of Object.keys(EMPTY_USAGE())) acc[field] += Number(model?.[field]) || 0
        if (typeof model?.costCny === 'number' && Number.isFinite(model.costCny)) acc.costCny = (acc.costCny ?? 0) + model.costCny
        byProviderModel.set(key, acc)
      }
    }
  } catch {
    // 账本缺失：返回空数据并标记，UI 会如实说明。
  }
  trend.sort((a, b) => a.date.localeCompare(b.date))
  // 收尾 perSession：只有「每个贡献它的日记录都带有限 costCny」才把 costCny 留在行里，
  // 顺手删掉两个内部计数器（不能让它们漏进出参）。
  for (const acc of perSession.values()) {
    const complete = acc.days > 0 && acc.cnyDays === acc.days
    delete acc.days
    delete acc.cnyDays
    if (!complete) delete acc.costCny
  }
  // totals 是**全量**（账本所有天），不是 trend 的 30 天窗口：两者口径不同，别混。
  if (totalsCostCny !== undefined) totals.costCny = totalsCostCny
  const value = {
    ledgerFound,
    currency,
    perSession,
    trend: trendWindow(trend, TREND_DAYS),
    totals,
    byProviderModel: [...byProviderModel.values()].sort((a, b) => b.cost - a.cost),
  }
  usageCache = { stamp, value }
  return value
}
