# 隐含不变量与形式化验证

本文件列出 dsh-codenow 源码中隐含的不变量、验证方式与结论。
验证入口：`npm run formal`（`formal/prove.mjs`），产物：

- `formal/proof-results.json` — Z3 证明结果（`unsat` = 性质已证；`sat` = 反例）
- `formal/model-check-results.json` — 实现级穷举/模型检查结果

最近一次结果：**15/15 条 Z3 引理 proved，8/8 条模型检查通过，合计 7,442,027 个 case，用时约 4.9 s**。

## 方法

| 方法 | 适用 | 本仓库样本 |
|---|---|---|
| Z3（SMT） | 日历算法的代数性质（单调、周期、闰年表） | `calendar-400y-period`、`dayIndex-monotonic-in-day/year`、`validCivil-month-1..12` |
| 穷举证明（有限输入空间） | 输入空间有限的纯函数：8 位 `YYYYMMDD` / `YYYY-MM-DD` 日期（0000..9999 × 12 × 31 = 3,720,000 例） | `dayStartOf-exhaustive`、`dayKeyMs-exhaustive` |
| 穷举 / fuzz 模型检查 | 参数为小集合或结构受限的决策函数 | `safeRoot`、`chatLimit`、`taskStageOf`、`toCoordination`、`planSweep`、`decideContinuation` |
| 属性测试（fast-check） | 有历史 Bug 的完整业务链路 | `tests/property/bug-properties.test.mjs`（24 个 Bug、27 条属性测试），见 `docs/bug-properties.md` |
| 差分测试 | 重构前后行为等价 | `scripts/differential.mjs`（基线 vs 当前，随机状态机序列 + 24 个真实会话 zstd 帧） |
| 变异测试 | 属性测试本身的有效性 | `scripts/verify-properties.mjs`（6/6 变异被属性测试捕获） |

## 已证不变量

| 编号 | 不变量 | 位置 | 验证方式 | 状态 |
|---|---|---|---|---|
| INV-01 | `dayStartOf(stamp) !== null ⇔ stamp` 是合法公历日期；返回值是本地时区该日 0 点（0 点处于 DST 跳变空隙的地点为 01:00） | `src/host/util.ts` `dayStartOf` | 完整合法输入空间穷举（3,720,000 例）+ 越界样本 | 已证 |
| INV-02 | `dayKeyMs(key) !== null ⇔ key` 是合法公历日期；返回 UTC 该日 00:00 毫秒；全序单调 | `src/host/usage.ts` `dayKeyMs` | 完整合法输入空间穷举（3,720,000 例） | 已证 |
| INV-03 | `dayIndex(y+400,m,d) = dayIndex(y,m,d) + 146097`（400 年格里高利周期） | 日历模型 `formal/models.mjs` `daysFromCivilRollover` | Z3（unsat，476 ms） | 已证 |
| INV-04 | 同月内 `d1 < d2 ⇒ dayIndex(y,m,d1) < dayIndex(y,m,d2)` | 同上 | Z3 | 已证 |
| INV-05 | 跨年 `y1 < y2 ⇒ dayIndex(y1,m,d) < dayIndex(y2,m,d)` | 同上 | Z3 | 已证 |
| INV-06 | `validCivil(y,m,d) ⇔ 1 ≤ d ≤ dimOf(m, isLeap(y))`，逐月 12 条 | 同上 | Z3（12 条引理） | 已证 |
| INV-07 | `safeRoot(x)` 结果要么 `null` 要么 `/^session-[A-Za-z0-9_-]{1,128}$/`，且幂等；越界长度拒绝 | `src/host/autonomy.ts` `safeRoot` | 穷举 8³ + 边界样例（602 例） | 通过 |
| INV-08 | `chatLimit(v) ∈ [1,500]`；非整数 / 布尔 / 空串一律默认 50 | `src/host/coordination.ts` `chatLimit` | 穷举 -2..505 + 特殊值（527 例） | 通过 |
| INV-09 | `taskStageOf` 状态机真值表（completed→review；blockedBy 非空→blocked；pending→queued；in_progress 且 `liveCount===0 && stallMs>0 && at>0 && now-at>stallMs` → stalled；其余 working/unknown）；`liveCount === null` 绝不判 stalled | `src/host/coordination.ts` `taskStageOf` | 穷举 6 状态 × 2 blockedBy × 5 ctx × 2 at（120 例） | 通过 |
| INV-10 | `toCoordination`：同 id 任务取最大 revision；返回的 `tasks` 中不存在 `status === 'deleted'` | `src/host/coordination.ts` `toCoordination` | 固定种子 fuzz（200 组） | 通过 |
| INV-11 | `planSweep` 排除集划分：`scanned = candidates.length + Σ excludedBy`；候选与 `liveIds` 不相交（归一化比较） | `src/host/sweep.ts` `planSweep` | 固定种子 fuzz（300 组） | 通过 |
| INV-12 | `decideContinuation`：`deliver=true` 且 reason 以 `child-turn` 开头时，对应 child 的 `tailType` 必须是 `turn/end`；其他 deliver 只允许 `project-continuation` | `src/host/autonomy.ts` `decideContinuation` | 固定种子 fuzz（150 组） | 通过 |
| INV-13 | 隔离区保留期自桶日结束起算 30 天；`purgeTrash` 只删 `TRASH_ROOT` 之内路径 | `src/host/sweep.ts` `purgeTrash` | 属性测试 BUG-06 | 通过 |
| INV-14 | `recordVerification`：Lead 不能代录复核；reviewer ≠ task.owner / ownerSessionId；`artifactStamp` 必须等于当前 stamp；`verdict === 'pass'` 时产物必须存在 | `src/host/project.ts` + `src/host/autonomy.ts` | 属性测试 BUG-19 + BUG-24 route 守卫 | 通过 |
| INV-15 | 代码执行路径不调用 `rmSync` 删除会话目录（只 `renameSync` 搬入隔离区）；只有 `purgeTrash` 删除隔离区过期项 | `src/host/sweep.ts` | 源码审计 + BUG-06 | 通过 |

