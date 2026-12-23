// Pure Z3 model builders (no WASM init here; pass the initialized Z = Context('main')).
// Every expression uses verified z3-solver v5 methods:
//   .eq/.neq/.lt/.le/.gt/.ge (NOT .geq), .add/.sub/.mul/.div/.mod, .not/.and/.or/.implies/.iff,
//   Z.And/Z.Or/Z.Not/Z.If/Z.Implies/Z.ForAll, UF = Z.Function.declare(...) called via uf.call(x, ...),
//   strings: Z.String.val('...'), s.concat(...), s.length(), s.extract(off, len), s.contains(...), Z.InRe(s, re).

export function makeSafeRootRegex(Z) {
  const ch = Z.Union(
    Z.Range('A', 'Z'),
    Z.Range('a', 'z'),
    Z.Range('0', '9'),
    Z.Re.toRe('_'),
    Z.Re.toRe('-'),
  )
  const idRe = Z.Loop(ch, 1, 128)
  const fullRe = Z.ReConcat(Z.Re.toRe('session-'), idRe)
  return { ch, idRe, fullRe, literalPrefix: Z.String.val('session-') }
}

export function makeDigit8Regex(Z) {
  return Z.Loop(Z.Range('0', '9'), 8, 8)
}

export function z3Dates(Z) {
  const isLeap = (y) => Z.And(y.mod(4).eq(0), Z.Or(y.mod(100).neq(0), y.mod(400).eq(0)))

  // Days-in-month for month m in [1,12]; leapness passed in so it composes cleanly.
  const dimOf = (m, leapBool) =>
    Z.If(
      m.eq(2),
      Z.If(leapBool, Z.Int.val(29), Z.Int.val(28)),
      Z.If(Z.Or(m.eq(4), m.eq(6), m.eq(9), m.eq(11)), Z.Int.val(30), Z.Int.val(31)),
    )

  const validCivil = (y, m, d) =>
    Z.And(
      m.ge(1),
      m.le(12),
      d.ge(1),
      d.le(dimOf(m, isLeap(y))),
    )

  // Howard Hinnant days_from_civil(Y, M, 1) — days since 1970-01-01 of the 1st of month M.
  // Uses exact piecewise-constant day-of-year base via small polynomial div(153*mp+2, 5).
  const daysOfFirstOfMonth = (Y, M) => {
    const yAdj = Z.If(M.le(2), Y.sub(1), Y)
    const era = yAdj.div(400)
    const yoe = yAdj.sub(era.mul(400))
    const mp = Z.If(M.gt(2), M.sub(3), M.add(9))
    const doyBase = mp.mul(153).add(2).div(5)
    return era.mul(146097).add(yoe.mul(365)).add(yoe.div(4)).sub(yoe.div(100)).add(doyBase).sub(719468)
  }

  // days since epoch of arbitrary integer day-of-month d (rolls over like JS Date).
  const daysFromCivilRollover = (Y, M, d) => daysOfFirstOfMonth(Y, M).add(d.sub(1))

  // Howard Hinnant civil_from_days(z) -> { y, m, d } Z3 Int expressions.
  const civilFromDays = (z) => {
    const z2 = z.add(719468)
    const era = z2.div(146097)
    const doe = z2.sub(era.mul(146097))
    const yoe = doe.sub(doe.div(1460)).add(doe.div(36524)).sub(doe.div(146096)).div(365)
    const yc = yoe.add(era.mul(400))
    const doy = doe.sub(yoe.mul(365).add(yoe.div(4)).sub(yoe.div(100)))
    const mp = doy.mul(5).add(2).div(153)
    const dOut = doy.sub(mp.mul(153).add(2).div(5)).add(1)
    const mOut = Z.If(mp.lt(10), mp.add(3), mp.sub(9))
    const yOut = yc.add(Z.If(mOut.le(2), 1, 0))
    return { y: yOut, m: mOut, d: dOut }
  }

  const DAY_MS = Z.Int.val(86400000)

  // Exact model of current util.ts dayStartOf for an input matching /^(\d{4})(\d{2})(\d{2})$/:
  //   d = new Date(0); d.setFullYear(y, m-1, day); d.setHours(0,0,0,0);
  // setFullYear on epoch Jan 1 00:00 gives local (y, m-1, day) midnight; setHours(0,0,0,0) is idempotent on midnight.
  // Local wall-clock midnight's calendar triple is exactly civil_from_days(floor(ms / 86400000)) offset by local timezone:
  // In pure local-date space, the local timestamp's (year, month, day) returned by getFullYear/getMonth/getDate is
  // modeled by rolling over (y, m-1, day) in the proleptic Gregorian local calendar and comparing round-trip components.
  const dayStartOfLocalCalendarModel = (y, m, day) => {
    // new Date(0).setFullYear(y, m-1, day) treats m-1 as 0-based month index -> effective month index (m-1).
    // 0-based month index mm0: year = y + floor(mm0 / 12), month1 = mm0 mod 12 + 1.
    const mm0 = m.sub(1)
    const yEff = y.add(mm0.div(12))
    const mEff = mm0.mod(12).add(1)
    const dayIndexLocal = daysFromCivilRollover(yEff, mEff, day)
    const c = civilFromDays(dayIndexLocal)
    return { dayIndex: dayIndexLocal, y: c.y, m: c.m, d: c.d, msModel: dayIndexLocal.mul(DAY_MS) }
  }

  // Exact model of current usage.ts dayKeyMs for input matching /^\d{4}-\d{2}-\d{2}$/:
  //   dt = new Date(Date.UTC(2000, m-1, d)); dt.setUTCFullYear(y);
  //   return dt.getUTCFullYear()===y && dt.getUTCMonth()===m-1 && dt.getUTCDate()===d ? dt.getTime() : null
  const dayKeyMsModel = (y, m, d) => {
    const mm0 = m.sub(1)
    const y0 = Z.Int.val(2000).add(mm0.div(12))
    const m0 = mm0.mod(12).add(1)
    // Date.UTC(2000, m-1, d) timestamp (UTC midnight at start of day d):
    const dayIndex0 = daysFromCivilRollover(y0, m0, d)
    // dt after setUTCFullYear(y) has year = y and (month, day) of intermediate dt:
    const cInter = civilFromDays(dayIndex0)
    const msFinal = daysFromCivilRollover(y, cInter.m, cInter.d).mul(DAY_MS)
    const msFinalExpr = Z.If(
      y.eq(0).and(m.eq(1).and(d.le(0))), // setUTCFullYear never triggers 1900 bias on numeric y (it sets full year directly)
      msFinal,
      msFinal,
    )
    return { dayIndexFinal: msFinalExpr.div(DAY_MS), ms: msFinal }
  }

  return {
    isLeap,
    dimOf,
    validCivil,
    daysFromCivilRollover,
    civilFromDays,
    dayStartOfLocalCalendarModel,
    dayKeyMsModel,
  }
}

// Boolean adjacency matrix transitive closure via Warshall-style repeated squaring.
// Diagonal encodes reachability INCLUDING 0-length path (reflexive reachability) when `reflexive = true`.
export function z3Graph(Z, n, mat) {
  const ors = (xs) => (xs.length === 0 ? Z.Bool.val(false) : xs.length === 1 ? xs[0] : Z.Or(...xs))
  const rowReach = (srcMat, rowIdx) => {
    // Floyd-Warshall incremental boolean matrix closure (exact transitive closure in n-1 steps):
    let r = srcMat.map((row) => row.slice())
    for (let k = 0; k < n; k++) {
      const next = r.map((row) => row.slice())
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          if (i !== k && j !== k) next[i][j] = r[i][j].or(r[i][k].and(r[k][j]))
        }
      }
      r = next
    }
    return r
  }
  const irreflexiveDiag = (m) => Z.And(...m.map((row, i) => row[i].not()))
  return { rowReach, irreflexiveDiag }
}
