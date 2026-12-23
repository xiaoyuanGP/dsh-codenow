# 历史 Bug → 属性测试矩阵

来源：`tests/property/bug-properties.test.mjs`（fast-check 属性测试，`npm test` 自动执行）。
反向验证：`npm run verify:properties`（`scripts/verify-properties.mjs`）在临时副本上把 Bug 改回去，确认对应测试失败；最近一次结果 6/6 变异被捕获。

| Bug | 属性测试 |
|---|---|
| BUG-01 | BUG-01 projectionValue reads record.rows.val (v7) and legacy shapes with safe string fields<br>BUG-01 readProjection reads both session-<id>.json and bare <id>.json projcache names safely (BUG-36) |
| BUG-02 | BUG-02 sessionLogOf picks highest generation and formatOf labels generation |
| BUG-03 | BUG-03 zstdFrameRanges splits by frame structure with verbatim magic bytes inside raw and compressed frames<br>BUG-03 zstdFrameRanges random garbage never throws, contiguous from 0, torn iff leftover bytes, decodeSessionFrames never throws |
| BUG-04 | BUG-04 tailSettled whitelists only a real final turn/end event |
| BUG-05 | BUG-05 planSweep only sweeps old settled one-shot non-live children with exact precedence and reason tags |
| BUG-06 | BUG-06 sweep moves via rename into TRASH_ROOT and purgeTrash enforces 30-day retention and containment |
| BUG-07 | BUG-07 roleText returns full markdown while statePayload roles strip body and file |
| BUG-08 | BUG-08 readUsage emits perSession costCny iff all day records carry it and EMPTY_USAGE is never shared |
| BUG-09 | BUG-09 trendWindow anchors on local today with 30 contiguous calendar days across DST/month/year boundaries |
| BUG-10 | BUG-10 chatLimit and chatValue bounds and cursor contract<br>BUG-10 chat RPC backward cursor pagination pages are disjoint and contiguous with cursor-aware cache |
| BUG-11 | BUG-11 sessionsPayload filters withUsage before pagination and reports filtered total with clamped limit/offset |
| BUG-12 | BUG-12 toCoordination filters deleted tasks, applies revision order on valid numeric revisions, defaults fields safely |
| BUG-13 | BUG-13 bounded session caches and filter-aware readSessionEvents cache keys |
| BUG-14 | BUG-14 messageOf/toMessages single source of truth and decodeSessionTail matches full decode |
| BUG-15 | BUG-15 policy injection safety for context.agent, codenow tool visibility and team membership roles |
| BUG-16 | BUG-16 safeRoot and storePath / legacyStorePath path containment |
| BUG-17 | BUG-17 openProject rejects invalid input, is idempotent on identical reopen, refuses overwrite and preserves delivered projects |
| BUG-18 | BUG-18 upsertTask rejects self/missing/cyclic dependencies without mutating input on throw and preserves untouched tasks |
| BUG-19 | BUG-19 recordVerification enforces independent reviewer, provenance, non-empty evidence and current artifactStamp atomically |
| BUG-20 | BUG-20 deliverBlockers equivalence, one-way implications and monotonicity under added blockers |
| BUG-21 | BUG-21 decideContinuation gating, tail-only completion, delivery dedup, deliveryNeedsRetry and markDelivery |
| BUG-22 | BUG-22 deliveryReceipts and reconcileDeliveries idempotence and no fabricated receipt keys |
| BUG-23 | BUG-23 resolveRootSession follows only subagent origin, breaks cycles and bounds depth <= 32 |
| BUG-24 | BUG-24 input validation: chatLimit and rpcRequestRejection cross-origin / non-loopback / bad principal rules |

合计：24 个 Bug， 27 条属性测试。