## 审计中发现的基线反例（已在实现中修复）

以下反例均用真实输入在 Node 中复现过，修复后由属性测试/穷举持续守住：

1. `dayStartOf('20230229')` 返回 2023-03-01 零点（非 null）—— 违反「非法日期返回 null」。修法：解析后校验 `getFullYear/getMonth/getDate` 回卷相等。
2. `dayKeyMs('2023-02-29')` 同理返回 3 月 1 日；`dayKeyMs('2026-13-01')` 返回 2027-01-01。修法同上（UTC 分量比较）。
3. 年份 `0099` 被 `new Date(99, ...)` 映射到 1999 年（0–99 偏置）。修法：`setFullYear(y, …)`（不传年份给 `Date` 构造器）与 `setUTCFullYear(y)`。
4. `purgeTrash` 用 `dayStart + 86400000` 表示「次日 0 点」，在 25 小时夏令时回拨日（如 `America/New_York` 2023-11-05）提前 1 小时删——修法：用 `dayStamp`（桶日期字符串）自桶日结束起算。
5. `planSweep` 只归一化 `liveIds` 未归一化 `row.id`：活会话 `session-live1` 同时计入 live 与 candidate —— 修法：比较前统一 `normalizeSessionId`。已由 `planSweep-partition` 模型检查与 BUG-05 守住。
6. `pickTeamRows` 漏掉自身与父任务 —— 修法：按 `root` / `parent` 归属关系补齐。

## 已知边界与未覆盖项

- **JS `Date` 语义**：Z3 证明针对 `formal/models.mjs` 中的 Hinnant 公历模型（与 JS `Date` 的本地/UTC 日历实现相互独立），而 `dayStartOf` / `dayKeyMs` 的穷举证明直接跑真实实现；两者的一致性是经验事实（3.72M 例全过），不是对 V8/Node `Date` 源码的形式化证明。
- **时区**：`dayStartOf` 依赖本地时区与历史时区数据库。`Asia/Shanghai` 在 1919-04-13 存在 00:00→01:00 的口令时跳变：该日 `dayStartOf('19190413')` 返回 01:00（日期分量正确、小时非 0），穷举检查已显式豁免此类 DST 空隙日。
- **没有真实样本的分支**：`tailUnsettled` / `oneShot` / `modeUnknown` 排除分支在真实磁盘上无样本，`node index.js` 自检按「未验证」打印，不计通过。
- `toCoordination` / `planSweep` / `decideContinuation` 的 fuzz 为固定种子抽样（非全空间穷举）；对应更强的不变量由属性测试补充。
