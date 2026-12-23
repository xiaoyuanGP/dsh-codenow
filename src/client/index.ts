;(window as any).__ModuleLoader__.load({
  id: 'dsh-codenow',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

/**
 * dsh-codenow — Client half。
 *
 * 侧边栏新增「协同工作台」：岗位库、群聊回放、团队任务、
 * 各 agent 的缓存与用量。数据全部来自 Host 半边 `/codenow` RPC。
 */
const CSS = `[data-cn] *, [data-cn] *::before, [data-cn] *::after { box-sizing: border-box; }
[data-cn] button, [data-cn] select, [data-cn] input, [data-cn] tr {
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
}
[data-cn] button:not([role="tab"]):hover:not(:disabled) {
  background: var(--cn-hover) !important;
  border-color: var(--cn-line-strong) !important;
}
[data-cn] button:active:not(:disabled) {
  background: var(--cn-selected) !important;
}
[data-cn] button:disabled { opacity: .5; cursor: not-allowed; }
[data-cn] [aria-busy="true"] { cursor: progress; }
[data-cn] button:focus-visible, [data-cn] select:focus-visible, [data-cn] input:focus-visible, [data-cn] summary:focus-visible, [data-cn] [tabindex="0"]:focus-visible {
  outline: 2px solid var(--cn-accent, #184bc0);
  outline-offset: 3px;
}
[data-cn] input::placeholder { color: var(--cn-text-dim); opacity: 1; }
[data-cn] tbody tr:hover { background: var(--cn-hover); }
[data-cn] .cn-shell { display: grid; grid-template-columns: 192px minmax(0, 1fr); height: 100%; min-height: 0; }
[data-cn] .cn-sidebar { display: flex; flex-direction: column; gap: 28px; min-width: 0; min-height: 0; padding: 26px 16px 20px; background: var(--cn-nav); border-right: 1px solid var(--cn-line); overflow-y: auto; }
[data-cn] .cn-main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
[data-cn] .cn-header { flex-wrap: wrap; justify-content: space-between; background: var(--cn-elevated); border-bottom: 1px solid var(--cn-line-faint); box-shadow: inset 0 1px 0 var(--cn-glass-edge); }
[data-cn].cn-dialog { background: var(--cn-elevated); box-shadow: var(--cn-dialog-shadow); }
@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  [data-cn] .cn-sidebar, [data-cn] .cn-header, [data-cn].cn-dialog { background: var(--cn-glass); -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px); }
  [data-cn].cn-dialog { background: var(--cn-glass-dialog); }
}
@media (prefers-reduced-transparency: reduce) {
  [data-cn] .cn-sidebar, [data-cn] .cn-header, [data-cn].cn-dialog { background: var(--cn-elevated); -webkit-backdrop-filter: none; backdrop-filter: none; }
}
[data-cn] .cn-identity { display: flex; align-items: center; gap: 12px; min-width: 0; }
[data-cn] .cn-brand { width: 44px; height: 44px; padding: 5px; flex-shrink: 0; border: 1px solid var(--cn-line); border-radius: 12px; background: #fff; }
[data-cn] .cn-wordmark { font-size: 17px; font-weight: 700; letter-spacing: -.03em; line-height: 1.4; }
[data-cn] .cn-brand-caption { color: var(--cn-text-dim); font-size: 11px; margin-top: 3px; }
[data-cn] .cn-sidebar-meta { margin-top: auto; padding: 16px 10px 0; border-top: 1px solid var(--cn-line); color: var(--cn-text-dim); font-size: 12px; line-height: 1.8; }
[data-cn] .cn-toolbar { display: flex; align-items: flex-end; gap: 8px; min-width: 0; }
[data-cn] .cn-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
[data-cn] .cn-field-label { color: var(--cn-text-dim); font-size: 12px; font-weight: 500; line-height: 1.5; }
[data-cn] .cn-toolbar select { width: 228px; min-width: 0; text-overflow: ellipsis; }
[data-cn] .cn-tab { text-align: left; }
[data-cn] .cn-tab:hover { color: var(--cn-accent) !important; background: var(--cn-hover) !important; }
[data-cn] .cn-tab[aria-selected="true"] { color: var(--cn-accent) !important; background: var(--cn-selected) !important; box-shadow: inset 3px 0 var(--cn-accent); }
[data-cn] .cn-tab svg { opacity: .75; }
[data-cn] .cn-tab[aria-selected="true"] svg { opacity: 1; }
[data-cn] .cn-section-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
[data-cn] .cn-role-card { display: flex; flex-direction: column; min-width: 0; transition: border-color 140ms ease; }
[data-cn] .cn-role-card:hover { border-color: var(--cn-line-strong) !important; }
[data-cn] .cn-role-card[data-cn-lead="true"] { display: grid; grid-template-columns: minmax(180px, .6fr) minmax(0, 1fr); gap: 0 28px; padding: 24px; border-color: var(--cn-line-strong) !important; background: var(--cn-lead) !important; }
[data-cn] .cn-role-card[data-cn-lead="true"] .cn-role-identity { grid-row: span 2; align-self: center; }
[data-cn] .cn-role-card[data-cn-lead="true"] .cn-role-desc { margin-top: 0; }
[data-cn] .cn-role-card[data-cn-lead="true"] .cn-role-title { font-size: 18px; }
[data-cn] .cn-role-title { margin: 0; font-size: 14px; font-weight: 600; line-height: 1.6; }
[data-cn] .cn-role-desc { margin-top: 12px; font-size: 13px; line-height: 1.8; flex: 1; overflow-wrap: anywhere; }
[data-cn] .cn-role-footer { margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--cn-line-faint); color: var(--cn-text-dim); font-size: 11px; line-height: 1.7; }
[data-cn] .cn-table-scroll { max-width: 100%; min-height: 0; flex-shrink: 0; overflow: auto; border: 1px solid var(--cn-line); border-radius: 12px; background: var(--cn-elevated); }
[data-cn] .cn-table-scroll tbody tr:last-child td { border-bottom: 0 !important; }
[data-cn] .cn-environment { margin: 0 28px; flex-shrink: 0; border-bottom: 1px solid var(--cn-line); font-size: 12px; color: var(--cn-text-dim); }
[data-cn] .cn-environment summary { display: flex; align-items: center; gap: 8px; padding: 11px 0; cursor: pointer; list-style: none; }
[data-cn] .cn-environment summary::-webkit-details-marker { display: none; }
[data-cn] .cn-environment summary::before { content: "›"; font-size: 18px; line-height: 16px; transition: transform 140ms ease; }
[data-cn] .cn-environment[open] summary::before { transform: rotate(90deg); }
[data-cn] .cn-env { gap: 10px 20px; }
[data-cn] [data-cn-state]::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--cn-success); flex-shrink: 0; }
[data-cn] [data-cn-state="missing"] { color: var(--cn-warning); }
[data-cn] [data-cn-state="missing"]::before { background: var(--cn-warning); }
[data-cn] ::-webkit-scrollbar { width: 8px; height: 8px; }
[data-cn] ::-webkit-scrollbar-thumb { background: color-mix(in srgb, currentColor 18%, transparent); border-radius: 8px; border: 2px solid transparent; background-clip: padding-box; }
[data-cn] ::-webkit-scrollbar-thumb:hover { background: color-mix(in srgb, currentColor 30%, transparent); background-clip: padding-box; }
[data-cn] ::-webkit-scrollbar-track { background: transparent; }
@container (max-width: 1000px) {
  [data-cn] .cn-toolbar { width: 100%; }
  [data-cn] .cn-toolbar .cn-field { flex: 1; }
  [data-cn] .cn-toolbar select { width: 100%; }
  [data-cn] .cn-split { flex-direction: column; }
  [data-cn] .cn-session-pane { width: 100% !important; flex: 0 0 auto; }
  [data-cn] .cn-session-list { max-height: 160px; flex: 0 0 auto !important; }
  [data-cn] .cn-chat-pane { min-height: 360px !important; flex-shrink: 0 !important; }
  [data-cn] .cn-stream { min-height: 280px; flex-shrink: 0; }
}
@container (max-width: 760px) {
  [data-cn] .cn-shell { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
  [data-cn] .cn-sidebar { padding: 12px 16px; gap: 12px; border-right: 0; border-bottom: 1px solid var(--cn-line); overflow-y: visible; }
  [data-cn] .cn-brand { width: 34px; height: 34px; padding: 4px; border-radius: 9px; }
  [data-cn] .cn-wordmark { font-size: 16px; }
  [data-cn] .cn-brand-caption { display: none; }
  [data-cn] .cn-sidebar-meta { display: none; }
  [data-cn] .cn-header { padding: 20px 20px 12px !important; gap: 16px !important; }
  [data-cn] .cn-toolbar { width: 100%; margin-left: 0; }
  [data-cn] .cn-tabs { flex-direction: row !important; gap: 4px !important; }
  [data-cn] .cn-tab { flex: 1; justify-content: center; padding: 9px 8px !important; }
  [data-cn] .cn-tab[aria-selected="true"] { box-shadow: inset 0 -2px var(--cn-accent); }
  [data-cn] .cn-environment, [data-cn] .cn-project-status { margin-inline: 20px; }
  [data-cn] .cn-body { padding: 20px 20px 28px !important; }
  [data-cn] .cn-role-card[data-cn-lead="true"] { display: flex; gap: 0; padding: 20px; }
  [data-cn] .cn-role-card[data-cn-lead="true"] .cn-role-desc { margin-top: 12px; }
}
@container (max-width: 520px) {
  [data-cn] .cn-sidebar { padding-inline: 12px; }
  [data-cn] .cn-header { padding-inline: 16px !important; }
  [data-cn] .cn-environment, [data-cn] .cn-project-status { margin-inline: 16px; }
  [data-cn] .cn-body { padding-inline: 16px !important; }
  [data-cn] .cn-tab { padding-inline: 6px !important; }
  [data-cn] .cn-tab svg { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  [data-cn] button, [data-cn] select, [data-cn] input, [data-cn] tr, [data-cn] .cn-role-card, [data-cn] summary::before { transition: none; }
}`
const EDGE = 'var(--cn-line, color-mix(in srgb, currentColor 16%, transparent))'
const SOFT = 'var(--cn-surface-3, color-mix(in srgb, currentColor 7%, transparent))'
const MUTED = 'var(--cn-text-dim, color-mix(in srgb, currentColor 62%, transparent))'
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
const BRAND_LOGO = 'data:image/png;base64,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'
const EDGE_STRONG = 'var(--cn-line-strong, color-mix(in srgb, currentColor 22%, transparent))'
const FAINT = 'var(--cn-line-faint, color-mix(in srgb, currentColor 7%, transparent))'
const CARD_BG = 'var(--cn-surface-2, color-mix(in srgb, currentColor 3%, transparent))'
const ACCENT = 'var(--cn-accent, currentColor)'
const SUB: Record<string, string> = { '@e': EDGE, '@E': EDGE_STRONG, '@f': FAINT, '@m': MUTED, '@s': SOFT, '@c': CARD_BG, '@a': ACCENT, '@M': MONO }

const cs = (spec: string, base?: any): Record<string, any> =>
  spec.split(';').reduce((out: Record<string, any>, part) => {
    const i = part.indexOf(':')
    if (i < 0) return out
    const k = part.slice(0, i).trim()
    const v = part.slice(i + 1).trim().replace(/@[eEfmscaM]/g, (m) => SUB[m] || m)
    out[k] = /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v
    return out
  }, base ? { ...base } : {})

const S: Record<string, any> = Object.fromEntries(Object.entries({
  root: 'height:100%;minHeight:0;minWidth:0;fontFamily:"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif;fontSize:13;lineHeight:1.6;containerType:inline-size',
  header: 'display:flex;alignItems:center;gap:12;padding:26px 28px 18px;flexShrink:0',
  title: 'margin:0;fontSize:22;fontWeight:650;lineHeight:1.4;letterSpacing:-0.02em',
  subtitle: 'marginTop:6;fontSize:12;color:@m;lineHeight:1.7',
  tabs: 'display:flex;flexDirection:column;gap:6;flexShrink:0',
  tab: 'display:inline-flex;alignItems:center;gap:10;appearance:none;border:none;background:transparent;color:@m;padding:11px 14px;borderRadius:8;fontSize:13;cursor:pointer;fontFamily:inherit',
  tabOn: 'fontWeight:600',
  body: 'flex:1;minHeight:0;minWidth:0;overflowY:auto;padding:24px 28px 32px;display:flex;flexDirection:column;gap:20',
  btn: 'appearance:none;border:1px solid @e;background:var(--cn-elevated);color:inherit;borderRadius:8;padding:8px 12px;fontSize:12;lineHeight:18px;cursor:pointer;fontFamily:inherit',
  select: 'appearance:auto;boxSizing:border-box;border:1px solid @e;background:var(--cn-elevated);color:inherit;borderRadius:8;padding:7px 10px;minHeight:36;maxWidth:100%;fontSize:12;fontFamily:inherit;cursor:pointer',
  input: 'appearance:none;boxSizing:border-box;width:100%;border:1px solid @e;background:var(--cn-elevated);color:inherit;borderRadius:8;padding:9px 11px;fontSize:12;fontFamily:inherit',
  card: 'border:1px solid @e;borderRadius:12;padding:18px 18px 14px;background:@c;boxShadow:var(--cn-shadow, none)',
  cardTitle: 'margin:0;fontSize:14;fontWeight:600;lineHeight:18px;letterSpacing:-0.005em',
  meta: 'marginTop:4;fontSize:12;color:@m;lineHeight:1.65;overflowWrap:anywhere',
  grid: 'display:grid;gridTemplateColumns:repeat(auto-fill, minmax(min(100%, 290px), 1fr));gap:14',
  stat: 'display:grid;gap:12;gridTemplateColumns:repeat(auto-fit, minmax(min(100%, 160px), 1fr))',
  statBox: 'minWidth:0;padding:16px 18px;border:1px solid @e;borderRadius:12;background:@c',
  statLabel: 'fontSize:11;fontWeight:500;color:@m;marginBottom:4;textTransform:uppercase;letterSpacing:0.04em',
  statValue: 'fontSize:20;fontWeight:600;fontFamily:@M;letterSpacing:-0.02em;fontVariantNumeric:tabular-nums',
  table: 'width:100%;minWidth:540;borderCollapse:collapse;fontSize:12;fontVariantNumeric:tabular-nums',
  th: 'textAlign:left;padding:12px 14px;borderBottom:1px solid @e;color:@m;fontWeight:600;whiteSpace:nowrap;fontSize:11;letterSpacing:0.02em;position:sticky;top:0;zIndex:1;background:var(--cn-surface-3)',
  td: 'padding:12px 14px;borderBottom:1px solid @f;verticalAlign:top;overflowWrap:anywhere',
  num: 'fontFamily:@M;whiteSpace:nowrap',
  split: 'display:flex;gap:12;minHeight:0;flex:1',
  list: 'width:240;flexShrink:0;overflowY:auto;background:var(--cn-nav);border:1px solid @e;borderRadius:12;padding:6;display:flex;flexDirection:column;gap:4',
  item: 'appearance:none;textAlign:left;border:1px solid transparent;background:transparent;color:inherit;borderRadius:7;padding:10px 11px;fontSize:12;cursor:pointer;fontFamily:inherit',
  itemOn: 'background:var(--cn-elevated);border:1px solid @E;boxShadow:inset 3px 0 @a',
  stream: 'flex:1;minWidth:0;minHeight:0;overflowY:auto;background:@c;border:1px solid @e;borderRadius:12;padding:18px 20px;display:flex;flexDirection:column;gap:20',
  msg: 'display:flex;flexDirection:column;gap:4;flexShrink:0',
  msgHead: 'fontSize:11;color:@m;fontFamily:@M;overflowWrap:anywhere',
  bubble: 'whiteSpace:pre-wrap;overflowWrap:anywhere;lineHeight:1.8;fontSize:13;borderLeft:2px solid @E;paddingLeft:12',
  bar: 'height:6;borderRadius:3;background:@s;overflow:hidden;marginTop:6',
  barFill: 'height:100%;background:@a;opacity:0.8',
  notice: 'fontSize:12;color:@m;lineHeight:1.6;background:@s;borderRadius:8;padding:8px 12px',
  error: 'fontSize:12.5;color:var(--dsw-alias-label-error, var(--cn-error, #b42318));background:color-mix(in srgb, var(--dsw-alias-label-error, var(--cn-error, #b42318)) 8%, transparent);border:1px solid color-mix(in srgb, var(--dsw-alias-label-error, var(--cn-error, #b42318)) 30%, transparent);borderRadius:8;padding:8px 12px;lineHeight:1.5',
  empty: 'padding:40px 24px;fontSize:13;color:@m;textAlign:center;border:1px dashed @e;borderRadius:10;lineHeight:1.6',
  emptyInline: 'padding:24px 0;fontSize:13;color:@m',
  pill: 'display:inline-flex;alignItems:center;gap:4;padding:1px 8px;borderRadius:999;fontSize:11;fontWeight:500;lineHeight:16px;border:1px solid @e;color:@m;whiteSpace:nowrap',
  tag: 'display:inline-flex;alignItems:center;gap:4;padding:1px 8px;marginRight:6;borderRadius:999;fontSize:11;fontWeight:500;lineHeight:16px;whiteSpace:nowrap;border:1px solid @e;color:@m',
  envBar: 'display:flex;minWidth:0;overflowWrap:anywhere;alignItems:center;flexWrap:wrap;gap:12;margin:0 28px 16px;padding:10px 12px;fontSize:12;color:@m;background:transparent;borderRadius:10;border:1px solid @f',
  envItem: 'display:inline-flex;alignItems:center;gap:6;overflowWrap:anywhere',
  envMissing: 'color:var(--dsw-alias-label-error, var(--cn-error, #b42318))',
  envBtn: 'appearance:none;border:1px solid @e;background:transparent;color:inherit;borderRadius:6;padding:2px 8px;fontSize:11;cursor:pointer;fontFamily:inherit',
}).map(([k, v]) => [k, cs(v as string)]))
Object.assign(S, {
  row6: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  row8: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  col6: cs('display:flex;flexDirection:column;gap:6'),
  col12: cs('display:flex;flexDirection:column;gap:12'),
  col14: cs('display:flex;flexDirection:column;gap:14'),
  col24: cs('display:flex;flexDirection:column;gap:24'),
  colFlex12: cs('display:flex;flexDirection:column;gap:12;minHeight:0;flex:1'),
  b600: { fontWeight: 600 },
  badge: cs('marginRight:0;marginLeft:6', S.tag),
  pagerBtn: cs('padding:3px 8px;fontSize:11.5', S.btn),
  pagerBtnDim: cs('padding:3px 8px;fontSize:11.5;opacity:0.5', S.btn),
  itemSel: { ...S.item, ...S.itemOn },
  tabSel: { ...S.tab, ...S.tabOn },
  btnSm: cs('padding:4px 8px', S.btn),
  retryBtn: cs('padding:4px 8px;marginLeft:4', S.btn),
  chipBtn: cs('height:26;padding:0 10px;fontSize:12', S.btn),
  loadOlderBtn: cs('alignSelf:center;flexShrink:0', S.btn),
  cardTitleMb: cs('marginBottom:6', S.cardTitle),
  cardTitleDlg: cs('fontSize:13.5', S.cardTitle),
  tdNum: { ...S.td, ...S.num },
  metaMono: cs(`fontFamily:${MONO}`, S.meta),
  metaMono11: cs('fontSize:11;fontFamily:' + MONO, S.meta),
  metaCode: cs('color:' + MUTED + ';fontFamily:' + MONO, { marginTop: 0 }),
  sessPane: cs('width:240;flexShrink:0;display:flex;flexDirection:column;gap:8;minHeight:0;minWidth:0'),
  sessList: cs('width:auto;flex:1;minHeight:0', S.list),
  ellip: { fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  chatPane: cs('display:flex;flexDirection:column;gap:10;flex:1;minWidth:0;minHeight:0'),
  paneHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
  titleWrap: { minWidth: 0, overflowWrap: 'anywhere' },
  taskSelect: cs('padding:5px 10px', S.select),
  todoBox: cs('display:flex;flexDirection:column;gap:4'),
  todoRow: cs('display:flex;gap:10;fontSize:12.5;lineHeight:1.6'),
  todoStatus: cs('minWidth:52;color:' + MUTED + ';flexShrink:0', S.num),
  secHead: { alignItems: 'center', marginBottom: 14 },
  chart: cs('display:flex;alignItems:flex-end;gap:3;height:90;paddingBottom:2;borderBottom:1px solid ' + EDGE),
  missBar: cs('flex:1;minWidth:3;height:0;borderTop:1px dashed ' + MUTED),
  refreshBtn: cs('display:inline-flex;alignItems:center;justifyContent:center;gap:6;minWidth:92;flexShrink:0', S.btn),
  envBox: cs('margin:0;padding:0 0 14px;border:0', S.envBar),
  agentCard: cs('border:1px solid ' + EDGE + ';borderRadius:8;padding:8px 10px;display:flex;flexDirection:column;gap:2'),
  agentTitle: { fontSize: 12.5, fontWeight: 500 },
  coordDlgBase: cs('position:absolute;right:16;top:60;width:min(420px, calc(100vw - 32px));maxHeight:min(560px, calc(100vh - 84px));overflow:auto;color:var(--cn-text);border:1px solid ' + EDGE + ';borderRadius:12;padding:16;display:flex;flexDirection:column;gap:10'),
  overlay: { position: 'fixed', inset: 0, zIndex: 9998, background: 'var(--dsw-alias-bg-mask-1, rgba(0,0,0,0.35))' },
  dlgHead: { display: 'flex', alignItems: 'baseline', gap: 8 },
  dlgSpacer: { flex: 1 },
  refreshIcon: 'M20 7v5h-5M4 17v-5h5M6.1 7a7 7 0 0 1 11.6-2L20 8M4 16l2.3 3a7 7 0 0 0 11.6-2',
})

const TOK_SPEC = '--cn-canvas:linear-gradient(135deg, #2b2c31, #191a1e 52%, #232429)|linear-gradient(135deg, #ffffff, #f0f1f4 52%, #e5e7eb);--cn-surface-2:#242529|#ffffff;--cn-surface-3:#2d2e34|#edeef1;--cn-nav:#202125|#f0f1f3;--cn-elevated:#292a2f|#ffffff;--cn-glass:rgba(34,35,39,0.72)|rgba(255,255,255,0.62);--cn-glass-dialog:rgba(34,35,39,0.90)|rgba(255,255,255,0.90);--cn-glass-edge:rgba(255,255,255,0.06)|rgba(255,255,255,0.9);--cn-line:rgba(235,236,240,0.14)|rgba(24,28,36,0.14);--cn-line-strong:rgba(203,211,230,0.34)|rgba(24,28,36,0.28);--cn-line-faint:rgba(235,236,240,0.08)|rgba(24,28,36,0.07);--cn-text:#eeeef0|#202126;--cn-text-dim:#b0b1bb|#62646f;--cn-accent:#91b9ff|#184BC0;--cn-hover:#32343b|#e9ebef;--cn-selected:#303b52|#e8eef9;--cn-lead:#292a2f|#fafbfc;--cn-success:#78c6a3|#237858;--cn-warning:#e7bc75|#84560f;--cn-error:#f29e98|#b42318;--cn-shadow:inset 0 1px 0 rgba(255,255,255,0.04), 0 2px 8px rgba(0,0,0,0.10)|inset 0 1px 0 #ffffff, 0 2px 8px rgba(20,24,32,0.025);--cn-dialog-shadow:inset 0 1px 0 rgba(255,255,255,0.08), 0 16px 48px rgba(0,0,0,0.32)|inset 0 1px 0 rgba(255,255,255,0.95), 0 16px 48px rgba(20,24,32,0.16)'
const parseTokens = (dark: boolean) =>
  TOK_SPEC.split(';').reduce((out: Record<string, string>, part) => {
    const i = part.indexOf(':')
    const rest = part.slice(i + 1)
    const bar = rest.indexOf('|')
    out[part.slice(0, i)] = dark ? rest.slice(0, bar) : rest.slice(bar + 1)
    return out
  }, {})
const TOK_LIGHT = parseTokens(false)
const TOK_DARK = parseTokens(true)
const TABS = [
  { id: 'team', title: '岗位与协作', description: '首席统筹，专家按需协作。', label: '协同', icon: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0' },
  { id: 'chat', title: '群聊回放', description: '按会话浏览消息与协作记录。', label: '群聊', icon: 'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6A8.4 8.4 0 0 1 12.5 3H13a8.5 8.5 0 0 1 8 8v.5Z' },
  { id: 'tasks', title: '团队任务', description: '查看当前待办、任务归属与协作进展。', label: '任务', icon: 'm3 6 2 2 4-4M13 6h8M3 13l2 2 4-4M13 13h8M13 20h8M5 20h.01' },
  { id: 'cache', title: '缓存明细', description: '查看各会话的缓存读写与命中率。', label: '缓存', icon: 'M20 6c0 2.2-3.6 4-8 4S4 8.2 4 6s3.6-4 8-4 8 1.8 8 4ZM4 6v6c0 2.2 3.6 4 8 4s8-1.8 8-4V6M4 12v6c0 2.2 3.6 4 8 4s8-1.8 8-4v-6' },
  { id: 'usage', title: '用量概览', description: '查看调用、花费与近 30 天用量趋势。', label: '用量', icon: 'M3 3v18h18M8 16v-4M13 16V8M18 16V5' },
]
const SESSIONS_PAGE = 40
const CHAT_PAGE = 50
const OPTION_STYLE = { background: 'Canvas', color: 'CanvasText' }
const STAGE_TEXT: Record<string, string> = { review: '等你验收', blocked: '等上游', queued: '未开始', working: '进行中', stalled: '疑似停摆', unknown: '未知' }
const STAGE_RANK: Record<string, number> = { review: 0, stalled: 1, blocked: 2, working: 3, queued: 4, unknown: 5 }
const STATUS_WORDS: Record<string, string> = { completed: '已完成', in_progress: '进行中', pending: '待办' }

const pad2 = (v: number) => String(v).padStart(2, '0')
const fmtNum = (value: any) => {
  const n = Number(value) || 0
  return n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n)
}
const fmtPct = (part: any, total: any) => (!total ? '-' : `${((part / total) * 100).toFixed(1)}%`)
const fmtCost = (row: any, currency: any) => {
  const cny = currency === 'CNY' && row?.costCny != null ? Number(row.costCny) : NaN
  const usd = row?.cost == null ? NaN : Number(row.cost)
  return Number.isFinite(cny) ? `${cny.toFixed(4)} CNY` : Number.isFinite(usd) ? `${usd.toFixed(4)} USD` : '-'
}
const fmtTime = (ms: any) => {
  if (!ms) return '-'
  const d = new Date(Number(ms))
  if (Number.isNaN(d.getTime())) return '-'
  const year = d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}-`
  return `${year}${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}
const shortSession = (id: any) => {
  const raw = String(id || '')
  return raw.length > 20 ? `${raw.slice(0, 10)}…${raw.slice(-6)}` : raw
}
const sessionName = (session: any) => (!session ? '未选择' : session.title || shortSession(session.id))
const sessionLabel = (session: any) => `${sessionName(session)}${session?.format === 'v3' ? '（v3）' : ''}`
const statusText = (status: any) => STATUS_WORDS[status] || status || '-'
const stageText = (task: any) => {
  const stage = String(task?.stage ?? '')
  return !stage ? '' : stage === 'stalled' ? `${STAGE_TEXT[stage] ?? stage}（推测）` : STAGE_TEXT[stage] ?? stage
}
const orderedTasks = (tasks: any[]) => tasks.slice().sort((a, b) => (STAGE_RANK[a?.stage] ?? 9) - (STAGE_RANK[b?.stage] ?? 9))
const tasksTitle = (tasks: any[]) => {
  const waiting = tasks.filter((task) => task?.stage === 'review').length
  return waiting > 0 ? `团队任务（${tasks.length}，等你处理 ${waiting}）` : `团队任务（${tasks.length}）`
}
const hostScheme = () => {
  if (typeof document === 'undefined') return undefined
  const scheme = document.documentElement.style.colorScheme
  if (scheme === 'light' || scheme === 'dark') return scheme
  if (document.body?.hasAttribute('data-ds-dark-theme')) return 'dark'
  return undefined
}

    let cnStylesInjected = false
    const injectCnStyles = () => {
      if (cnStylesInjected || typeof document === 'undefined' || !document.head) return
      const style = document.createElement('style')
      style.setAttribute('data-cn-styles', '')
      style.textContent = CSS
      document.head.appendChild(style)
      cnStylesInjected = true
    }

    const portalIntoBody = (() => {
      if (typeof document === 'undefined' || document.body === null) return (node: any) => node
      let createPortal = null
      try {
        const reactDom = require('react-dom')
        createPortal = typeof reactDom?.createPortal === 'function' ? reactDom.createPortal : null
      } catch {
        createPortal = null
      }
      return createPortal === null ? (node: any) => node : (node: any) => createPortal(node, document.body)
    })()

    let viaConnection: any = null
    const fetchRpc = (endpoint: string, payload: any): Promise<any> => {
      const rpcId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
      return fetch(`/codenow/${endpoint}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ type: 'client-request', rpcId, method: endpoint, payload }),
      }).then((response) => {
        if (!response.ok) {
          return response.text().then((text) => ({
            ok: false,
            error: { code: `http-${response.status}`, message: text || response.statusText },
          }))
        }
        return response.json().then((body) =>
          body && body.type === 'server-response' && body.result ? body.result : { ok: true, value: body }
        )
      })
    }
    const callRpc = (endpoint: string, payload: any): Promise<any> =>
      viaConnection
        ? Promise.resolve().then(() => viaConnection('/codenow', endpoint, payload)).catch(() => fetchRpc(endpoint, payload))
        : fetchRpc(endpoint, payload)

    const icon = (path: string, size = 16) =>
      h(
        'svg',
        { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, style: { flexShrink: 0 } },
        h('path', { d: path })
      )
    const table = (label: string, heads: string[], rows: any) =>
      h(
        'div',
        { className: 'cn-table-scroll', role: 'region', 'aria-label': label, tabIndex: 0 },
        h('table', { style: S.table }, h('thead', null, h('tr', null, heads.map((t) => h('th', { key: t, style: S.th }, t)))), h('tbody', null, rows))
      )
    const notice = (degraded: any, reason: any) =>
      degraded ? h('div', { style: S.notice }, `分页不可用（Host 未更新），最多只有首页 40 条快照${reason ? `：${reason}` : ''}`) : null
    const badge = (row: any) =>
      row?.format === 'v3'
        ? h('span', { style: S.badge, title: '早期会话格式，内容完整可读', 'aria-label': '早期会话格式 v3' }, 'v3')
        : null
    const pager = ({ offset, loaded, total, limit, loading, onJump }: any) => {
      const hasPrev = offset > 0
      const hasNext = offset + limit < total
      return h(
        'div',
        { style: S.row6 },
        h('button', { style: hasPrev ? S.pagerBtn : S.pagerBtnDim, disabled: !hasPrev || loading, onClick: () => onJump(Math.max(0, offset - limit)) }, '上一页'),
        h('button', { style: hasNext ? S.pagerBtn : S.pagerBtnDim, disabled: !hasNext || loading, onClick: () => onJump(offset + limit) }, '下一页'),
        h('span', { style: S.meta, 'aria-live': 'polite' }, `已加载 ${offset + loaded} / 共 ${total}`)
      )
    }
    const SidebarEntry = ({ size = 20 }) =>
      h(
        'svg',
        { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', 'aria-hidden': true, style: { display: 'block' } },
        h('circle', { cx: 12, cy: 6.4, r: 2.3, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('circle', { cx: 5.6, cy: 16.6, r: 2.3, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('circle', { cx: 18.4, cy: 16.6, r: 2.3, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M10.6 8.3 6.9 14.6M13.4 8.3l3.7 6.3M7.9 16.6h8.2', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' })
      )

    const useHostScheme = (ref: any) => {
      const [scheme, setScheme] = useState(hostScheme)
      useEffect(() => {
        if (typeof document === 'undefined') return undefined
        const media = window.matchMedia?.('(prefers-color-scheme: dark)')
        const measure = () => {
          const selected = hostScheme()
          if (selected) return setScheme(selected)
          const parent = ref.current?.parentElement
          const color = parent && getComputedStyle(parent).color
          const match = /rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/.exec(color || '')
          if (!match) return setScheme(media?.matches ? 'dark' : 'light')
          const r = Number(match[1]), g = Number(match[2]), b = Number(match[3])
          setScheme(0.2126 * r + 0.7152 * g + 0.0722 * b > 127.5 ? 'dark' : 'light')
        }
        measure()
        const observer = new MutationObserver(measure)
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
        observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
        media?.addEventListener('change', measure)
        return () => {
          observer.disconnect()
          media?.removeEventListener('change', measure)
        }
      }, [ref])
      return scheme
    }

    const useSessionList = ({ q = '', offset = 0, limit = SESSIONS_PAGE, withUsage = false, state }: any) => {
      const [list, setList] = useState({ rows: [], total: 0, offset, loading: true, error: '', degraded: false, reason: '' })
      const request = useCallback(
        (nextOffset: number) =>
          callRpc('sessions', withUsage ? { offset: nextOffset, limit, q, withUsage: true } : { offset: nextOffset, limit, q })
            .then((result) => {
              const value = result?.ok ? result.value : null
              if (!value || !Array.isArray(value.items)) {
                const reason = result?.ok || result?.error?.code === 'unknown-endpoint' ? '' : (result?.error?.message ?? '')
                return { ok: false, reason }
              }
              const total = Number(value.total)
              return { ok: true, items: value.items, total: Number.isFinite(total) ? total : value.items.length }
            })
            .catch((err) => ({ ok: false, reason: String(err?.message ?? err) || '' })),
        [q, limit, withUsage]
      )
      const snapshot = state?.sessions
      useEffect(() => {
        let alive = true
        setList((prev: any) => ({ ...prev, loading: true, error: '' }))
        request(offset).then((result) => {
          if (!alive) return
          if (result.ok) {
            setList({ rows: result.items, total: result.total, offset, loading: false, error: '', degraded: false, reason: '' })
            return
          }
          const needle = String(q || '').trim().toLowerCase()
          let base = (Array.isArray(snapshot) ? snapshot : []).filter((row) => row)
          if (withUsage) base = base.filter((row) => row.usage)
          const matched = needle
            ? base.filter((row) => [row.id, row.title, row.cwd, row.preset].some((value) => String(value ?? '').toLowerCase().includes(needle)))
            : base
          const used = offset > 0 && offset >= matched.length && matched.length ? Math.floor((matched.length - 1) / limit) * limit : offset
          setList({ rows: matched.slice(used, used + limit), total: matched.length, offset: used, loading: false, error: result.reason || '', degraded: true, reason: result.reason || '' })
        }).catch((err) => {
          if (!alive) return
          setList((prev: any) => ({ ...prev, loading: false, error: String(err?.message ?? err) || '会话列表读取失败' }))
        })
        return () => {
          alive = false
        }
      }, [request, offset, limit, q, withUsage, snapshot])
      return list
    }

    const CoordHeaderAction = (props: any) => {
      injectCnStyles()
      const actionRef = useRef(null)
      const dialogRef = useRef(null)
      const actionScheme = useHostScheme(actionRef)
      const sessionId = props?.sessionId ?? ''
      const [open, setOpen] = useState(false)
      const [agents, setAgents] = useState(null)
      const [error, setError] = useState('')

      useEffect(() => {
        let alive = true
        const load = () => {
          callRpc('live', { sessionId }).then((result) => {
            if (!alive) return
            if (result?.ok) {
              setAgents(result.value?.agents ?? [])
              setError('')
            } else {
              setError(result?.error?.message ?? '读取 AI 团队失败')
            }
          }).catch((err) => {
            if (alive) setError(String(err?.message ?? err) || '无法连接插件')
          })
        }
        load()
        if (!open) {
          return () => {
            alive = false
          }
        }
        const timer = setInterval(load, 4000)
        return () => {
          alive = false
          clearInterval(timer)
        }
      }, [sessionId, open])

      useEffect(() => {
        if (!open) return
        const previous = document.activeElement
        const dialog = dialogRef.current
        dialog?.querySelector('button')?.focus()
        const onKeyDown = (event: KeyboardEvent) => {
          if (event.key === 'Escape') { event.preventDefault(); setOpen(false) }
          if (event.key === 'Tab') {
            const buttons = (dialog as any)?.querySelectorAll('button:not(:disabled)')
            if (!buttons?.length) return
            const first = buttons[0]
            const last = buttons[buttons.length - 1]
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); (last as any).focus() }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); (first as any).focus() }
          }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => {
          window.removeEventListener('keydown', onKeyDown)
          if (previous?.isConnected) (previous as HTMLElement).focus()
        }
      }, [open])

      const all: any[] = agents ?? []
      const lead = all.find((item) => item.role === 'lead') ?? null
      const children = all.filter((item) => item.role === 'teammate')
      const labelOf = (item: any) => item.label || item.name || item.title || '未命名专家'
      const prettyModel = (value: any) => String(value || '').replace(/^[a-z]{2}:/i, '')
      const agentCard = (key: any, title: any, sub: any) =>
        h('div', { key, style: S.agentCard }, h('div', { style: S.agentTitle }, title), h('div', { style: S.meta }, sub))
      const outerStyle = actionScheme === 'light'
        ? { ...TOK_LIGHT, color: 'var(--cn-text)', position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 4 }
        : { ...TOK_DARK, color: 'var(--cn-text)', position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 4 }
      const dialogStyle = {
        ...(actionScheme === 'light' ? TOK_LIGHT : TOK_DARK),
        colorScheme: actionScheme,
        ...S.coordDlgBase,
      }

      return h(
        'div',
        { ref: actionRef, 'data-cn': '', style: outerStyle },
        h(
          'button',
          { style: S.chipBtn, onClick: () => setOpen((value) => !value), title: '查看本会话的 AI 团队', 'aria-haspopup': 'dialog', 'aria-expanded': open },
          children.length === 0 ? 'AI 团队' : `AI 团队 ${children.length}`
        ),
        open
          ? portalIntoBody(
              h(
                'div',
                { style: S.overlay, onClick: () => setOpen(false) },
                h(
                  'div',
                  { role: 'dialog', ref: dialogRef, 'aria-modal': true, 'aria-label': 'AI 团队', className: 'cn-dialog', style: dialogStyle, 'data-cn': '', onClick: (event: any) => event.stopPropagation() },
                  h(
                    'div',
                    { style: S.dlgHead },
                    h('div', { style: S.cardTitleDlg }, 'AI 团队'),
                    h('div', { style: S.meta }, `专家 ${children.length}`),
                    h('div', { style: S.dlgSpacer }),
                    h('button', { style: S.btnSm, onClick: () => setOpen(false) }, '关闭')
                  ),
                  error ? h('div', { style: S.error }, error) : null,
                  lead ? agentCard('codenow-lead', '主智能体 · 首席工程师', prettyModel(lead.model) || '未知模型') : null,
                  children.length === 0
                    ? h('div', { style: S.meta }, '本会话还没派出岗位。主模型接到任务后会自己拉起。')
                    : children.map((item) => agentCard(item.id, labelOf(item), `${prettyModel(item.model) || '未知模型'} · ${item.name || '未分配岗位'}`))
                )
              )
            )
          : null
      )
    }

    const TeamTab = ({ state, loading }: any) => {
      if (!state) return h('div', { style: S.empty, role: 'status' }, loading ? '正在读取岗位与会话…' : '暂时无法读取岗位，请点击刷新重试。')
      const roles = state.roles ?? []
      const roleNames = new Map(roles.map((role) => [role.id, role.displayName]))
      const lead = roles.find((role) => role.id === 'chief-engineer')
      const specialists = roles.filter((role) => role.id !== 'chief-engineer')
      if (!roles.length) return h('div', { style: S.empty }, '暂无可用岗位，请检查岗位模板后刷新。')
      const roleCard = (role: any) => {
        const handoff = role.canHandoffTo || []
        const names = handoff.map((id: string) => roleNames.get(id) || id)
        return h(
          'article',
          { key: role.id, style: S.card, className: 'cn-role-card', 'data-cn-card': '', 'data-cn-lead': role.id === 'chief-engineer' },
          h(
            'div',
            { className: 'cn-role-identity' },
            h(
              'div',
              { style: S.row8 },
              h(role.id === 'chief-engineer' ? 'h2' : 'h3', { className: 'cn-role-title' }, role.displayName),
              role.level ? h('span', { style: S.pill }, role.level) : null
            ),
            h('div', { style: S.metaMono11 }, role.id + (role.version ? ` · v${role.version}` : ''))
          ),
          role.summary ? h('div', { className: 'cn-role-desc' }, role.summary) : null,
          handoff.length
            ? h('div', { className: 'cn-role-footer', title: names.join('、') }, `交接给 ${names.slice(0, 3).join('、')}${names.length > 3 ? ` 等 ${names.length} 个岗位` : ''}`)
            : null
        )
      }
      return h(
        'div',
        { style: S.col24 },
        lead ? roleCard(lead) : null,
        specialists.length
          ? h(
              'section',
              { 'aria-label': '专家岗位' },
              h('div', { className: 'cn-section-head', style: S.secHead }, h('h2', { style: S.cardTitle }, '专家岗位'), h('span', { style: S.pill }, `${specialists.length} 个岗位`)),
              h('div', { style: S.grid }, specialists.map(roleCard))
            )
          : null
      )
    }

    const ChatTab = ({ state, sessionId, onPick, tick }: any) => {
      const [chat, setChat] = useState({ sessionId: '', messages: [], hasMore: null })
      const messages = chat.sessionId === sessionId ? chat.messages : []
      const hasMore = chat.sessionId === sessionId ? chat.hasMore : null
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(false)
      const [attempt, setAttempt] = useState(0)
      const [query, setQuery] = useState('')
      const [applied, setApplied] = useState('')
      const [offset, setOffset] = useState(0)
      const list = useSessionList({ q: applied, offset, limit: SESSIONS_PAGE, withUsage: false, state })
      const rows = list.rows
      const [loadingOlder, setLoadingOlder] = useState(false)
      const streamRef = useRef(null)
      const followLatestRef = useRef(true)
      const [atLatest, setAtLatest] = useState(true)
      const pendingScroll = useRef(null)
      const aliveRef = useRef(true)
      const genRef = useRef(0)

      useEffect(() => {
        aliveRef.current = true
        return () => { aliveRef.current = false }
      }, [])

      useEffect(() => {
        followLatestRef.current = true
        setAtLatest(true)
      }, [sessionId])

      useEffect(() => {
        genRef.current += 1
        setLoadingOlder(false)
        pendingScroll.current = null
        setError('')
        if (!sessionId) {
          setChat({ sessionId: '', messages: [], hasMore: null })
          setLoading(false)
          return
        }
        let alive = true
        setLoading(true)
        callRpc('chat', { sessionId, limit: CHAT_PAGE }).then((result) => {
          if (!alive) return
          setLoading(false)
          if (result?.ok) {
            const latest = result.value?.messages ?? []
            const more = result.value?.hasMore === true ? true : result.value?.hasMore === false ? false : null
            setChat((prev: any) => {
              if (prev.sessionId !== sessionId || !prev.messages.length) return { sessionId, messages: latest, hasMore: more }
              const incoming = new Map(latest.map((message: any) => [message.seq, message]))
              if (latest.length && !prev.messages.some((message: any) => incoming.has(message.seq))) return { sessionId, messages: latest, hasMore: more }
              const merged = prev.messages.map((message: any) => {
                const updated = incoming.get(message.seq) ?? message
                incoming.delete(message.seq)
                return updated
              })
              merged.push(...incoming.values())
              const capacity = Math.max(CHAT_PAGE, prev.messages.length)
              const kept = merged.length > capacity ? merged.slice(-capacity) : merged
              return { sessionId, messages: kept, hasMore: kept.length < merged.length ? true : prev.hasMore ?? more }
            })
          } else {
            setError(result?.error?.message ?? '读取失败')
          }
        }).catch((err) => {
          if (!alive) return
          setLoading(false)
          setError(String(err?.message ?? err) || '读取消息失败')
        })
        return () => {
          alive = false
        }
      }, [sessionId, attempt, tick])

      const loadOlder = useCallback(() => {
        const seqs = messages.map((message: any) => Number(message.seq)).filter((value) => Number.isFinite(value))
        if (!seqs.length) return
        const before = Math.min(...seqs)
        const sid = sessionId
        const gen = genRef.current
        setError('')
        setLoadingOlder(true)
        callRpc('chat', { sessionId: sid, limit: CHAT_PAGE, before }).then((result) => {
          if (!aliveRef.current || gen !== genRef.current) return
          setLoadingOlder(false)
          if (!result?.ok) {
            setError(result?.error?.message ?? '读取更早消息失败')
            return
          }
          const older = result.value?.messages ?? []
          const seen = new Set(messages.map((message: any) => message.seq))
          const fresh = older.filter((message: any) => !seen.has(message.seq))
          const el: any = streamRef.current
          pendingScroll.current = fresh.length && el ? el.scrollHeight - el.scrollTop : null
          setChat((prev: any) => ({ ...prev, messages: fresh.length ? [...fresh, ...prev.messages] : prev.messages, hasMore: result.value?.hasMore === true ? true : result.value?.hasMore === false ? false : null }))
        }).catch((err) => {
          if (!aliveRef.current || gen !== genRef.current) return
          setLoadingOlder(false)
          setError(String(err?.message ?? err) || '读取更早消息失败')
        })
      }, [messages, sessionId])

      useEffect(() => {
        const keep = pendingScroll.current
        pendingScroll.current = null
        const el: any = streamRef.current
        if (!el) return
        if (keep != null) el.scrollTop = el.scrollHeight - keep
        else if (followLatestRef.current) el.scrollTop = el.scrollHeight
      }, [messages])

      useEffect(() => {
        const timer = setTimeout(() => {
          setApplied(query)
          setOffset(0)
        }, 300)
        return () => clearTimeout(timer)
      }, [query])

      const currentSession = rows.find((row: any) => row.id === sessionId) ?? state?.sessions?.find((row: any) => row.id === sessionId)
      return h(
        'div',
        { style: S.split, className: 'cn-split' },
        h(
          'div',
          { className: 'cn-session-pane', style: S.sessPane },
          h('label', { className: 'cn-field-label', htmlFor: 'cn-session-search' }, '搜索会话'),
          h('input', { id: 'cn-session-search', type: 'search', 'aria-label': '搜索会话', placeholder: '按标题、项目或会话 ID 搜索', value: query, onChange: (event: any) => setQuery(event.target.value), style: S.input }),
          notice(list.degraded, list.reason),
          h(
            'div',
            { className: 'cn-session-list', style: S.sessList },
            list.loading && rows.length === 0
              ? h('div', { style: S.empty }, '加载中…')
              : rows.length === 0
              ? h('div', { style: S.empty }, applied ? '没有匹配的会话' : '没有会话')
              : rows.map((session: any) =>
                  h(
                    'button',
                    { key: session.id, style: session.id === sessionId ? S.itemSel : S.item, onClick: () => onPick(session.id), title: session.id, 'aria-pressed': session.id === sessionId },
                    h('div', { style: S.ellip }, sessionName(session), badge(session)),
                    h('div', { style: S.metaMono }, fmtTime(session.updatedAt) + (session.preset ? ` · ${session.preset}` : ''))
                  )
                )
          ),
          pager({ offset: list.offset, loaded: rows.length, total: list.total, limit: SESSIONS_PAGE, loading: list.loading, onJump: setOffset })
        ),
        h(
          'div',
          { className: 'cn-chat-pane', style: S.chatPane },
          h(
            'div',
            { style: S.paneHead },
            h(
              'div',
              { style: S.titleWrap },
              h('div', { style: S.cardTitle, title: sessionId }, sessionId ? sessionName(currentSession ?? { id: sessionId }) : '群聊回放'),
              h('div', { style: S.meta, role: 'status' }, `${messages.length ? `已加载 ${messages.length} 条消息 · ` : ''}${loading ? '更新中…' : '每 8 秒自动更新'}`)
            ),
            messages.length && !atLatest
              ? h('button', { style: S.btn, onClick: () => { followLatestRef.current = true; setAtLatest(true); const el: any = streamRef.current; if (el) el.scrollTop = el.scrollHeight } }, '回到最新')
              : null
          ),
          h(
            'div',
            {
              style: S.stream,
              className: 'cn-stream',
              ref: streamRef,
              role: 'region',
              'aria-label': '会话消息',
              tabIndex: 0,
              onScroll: (event: any) => { const el = event.currentTarget; const latest = el.scrollHeight - el.clientHeight - el.scrollTop <= 48; followLatestRef.current = latest; setAtLatest(latest) },
            },
            messages.length && hasMore !== null
              ? hasMore
                ? h('button', { style: S.loadOlderBtn, disabled: loadingOlder || loading, onClick: loadOlder, 'aria-label': '加载更早的消息' }, loadingOlder ? '加载中…' : '加载更早')
                : h('div', { style: S.meta, 'aria-live': 'polite' }, '已到最早')
              : null,
            error
              ? h('div', { style: S.error, role: 'alert' }, error, messages.length ? '（保留上次读取的消息）' : '', ' ', h('button', { style: S.retryBtn, onClick: () => setAttempt((value) => value + 1) }, '重试'))
              : null,
            loading && !messages.length ? h('div', { style: S.emptyInline, role: 'status' }, '读取会话日志…') : null,
            !loading && !error && messages.length === 0 ? h('div', { style: S.emptyInline }, sessionId ? '这个会话还没有可回放的对话' : '请先选择会话，查看对话记录。') : null,
            messages.map((message: any) =>
              h(
                'div',
                { key: message.seq, style: S.msg },
                h('div', { style: S.msgHead }, message.role === 'user' ? '用户' : `${message.provider || ''}${message.provider && message.model ? '/' : ''}${message.model || 'assistant'}`, ' · ', fmtTime(message.time)),
                h('div', { style: S.bubble }, message.text)
              )
            )
          )
        )
      )
    }

    const TasksTab = ({ state, sessionId, onPick, tick }: any) => {
      const [snapshot, setSnapshot] = useState(null)
      const data = snapshot?.sessionId === sessionId ? snapshot.value : null
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(false)
      const [attempt, setAttempt] = useState(0)

      useEffect(() => {
        if (!sessionId) {
          setSnapshot(null)
          setLoading(false)
          setError('')
          return
        }
        let alive = true
        setLoading(true)
        setError('')
        callRpc('tasks', { sessionId }).then((result) => {
          if (!alive) return
          setLoading(false)
          if (result?.ok) setSnapshot({ sessionId, value: result.value })
          else setError(result?.error?.message ?? '读取失败')
        }).catch((err) => {
          if (!alive) return
          setLoading(false)
          setError(String(err?.message ?? err) || '读取任务失败')
        })
        return () => {
          alive = false
        }
      }, [sessionId, attempt, tick])

      const [offset, setOffset] = useState(0)
      const list = useSessionList({ offset, limit: SESSIONS_PAGE, withUsage: true, state })
      const sessions = list.rows
      const teammates = data?.teammates ?? []
      const activeMembers = teammates.filter((member: any) => member.phase === 'active').length
      return h(
        'div',
        { style: S.colFlex12 },
        h(
          'div',
          { style: S.row8 },
          h('label', { style: S.meta, htmlFor: 'cn-task-session' }, '会话'),
          h(
            'select',
            { style: S.taskSelect, id: 'cn-task-session', 'aria-label': '选择会话', value: sessionId || '', onChange: (event: any) => onPick(event.target.value) },
            h('option', { value: '', style: OPTION_STYLE }, '选择会话'),
            sessionId && !sessions.some((session: any) => session.id === sessionId) ? h('option', { value: sessionId, style: OPTION_STYLE }, shortSession(sessionId)) : null,
            sessions.map((session: any) => h('option', { key: session.id, value: session.id, style: OPTION_STYLE }, sessionLabel(session)))
          ),
          teammates.length ? h('span', { style: S.tag }, `团队成员 ${teammates.length}${activeMembers ? `（活跃 ${activeMembers}）` : ''}`) : null
        ),
        notice(list.degraded, list.reason),
        pager({ offset: list.offset, loaded: sessions.length, total: list.total, limit: SESSIONS_PAGE, loading: list.loading, onJump: setOffset }),
        h('div', { style: S.notice }, '全部取自该会话日志：待办来自 todo/write 快照，团队任务来自 team/task 权威快照（含状态），成员存活状态来自 team/member。早期没有这些事件的会话，才退回按工具调用推断——那种重建没有状态。'),
        error
          ? h('div', { style: S.error, role: 'alert' }, error, data ? '（保留上次读取的任务）' : '', ' ', h('button', { style: S.retryBtn, onClick: () => setAttempt((value) => value + 1) }, '重试'))
          : null,
        loading ? h('div', { style: S.emptyInline, role: 'status' }, data ? '更新任务中…' : '读取中…') : null,
        !sessionId ? h('div', { style: S.emptyInline }, '请先选择会话，查看待办与团队任务。') : null,
        data && data.todos.length
          ? h(
              'div',
              null,
              h('div', { style: S.cardTitleMb }, `当前待办（${data.todos.length}）`),
              h(
                'div',
                { style: S.todoBox },
                data.todos.map((todo: any, index: number) =>
                  h(
                    'div',
                    { key: index, style: S.todoRow },
                    h('span', { style: S.todoStatus }, statusText(todo.status)),
                    h('span', { style: { opacity: todo.status === 'completed' ? 0.55 : 1, textDecoration: todo.status === 'completed' ? 'line-through' : 'none' } }, todo.content)
                  )
                )
              )
            )
          : null,
        data && data.tasks.length
          ? h(
              'div',
              null,
              h('div', { style: S.cardTitleMb }, tasksTitle(data.tasks)),
              table(
                '团队任务',
                ['任务', '状态', '归属', '上游', '创建时间'],
                orderedTasks(data.tasks).map((task: any, index: number) =>
                  h(
                    'tr',
                    { key: `${task.seq}-${index}` },
                    h('td', { style: S.td }, h('div', { style: S.b600 }, task.subject), task.description ? h('div', { style: S.meta }, task.description.slice(0, 160)) : null),
                    h('td', { style: { ...S.tdNum, opacity: task.status === 'completed' ? 0.55 : 1 } }, statusText(task.status)),
                    h('td', { style: { ...S.tdNum, fontWeight: task.stage === 'review' ? 600 : 400 } }, stageText(task) || '-'),
                    h('td', { style: S.tdNum }, Array.isArray(task.blockedBy) && task.blockedBy.length ? task.blockedBy.join(', ') : '-'),
                    h('td', { style: S.tdNum }, fmtTime(task.at))
                  )
                )
              )
            )
          : data && !data.todos.length
            ? h('div', { style: S.emptyInline }, '该会话没有待办或团队任务记录')
            : null,
        data && data.actions.length
          ? h(
              'div',
              null,
              h('div', { style: S.cardTitleMb }, '协同动作流水'),
              table(
                '协同动作流水',
                ['时间', '动作', '目标', '摘要'],
                data.actions.slice().reverse().map((action: any, index: number) =>
                  h(
                    'tr',
                    { key: `${action.seq}-${index}` },
                    h('td', { style: S.tdNum }, fmtTime(action.time)),
                    h('td', { style: S.tdNum }, action.name),
                    h('td', { style: S.tdNum }, action.target || '-'),
                    h('td', { style: S.td }, action.summary || '-')
                  )
                )
              )
            )
          : null
      )
    }

    const usageListView = (list: any, sessions: any[], emptyText: string, buildTable: () => any) =>
      list.loading && sessions.length === 0
        ? h('div', { style: S.empty }, '加载中…')
        : sessions.length === 0
        ? h('div', { style: S.empty }, emptyText)
        : buildTable()

    const CacheTab = ({ state }: any) => {
      const [offset, setOffset] = useState(0)
      const list = useSessionList({ offset, limit: SESSIONS_PAGE, withUsage: true, state })
      const sessions = list.rows.filter((session: any) => session && session.usage)
      return h(
        'div',
        { style: S.col12 },
        h('div', { style: S.notice }, '数据来自 dsh-cost-meter 账本（cacheRead / cacheWrite 为 provider 上报的缓存读写 token）。'),
        state && !state.ledgerFound ? h('div', { style: S.notice }, '未找到 cost-meter 账本，缓存数据为空。') : null,
        notice(list.degraded, list.reason),
        usageListView(
          list,
          sessions,
          '还没有缓存记录',
          () =>
            table(
              '会话缓存明细',
              ['会话', '缓存读', '缓存写', '命中率', '调用'],
              sessions.map((session: any) => {
                const u = session.usage
                const hit = fmtPct(u.cacheRead, u.cacheRead + u.input)
                return h(
                  'tr',
                  { key: session.id },
                  h('td', { style: S.td }, h('div', { style: S.b600 }, sessionName(session)), h('div', { style: S.metaMono }, shortSession(session.id))),
                  h('td', { style: S.tdNum, title: String(u.cacheRead) }, fmtNum(u.cacheRead)),
                  h('td', { style: S.tdNum, title: String(u.cacheWrite) }, fmtNum(u.cacheWrite)),
                  h('td', { style: S.td }, h('div', { style: S.num }, hit), h('div', { style: S.bar }, h('div', { style: { ...S.barFill, width: `${Math.min(100, u.cacheRead + u.input ? (u.cacheRead / (u.cacheRead + u.input)) * 100 : 0)}%` } }))),
                  h('td', { style: S.tdNum }, fmtNum(u.calls))
                )
              })
            )
        ),
        pager({ offset: list.offset, loaded: sessions.length, total: list.total, limit: SESSIONS_PAGE, loading: list.loading, onJump: setOffset })
      )
    }

    const UsageTab = ({ state }: any) => {
      const [offset, setOffset] = useState(0)
      const list = useSessionList({ offset, limit: SESSIONS_PAGE, withUsage: true, state })
      const sessions = list.rows.filter((session: any) => session && session.usage)
      const trend = state?.trend ?? []
      const byModel = Array.isArray(state?.byProviderModel) ? state.byProviderModel : []
      const peak = Math.max(1, ...trend.map((day: any) => (Number(day.input) || 0) + (Number(day.output) || 0)))
      const missingDays = trend.filter((day: any) => day.missing === true).length
      return h(
        'div',
        { style: S.col14 },
        h(
          'div',
          { style: S.stat },
          [
            ['输入 token', fmtNum(state?.totals?.input)],
            ['输出 token', fmtNum(state?.totals?.output)],
            ['缓存读', fmtNum(state?.totals?.cacheRead)],
            ['调用次数', fmtNum(state?.totals?.calls)],
            ['花费', fmtCost(state?.totals, state?.currency)],
          ].map(([label, text]) => h('div', { key: label, style: S.statBox }, h('div', { style: S.statLabel }, label), h('div', { style: S.statValue }, text)))
        ),
        h('div', { style: S.notice }, '数据来自 dsh-cost-meter 账本，按会话聚合；只展示已有记录，不估算。'),
        notice(list.degraded, list.reason),
        trend.length
          ? h(
              'div',
              { style: S.col6 },
              h('div', { style: S.cardTitle }, '近 30 天输入+输出'),
              h(
                'div',
                { role: 'img', 'aria-label': `近 30 天输入与输出柱状图，共 ${trend.length} 天，单日峰值 ${fmtNum(peak)}${missingDays ? `，其中 ${missingDays} 天无记录` : ''}`, style: S.chart },
                trend.map((day: any) =>
                  day.missing === true
                    ? h('div', { key: day.date, title: '无记录', 'aria-label': `${day.date} 无记录`, style: S.missBar })
                    : h('div', {
                        key: day.date,
                        title: `${day.date}：${fmtNum(day.input)} 入 / ${fmtNum(day.output)} 出 / ${day.calls} 次`,
                        style: { flex: 1, minWidth: 3, height: `${Math.max(2, (((Number(day.input) || 0) + (Number(day.output) || 0)) / peak) * 100)}%`, background: ACCENT, opacity: 0.72, borderRadius: '2px 2px 0 0' },
                      })
                )
              )
            )
          : null,
        usageListView(
          list,
          sessions,
          '还没有用量记录',
          () =>
            table(
              '会话用量明细',
              ['会话', '输入', '输出', '推理', '缓存读', '调用', '花费'],
              sessions.map((session: any) =>
                h(
                  'tr',
                  { key: session.id },
                  h('td', { style: S.td }, h('div', { style: S.b600 }, sessionName(session)), h('div', { style: S.metaMono }, `${shortSession(session.id)} · ${session.preset || 'default'}`)),
                  h('td', { style: S.tdNum, title: String(session.usage.input) }, fmtNum(session.usage.input)),
                  h('td', { style: S.tdNum, title: String(session.usage.output) }, fmtNum(session.usage.output)),
                  h('td', { style: S.tdNum }, fmtNum(session.usage.reasoning)),
                  h('td', { style: S.tdNum }, fmtNum(session.usage.cacheRead)),
                  h('td', { style: S.tdNum }, fmtNum(session.usage.calls)),
                  h('td', { style: S.tdNum }, fmtCost(session.usage, state?.currency))
                )
              )
            )
        ),
        pager({ offset: list.offset, loaded: sessions.length, total: list.total, limit: SESSIONS_PAGE, loading: list.loading, onJump: setOffset }),
        h(
          'div',
          { style: S.col6 },
          h('div', { style: S.cardTitle }, `按模型花费（${byModel.length}）`),
          byModel.length === 0
            ? h('div', { style: S.empty }, '还没有按模型的用量记录')
            : table(
                '模型用量明细',
                ['模型', 'calls', 'input', 'output', 'cacheRead', state?.currency === 'CNY' ? '花费（CNY）' : '花费（USD）'],
                byModel.map((row: any, index: number) =>
                  h(
                    'tr',
                    { key: row?.key || `${row?.provider || ''}/${row?.model || ''}/${index}` },
                    h('td', { style: S.td }, h('div', { style: S.b600 }, row?.model || row?.key || '未知模型'), row?.provider ? h('div', { style: S.metaMono }, row.provider) : null),
                    h('td', { style: S.tdNum }, fmtNum(row?.calls)),
                    h('td', { style: S.tdNum }, fmtNum(row?.input)),
                    h('td', { style: S.tdNum }, fmtNum(row?.output)),
                    h('td', { style: S.tdNum }, fmtNum(row?.cacheRead)),
                    h('td', { style: S.tdNum }, fmtCost(row, state?.currency))
                  )
                )
              ),
          h('div', { style: S.meta }, '账本基准 USD；Host 给出 costCny 时按人民币显示。')
        )
      )
    }

    const TAB_COMPONENTS: Record<string, any> = { team: TeamTab, chat: ChatTab, tasks: TasksTab, cache: CacheTab, usage: UsageTab }

    const autonomyBar = (state: any) => {
      const auto = state?.autonomy
      if (!auto) return null
      if (auto.problem || auto.reconciliationProblem) return h('div', { className: 'cn-project-status', style: { ...S.envBar, ...S.envMissing } }, `项目状态暂不可用：${auto.problem || auto.reconciliationProblem}`)
      if (!auto.project && !auto.stopped) return null
      const project = auto.project
      const tasks = project?.tasks ?? []
      const open = (project?.questions ?? []).filter((row: any) => !row.answeredAt)
      const verified = tasks.filter((row: any) => row.status === 'verified' && row.verification?.verdict === 'pass' && row.verification.artifactStamp === row.artifactStamp)
      const working = tasks.filter((row: any) => row.status === 'in_progress')
      const head = auto.stopped
        ? `自动接续已停止（${auto.stopped.reason || '无原因'}）· 需要用户明确说恢复`
        : `${project.deliveredAt ? '已交付' : '目标'}：${project.objective}`
      const tail = project
        ? [
            `任务 ${tasks.length}（进行中 ${working.length} / 已复核 ${verified.length}）`,
            open.length > 0 ? `需要你处理 ${open.length} 项：${open[0].question}` : '',
            !project.deliveredAt && project.nextAction ? `下一步：${project.nextAction}` : '',
            auto.deliveries?.unresolved?.length ? `接续待核对 ${auto.deliveries.unresolved.length} 条` : '',
          ].filter(Boolean).join(' · ')
        : ''
      return h('div', { className: 'cn-project-status', style: open.length > 0 || auto.stopped ? { ...S.envBar, ...S.envMissing } : S.envBar }, head, tail ? h('span', null, tail) : null)
    }

    const Panel = () => {
      const panelRef = useRef(null)
      const navigationRef = useRef(null)
      const scheme = useHostScheme(panelRef)
      injectCnStyles()
      const [tab, setTab] = useState('team')
      const [state, setState] = useState(null)
      const [sessionId, setSessionId] = useState('')
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(true)
      const [tick, setTick] = useState(0)
      const requestRef = useRef(0)
      const pendingRef = useRef(null)
      const pickSession = useCallback((id: string) => {
        if (id === sessionId) return
        requestRef.current += 1
        setSessionId(id)
        setState((current: any) => current ? { ...current, autonomy: null } : current)
      }, [sessionId])

      const refresh = useCallback(() => {
        if (pendingRef.current?.request === requestRef.current) return pendingRef.current.promise
        const request = ++requestRef.current
        setLoading(true)
        setError('')
        const promise = callRpc('state', { sessionId }).then((result) => {
          if (request !== requestRef.current) return
          setLoading(false)
          if (result?.ok) {
            const value = result.value ?? {}
            setState(value)
            if (!sessionId && value.sessions?.[0]?.id) pickSession(value.sessions[0].id)
            setTick((current) => current + 1)
          } else {
            setError(result?.error?.message ?? '读取失败')
          }
        }).catch((err) => {
          if (request !== requestRef.current) return
          setLoading(false)
          setError(String(err?.message ?? err) || '无法连接插件')
        }).finally(() => {
          if (pendingRef.current?.request === request) pendingRef.current = null
        })
        pendingRef.current = { request, promise }
        return promise
      }, [sessionId, pickSession])

      const [env, setEnv] = useState(null)
      const [envBusy, setEnvBusy] = useState('')
      const [envNote, setEnvNote] = useState('')
      const loadEnv = useCallback(() => {
        return callRpc('setup', {})
          .then((result) => {
            if (result?.ok) setEnv(result.value ?? null)
            else setEnvNote(result?.error?.message ?? '环境检测失败')
          })
          .catch((err) => {
            setEnvNote(String(err?.message ?? err) || '环境检测失败')
          })
      }, [])
      const install = useCallback(
        (target: string) => {
          setEnvBusy(target)
          setEnvNote('')
          callRpc('install', { target })
            .then((result) => {
              setEnvBusy('')
              if (result?.ok) {
                setEnvNote(target === 'mcp' ? '已注册 MCP，重启 DSH 后生效' : '已装 Blender addon')
                loadEnv()
              } else {
                setEnvNote(result?.error?.message ?? '安装失败')
              }
            })
            .catch((err) => {
              setEnvBusy('')
              setEnvNote(String(err?.message ?? err) || '安装失败')
            })
        },
        [loadEnv]
      )

      useEffect(() => {
        refresh()
        const timer = setInterval(() => { if (document.visibilityState !== 'hidden') refresh() }, 8000)
        return () => { requestRef.current += 1; clearInterval(timer) }
      }, [refresh])
      useEffect(() => { loadEnv() }, [loadEnv])
      useEffect(() => {
        const panel: any = panelRef.current
        const navigation: any = navigationRef.current
        if (!panel || !navigation) return
        const measure = () => navigation.setAttribute('aria-orientation', panel.clientWidth <= 760 ? 'horizontal' : 'vertical')
        measure()
        if (typeof ResizeObserver !== 'function') return
        const observer = new ResizeObserver(measure)
        observer.observe(panel)
        return () => observer.disconnect()
      }, [])

      const content = h(TAB_COMPONENTS[tab], tab === 'chat' || tab === 'tasks' ? { state, sessionId, onPick: pickSession, tick } : tab === 'team' ? { state, loading } : { state })
      const sessionTotal = state?.sessionsTotal ?? (state?.sessions ?? []).length
      const environmentReady = env && env.skills?.items?.length > 0 && env.skills.items.every((row: any) => row.installed) && env.mcp?.registered && env.blender?.addons?.length > 0
      const summary = state ? `${state.roles?.length ?? 0} 岗位 · ${sessionTotal} 会话` : '多角色协同、群聊、任务与各 agent 用量'
      const activeTab = TABS.find((item) => item.id === tab)
      const skillRows = env?.skills?.items ?? []
      const skillsOk = skillRows.length > 0 && skillRows.every((row: any) => row.installed)
      const addons = env?.blender?.addons ?? []
      const envBarChildren: any[] = env
        ? [
            h('span', { key: 'skills', style: S.envItem, 'data-cn-state': skillsOk ? 'ready' : 'missing' }, `技能 ${skillsOk ? '已内置' : '缺失'}`),
            h('span', { key: 'mcp', style: S.envItem, 'data-cn-state': env.mcp?.registered ? 'ready' : 'missing' }, `MCP ${env.mcp?.registered ? '已注册' : '未注册'}`),
            h('span', { key: 'addon', style: S.envItem, 'data-cn-state': addons.length > 0 ? 'ready' : 'missing' }, `Blender addon ${addons.length > 0 ? addons.join(' / ') : '未装'}`),
          ]
        : [h('span', { key: 'loading', style: S.envItem }, envNote || '检测中…')]

      return h(
        'div',
        { style: { ...S.root, ...(scheme === 'light' ? TOK_LIGHT : TOK_DARK), color: 'var(--cn-text)', colorScheme: scheme, background: 'var(--cn-canvas)' }, ref: panelRef, 'data-cn': '' },
        h(
          'div',
          { className: 'cn-shell' },
          h(
            'aside',
            { className: 'cn-sidebar', 'aria-label': 'CodeNow 工作台' },
            h('div', { className: 'cn-identity' }, h('img', { className: 'cn-brand', src: BRAND_LOGO, alt: '极源科技', width: 44, height: 44 }), h('div', null, h('div', { className: 'cn-wordmark' }, 'CodeNow'), h('div', { className: 'cn-brand-caption' }, '协同工作台'))),
            h(
              'nav',
              { style: S.tabs, className: 'cn-tabs', ref: navigationRef, role: 'tablist', 'aria-label': '协同工作台导航' },
              TABS.map((item) =>
                h(
                  'button',
                  {
                    key: item.id,
                    id: `cn-tab-${item.id}`,
                    className: 'cn-tab',
                    role: 'tab',
                    'aria-selected': item.id === tab,
                    'aria-controls': `cn-panel-${item.id}`,
                    tabIndex: item.id === tab ? 0 : -1,
                    style: item.id === tab ? S.tabSel : S.tab,
                    onClick: () => setTab(item.id),
                    onKeyDown: (event: any) => {
                      const index = TABS.findIndex((entry) => entry.id === tab)
                      const next: Record<string, number> = { ArrowRight: (index + 1) % TABS.length, ArrowDown: (index + 1) % TABS.length, ArrowUp: (index + TABS.length - 1) % TABS.length, ArrowLeft: (index + TABS.length - 1) % TABS.length, Home: 0, End: TABS.length - 1 }
                      const target = next[event.key]
                      if (target === undefined) return
                      event.preventDefault()
                      setTab(TABS[target].id)
                      event.currentTarget.parentElement.querySelectorAll('[role="tab"]')[target]?.focus()
                    },
                  },
                  icon(item.icon),
                  item.label
                )
              )
            ),
            h('div', { className: 'cn-sidebar-meta' }, summary, h('div', null, '页面可见时自动更新'))
          ),
          h(
            'main',
            { className: 'cn-main' },
            h(
              'header',
              { style: S.header, className: 'cn-header' },
              h('div', { style: { minWidth: 0 } }, h('h1', { style: S.title }, activeTab.title), h('div', { style: S.subtitle }, activeTab.description)),
              h(
                'div',
                { className: 'cn-toolbar' },
                h(
                  'div',
                  { className: 'cn-field' },
                  h('label', { className: 'cn-field-label', htmlFor: 'cn-project-session' }, '项目所属会话'),
                  h(
                    'select',
                    { id: 'cn-project-session', value: sessionId, onChange: (event: any) => pickSession(event.target.value), style: S.select },
                    !sessionId ? h('option', { value: '', style: OPTION_STYLE }, '选择会话') : null,
                    sessionId && !(state?.sessions ?? []).some((row: any) => row.id === sessionId) ? h('option', { value: sessionId, style: OPTION_STYLE }, shortSession(sessionId)) : null,
                    (state?.sessions ?? []).map((row: any) => h('option', { key: row.id, value: row.id, style: OPTION_STYLE }, sessionLabel(row)))
                  )
                ),
                h('button', { style: S.refreshBtn, onClick: refresh, disabled: loading, 'aria-busy': loading }, icon(S.refreshIcon), loading ? '刷新中…' : '刷新')
              )
            ),
            h(
              'details',
              { className: 'cn-environment' },
              h('summary', null, '运行环境', h('span', { style: { marginLeft: 'auto', color: env && !environmentReady ? 'var(--cn-warning)' : undefined }, role: 'status' }, env ? (environmentReady ? '环境已配置' : '有待配置项') : envNote || '检测中…')),
              h(
                'div',
                { style: S.envBox, className: 'cn-env' },
                ...envBarChildren,
                env && envNote ? h('span', { style: S.envMissing }, envNote) : null,
                env && !env.mcp?.registered ? h('button', { style: S.envBtn, onClick: () => install('mcp'), disabled: envBusy !== '' }, envBusy === 'mcp' ? '注册中…' : '装 MCP') : null,
                env && !(env.blender?.addons?.length > 0) ? h('button', { style: S.envBtn, onClick: () => install('addon'), disabled: envBusy !== '' }, envBusy === 'addon' ? '安装中…' : '装 Blender addon') : null
              )
            ),
            autonomyBar(state),
            h('div', { style: S.body, className: 'cn-body', role: 'tabpanel', id: `cn-panel-${tab}`, 'aria-labelledby': `cn-tab-${tab}`, tabIndex: 0 }, error ? h('div', { style: S.error, role: 'alert' }, error) : null, content)
          )
        )
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.inject(['connection'], (inner) => {
          const connection = inner.get('connection')
          if (connection && connection.rpc && typeof connection.rpc.call === 'function') {
            viaConnection = (channel, endpoint, payload) => connection.rpc.call(channel, endpoint, payload)
          }
        })
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'codenow' }, Panel))
        ctx.slots.inject('conversation.session.header.actions', () =>
          ctx.slots.register({ name: 'conversation.session.header.actions', id: 'codenow-coord', order: 21, label: () => 'AI 团队' }, CoordHeaderAction)
        )
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register({ name: 'sidebar.panellist', id: 'codenow', order: 6, label: () => '协同工作台' }, SidebarEntry)
        )
      },
    }
  },
})
