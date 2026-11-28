// Swiss stage as a real bracket — 0–0 → 1–0/0–1 → … → 3–0 / 3–1 / 3–2 / 0–3 —
// that doubles as a simulator: click the team you think wins each match; once
// a round is fully decided the next one pairs up (swissPools.ts) until every
// team lands in a final box. Real results fill in as they happen and always
// override a pick. Your Pick'em is what your simulation puts in the 3–0,
// 3–1 + 3–2 and 0–3 boxes; it freezes when the stage starts and is then graded.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { BracketStage, EventBracket, StageOdds } from './api'
import type { BTeam } from './bracketGraph'
import { PICK_COUNT, emptyPicks, pickedCount, sanitize, swissRecords, grade, score, isLocked, lockTime, type Picks, type Zone, type Grade } from './pickemRules'
import { swissState, picksFrom, POOL_MATCHES, FINAL_TEAMS, STAGE_MATCHES, type PoolMatch, type Finisher } from './swissPools'
import { simulateChances, picksFromChances, type Chances } from './swissOdds'
import { OUTSIDE_PICKS } from './pickemPredictions'
import { TeamLogo, LiveBadge } from './ui'
import { dayAndClock } from './time'

const pct = (x: number) => `${Math.round(x * 100)}%`

// ---- storage (this browser only; wrapped — storage can be unavailable) ----------
function load<T>(key: string, parse: (raw: unknown) => T, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? parse(JSON.parse(raw)) : fallback } catch { return fallback }
}
function save(key: string, v: unknown) { try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* ignore */ } }
const picksKey = (id: string) => `csodds.pickem.${id}`
const simKeyOf = (id: string) => `csodds.swisssim.${id}`
const parseWinners = (raw: unknown): Record<string, number> => {
  const out: Record<string, number> = {}
  if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw)) if (typeof v === 'number') out[k] = v
  return out
}

// ---- bracket shape -------------------------------------------------------------
interface FinalBox { kind: 'final'; rec: string; tone: 'win' | 'lose' }
type Box = { kind: 'pool'; rec: string } | FinalBox
const COLUMNS: { label: string; boxes: Box[] }[] = [
  { label: 'Round 1', boxes: [{ kind: 'pool', rec: '0-0' }] },
  { label: 'Round 2', boxes: [{ kind: 'pool', rec: '1-0' }, { kind: 'pool', rec: '0-1' }] },
  { label: 'Round 3', boxes: [{ kind: 'pool', rec: '2-0' }, { kind: 'pool', rec: '1-1' }, { kind: 'pool', rec: '0-2' }] },
  { label: 'Round 4', boxes: [
    { kind: 'final', rec: '3-0', tone: 'win' }, { kind: 'pool', rec: '2-1' }, { kind: 'pool', rec: '1-2' }, { kind: 'final', rec: '0-3', tone: 'lose' },
  ] },
  { label: 'Round 5', boxes: [{ kind: 'final', rec: '3-1', tone: 'win' }, { kind: 'pool', rec: '2-2' }, { kind: 'final', rec: '1-3', tone: 'lose' }] },
  { label: 'Result', boxes: [{ kind: 'final', rec: '3-2', tone: 'win' }, { kind: 'final', rec: '2-3', tone: 'lose' }] },
]
const dash = (rec: string) => rec.replace('-', '–')
const GRADE_RING: Record<Grade, string> = {
  correct: 'ring-2 ring-emerald-400 bg-emerald-500/20',
  wrong: 'ring-2 ring-rose-400 bg-rose-500/15 opacity-70',
  pending: 'ring-1 ring-white/20 bg-neutral-800',
}
const CIRCLE = 52
const MODEL_RUNS = 2000

export default function SwissBracket({ stage, probs, pickOdds, serieId }: {
  stage: BracketStage; probs: EventBracket['probs']; pickOdds?: StageOdds; serieId: string
}) {
  const odds = pickOdds?.odds
  const teamIds = useMemo(() => [...new Set(stage.matches.flatMap((m) => m.teams.map((t) => t.id)))], [stage.matches])
  const teamById = useMemo(() => new Map(stage.matches.flatMap((m) => m.teams).map((t) => [t.id, t])), [stage.matches])

  const [winners, setWinners] = useState<Record<string, number>>(() => load(simKeyOf(stage.tournamentId), parseWinners, {}))
  // last saved Pick'em — what counts once the stage has started
  const stored = useRef<Picks | null>(null)
  stored.current ??= load(picksKey(stage.tournamentId), (r) => sanitize(r, teamIds), emptyPicks())
  const touched = useRef(false) // the user changed the simulation this visit
  const sim = useMemo(() => swissState(stage.matches, winners), [stage.matches, winners])
  const realRec = useMemo(() => swissRecords(stage.matches), [stage.matches])

  const locked = isLocked(stage.matches)
  const canSim = (sim.pools.get('0-0')?.length ?? 0) === POOL_MATCHES['0-0']
  const locks = lockTime(stage.matches)
  // until the stage starts, the Pick'em is whatever the simulation implies
  const picks = !locked && touched.current ? picksFrom(sim) : stored.current
  const count = pickedCount(picks)
  const tally = score(picks, realRec)

  // ---- the model's Pick'em (thousands of simulated stages; computed on demand) ----
  const [compare, setCompare] = useState(false)
  const [chances, setChances] = useState<Map<number, Chances> | null>(null)
  useEffect(() => {
    if (!compare || chances || !odds) return
    // a timeout so "Calculating…" paints before the (≈1 s) simulation runs
    const t = setTimeout(() => setChances(simulateChances(stage.matches, odds, MODEL_RUNS)), 30)
    return () => clearTimeout(t)
  }, [compare, chances, odds, stage.matches])
  const modelPicks = useMemo(() => (chances ? picksFromChances(chances) : null), [chances])

  // other people's picks for this stage (pickemPredictions.ts), names → team ids
  const outside = useMemo(() => {
    const byName = new Map([...teamById.values()].map((t) => [t.name.toLowerCase(), t.id]))
    return OUTSIDE_PICKS.filter((o) => o.serie === serieId && o.stage.toLowerCase() === stage.name.toLowerCase()).map((o) => {
      const p = emptyPicks()
      const unknown: string[] = []
      for (const zone of ['30', 'adv', '03'] as Zone[]) o[zone].forEach((name, i) => {
        const id = byName.get(name.trim().toLowerCase())
        if (id == null) unknown.push(name)
        else if (i < p[zone].length) p[zone][i] = id
      })
      return { who: o.who, source: o.source, picks: p, unknown }
    })
  }, [teamById, serieId, stage.name])

  useEffect(() => {
    if (!touched.current) return
    save(simKeyOf(stage.tournamentId), winners)
    if (!locked) { stored.current = picksFrom(sim); save(picksKey(stage.tournamentId), stored.current) }
  }, [winners, sim, locked, stage.tournamentId])

  // functional updates: several quick clicks must all count
  const pickWinner = (m: PoolMatch, team: BTeam) => {
    touched.current = true
    setWinners((prev) => {
      const next = { ...prev }
      if (next[m.key] === team.id) delete next[m.key] // click again to undo
      else next[m.key] = team.id
      return next
    })
  }
  const reset = () => { touched.current = true; setWinners({}) }

  // ---- pieces (plain render functions) ----
  const circle = (team: BTeam, ring: string, dim = false, size = CIRCLE) => (
    <span className={`relative grid place-items-center rounded-full transition ${ring} ${dim ? 'opacity-40 grayscale' : ''}`}
      style={{ width: size, height: size }}>
      <TeamLogo name={team.name} logo={team.logo} size={Math.round(size * 0.62)} />
    </span>
  )

  const matchRow = (m: PoolMatch, pop: boolean) => {
    const real = m.status === 'finished' && !m.picked && !m.simulated && m.winnerId != null
    const open = canSim && !real
    const pr = m.id != null ? probs[String(m.id)] : undefined
    const side = (t: BTeam, other: BTeam) => {
      const won = m.winnerId === t.id
      const lost = m.winnerId != null && !won
      const ring = won && m.picked ? 'ring-2 ring-violet-400 bg-violet-500/15' : 'bg-neutral-800 ring-1 ring-white/15'
      const p = pr?.[String(t.id)]
      const body = (
        <>
          {circle(t, `${ring} ${open ? 'group-hover:ring-white/50' : ''}`, lost)}
          <span className={`max-w-full truncate text-[11px] font-semibold leading-tight ${lost ? 'text-neutral-600' : won && m.picked ? 'text-violet-200' : 'text-neutral-200'}`}>{t.name}</span>
          {!real && p != null && <span className={`text-[10px] font-semibold tabular-nums ${p >= 0.5 ? 'text-emerald-400' : 'text-neutral-500'}`}>{pct(p)}</span>}
        </>
      )
      return open ? (
        <button key={t.id} type="button" onClick={() => pickWinner(m, t)} aria-pressed={won}
          aria-label={won ? `${t.name} picked to beat ${other.name}. Click to undo` : `Pick ${t.name} to beat ${other.name}`}
          className={`group flex w-[76px] shrink-0 flex-col items-center gap-1 ${pop ? 'swiss-pop' : ''}`}>{body}</button>
      ) : (
        <div key={t.id} title={t.name} className={`flex w-[76px] shrink-0 flex-col items-center gap-1 ${pop ? 'swiss-pop' : ''}`}>{body}</div>
      )
    }
    const mid = m.status === 'running' ? <LiveBadge className="text-[9px]" />
      : real ? `${m.scores[String(m.a.id)] ?? 0}–${m.scores[String(m.b.id)] ?? 0}`
      : 'vs'
    return (
      <div key={m.key} className={`relative flex items-start justify-center gap-1 rounded-xl px-1.5 py-2 ${
        m.simulated ? 'border border-dashed border-violet-400/30 bg-violet-500/[0.03]' : 'bg-white/[0.03] ring-1 ring-white/5'
      }`}>
        {m.simulated && <span className="absolute left-1.5 top-1 text-[8px] font-bold uppercase tracking-wider text-violet-300/70">sim</span>}
        {side(m.a, m.b)}
        {m.id != null
          ? <Link to={`/match/${m.id}`} title="Match details" className="mt-4 w-9 shrink-0 text-center text-[11px] font-bold tabular-nums text-neutral-500 hover:text-white">{mid}</Link>
          : <span className="mt-4 w-9 shrink-0 text-center text-[11px] text-neutral-600">{mid}</span>}
        {side(m.b, m.a)}
      </div>
    )
  }

  const emptyCircle = (key: string) => (
    <span key={key} className="flex w-[76px] shrink-0 flex-col items-center gap-1">
      <span className="grid place-items-center rounded-full border border-dashed border-white/15 text-sm text-neutral-700" style={{ width: CIRCLE, height: CIRCLE }}>?</span>
      <span className="text-[11px] leading-tight text-neutral-700">TBD</span>
    </span>
  )

  const poolBox = (rec: string) => {
    const ms = sim.pools.get(rec) ?? []
    const want = POOL_MATCHES[rec] ?? ms.length
    return (
      <section key={rec} className="rounded-2xl bg-white/[0.03] p-2 ring-1 ring-white/10">
        <h4 className="mb-1.5 px-1 font-display text-sm font-bold tabular-nums text-neutral-300">{dash(rec)}</h4>
        <div className="flex flex-col gap-1.5">
          {ms.map((m) => matchRow(m, rec !== '0-0'))}
          {Array.from({ length: Math.max(0, want - ms.length) }, (_, i) => (
            <div key={`e${i}`} className="flex items-start justify-center gap-1 rounded-xl px-1.5 py-2 ring-1 ring-white/5">
              {emptyCircle('a')}<span className="mt-4 w-9 text-center text-[11px] text-neutral-700">vs</span>{emptyCircle('b')}
            </div>
          ))}
        </div>
      </section>
    )
  }

  const finisher = (f: Finisher, win: boolean) => (
    <div key={f.team.id} title={f.team.name} className="swiss-pop flex w-[76px] flex-col items-center gap-1">
      {circle(f.team, f.sim ? 'ring-2 ring-violet-400/70 bg-violet-500/10' : 'bg-neutral-800 ring-1 ring-white/25', !win)}
      <span className={`max-w-full truncate text-[11px] font-semibold leading-tight ${win ? 'text-white' : 'text-neutral-500'}`}>{f.team.name}</span>
    </div>
  )

  const finalBox = (b: FinalBox) => {
    const got = sim.finals.get(b.rec) ?? []
    const want = FINAL_TEAMS[b.rec] ?? got.length
    const win = b.tone === 'win'
    return (
      <section key={b.rec} className={`rounded-2xl p-2 ring-1 ${win ? 'bg-emerald-500/[0.07] ring-emerald-400/30' : 'bg-rose-500/[0.06] ring-rose-400/20'}`}>
        <div className="mb-1.5 flex items-baseline justify-between gap-2 px-1">
          <h4 className={`font-display text-sm font-bold tabular-nums ${win ? 'text-emerald-300' : 'text-rose-300'}`}>{dash(b.rec)}</h4>
          <span className="text-[9px] font-bold uppercase tracking-wider text-neutral-500">{win ? 'Advance' : 'Eliminated'}</span>
        </div>
        <div className="flex flex-wrap justify-center gap-1">
          {got.map((f) => finisher(f, win))}
          {Array.from({ length: Math.max(0, want - got.length) }, (_, i) => emptyCircle(`e${i}`))}
        </div>
      </section>
    )
  }

  // ---- Pick'em summary ----
  const pickGroup = (zone: Zone, label: string, tone: string, from: Picks = picks, size = 36) => (
    <div className="min-w-0">
      {label && <div className={`mb-1 text-[10px] font-bold uppercase tracking-wider ${tone}`}>{label}</div>}
      <div className="flex flex-wrap gap-1.5">
        {from[zone].map((id, i) => {
          const t = id != null ? teamById.get(id) : undefined
          if (!t) return <span key={i} className="grid place-items-center rounded-full border border-dashed border-white/15 text-xs text-neutral-700" style={{ width: size, height: size }}>?</span>
          const r = realRec.get(t.id)
          const g = grade(zone, r)
          return (
            <span key={i} title={`${t.name}${locked ? ` · ${r ? `${r.w}–${r.l}` : '0–0'}${g !== 'pending' ? ` · ${g}` : ''}` : ''}`}>
              {circle(t, locked ? GRADE_RING[g] : 'bg-neutral-800 ring-1 ring-white/20', false, size)}
            </span>
          )
        })}
      </div>
    </div>
  )

  // ---- comparison: you vs the model vs other people ----
  const anyResults = realRec.size > 0
  const sameAs = (a: Picks, b: Picks) =>
    (['30', 'adv', '03'] as Zone[]).reduce((n, z) => n + a[z].filter((id) => id != null && b[z].includes(id)).length, 0)
  const compareRow = (key: string, who: ReactNode, p: Picks, note?: ReactNode, isModel = false) => {
    const sc = score(p, realRec)
    return (
      <tr key={key} className="border-t border-white/5 align-middle">
        <td className="py-2 pr-3">
          <div className="text-[12px] font-semibold text-white">{who}</div>
          {note && <div className="text-[10px] text-neutral-500">{note}</div>}
        </td>
        <td className="py-2 pr-3">{pickGroup('30', '', '', p, 28)}</td>
        <td className="py-2 pr-3">{pickGroup('adv', '', '', p, 28)}</td>
        <td className="py-2 pr-3">{pickGroup('03', '', '', p, 28)}</td>
        <td className="whitespace-nowrap py-2 text-right text-[11px] tabular-nums">
          {anyResults
            ? <><span className="text-emerald-300">{sc.correct} ✓</span> <span className="text-rose-300">{sc.wrong} ✗</span> <span className="text-neutral-500">{sc.pending} open</span></>
            : !isModel && modelPicks ? <span className="text-neutral-400">{sameAs(p, modelPicks)}/10 same as model</span> : <span className="text-neutral-600">—</span>}
        </td>
      </tr>
    )
  }
  const comparePanel = () => (
    <div className="mt-4 border-t border-white/10 pt-3">
      {odds && !chances && (
        <p className="pb-3 text-center text-[12px] text-neutral-500">Calculating: playing the stage {MODEL_RUNS.toLocaleString()} times with the model's odds…</p>
      )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left">
              <thead>
                <tr className="text-[10px] font-bold uppercase tracking-wider">
                  <th className="pb-1 text-neutral-500">Who</th>
                  <th className="pb-1 text-emerald-300">3–0</th>
                  <th className="pb-1 text-sky-300">Advance</th>
                  <th className="pb-1 text-rose-300">0–3</th>
                  <th className="pb-1 text-right text-neutral-500">{anyResults ? 'Score' : 'vs model'}</th>
                </tr>
              </thead>
              <tbody>
                {compareRow('you', 'You', picks, count < PICK_COUNT ? `${count}/10 picked` : undefined)}
                {modelPicks && compareRow('model', <>Model{pickOdds && <span className="font-normal text-neutral-500"> · {pickOdds.model}</span>}</>, modelPicks,
                  `${MODEL_RUNS.toLocaleString()} simulated stages, ${pickOdds?.locked ? 'locked to pre-stage ratings' : 'locks when the stage starts'}`, true)}
                {outside.map((o, i) => compareRow(`o${i}`, o.who, o.picks,
                  <>{o.source}{o.unknown.length ? <span className="text-amber-400"> · unmatched: {o.unknown.join(', ')}</span> : null}</>))}
              </tbody>
            </table>
          </div>
          {outside.length === 0 && <p className="mt-2 text-[11px] text-neutral-600">No other predictions added for this stage yet.</p>}
          {!odds && <p className="mt-2 text-[11px] text-neutral-600">The model's picks appear after the next full ratings rebuild.</p>}
          {chances && <details className="mt-3">
            <summary className="cursor-pointer text-[11px] font-semibold text-neutral-400 hover:text-white">Model's chances per team</summary>
            <table className="mt-2 w-full text-[12px] tabular-nums">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-neutral-500">
                  <th className="pb-1 text-left font-bold">Team</th>
                  <th className="pb-1 text-right font-bold">3–0</th>
                  <th className="pb-1 text-right font-bold">3–1 / 3–2</th>
                  <th className="pb-1 text-right font-bold">Advance</th>
                  <th className="pb-1 text-right font-bold">0–3</th>
                </tr>
              </thead>
              <tbody>
                {[...chances].sort((a, b) => (b[1].p30 + b[1].pAdv) - (a[1].p30 + a[1].pAdv)).map(([id, c]) => {
                  const t = teamById.get(id)
                  return t ? (
                    <tr key={id} className="border-t border-white/5">
                      <td className="py-1"><span className="flex items-center gap-2"><TeamLogo name={t.name} logo={t.logo} size={18} />{t.name}</span></td>
                      <td className="py-1 text-right text-emerald-300">{pct(c.p30)}</td>
                      <td className="py-1 text-right text-sky-300">{pct(c.pAdv)}</td>
                      <td className="py-1 text-right font-semibold text-white">{pct(c.p30 + c.pAdv)}</td>
                      <td className="py-1 text-right text-rose-300">{pct(c.p03)}</td>
                    </tr>
                  ) : null
                })}
              </tbody>
            </table>
          </details>}
    </div>
  )

  let status: ReactNode
  if (!canSim) status = `The simulator opens once all 16 teams are drawn into round 1 (${teamIds.length} of 16 so far).`
  else if (locked) {
    const done = stage.matches.length >= STAGE_MATCHES && stage.matches.every((m) => m.status === 'finished')
    const rest = done ? '' : ' You can still simulate the matches left to play.'
    status = count
      ? <>{done ? 'Stage complete' : "Pick'em locked"}: <span className="text-emerald-300">{tally.correct} correct</span>{done ? null : <> · <span className="text-neutral-300">{tally.pending} still alive</span></>} · <span className="text-rose-300">{tally.wrong} wrong</span>.{rest}</>
      : done ? "Stage complete: final results and Pick'em scores." : `Pick'em locked: this stage has started.${rest}`
  }
  else status = <>Click the team you think wins each match. The next round pairs up once a round is complete. {sim.decided}/{STAGE_MATCHES} decided
    {locks ? <> · Pick'em locks {dayAndClock(locks).replace(/^In /, 'in ')}</> : null}</>

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-bold text-white">{stage.name} · Swiss simulator</h2>
          <p className="text-[12px] text-neutral-500" aria-live="polite">{status}</p>
        </div>
        {canSim && Object.keys(winners).length > 0 && (
          <button type="button" onClick={reset}
            className="rounded-lg bg-white/5 px-3 py-1.5 text-xs font-medium text-neutral-300 hover:bg-white/10 hover:text-white">
            Reset simulation
          </button>
        )}
      </div>

      {canSim && (
        <div className="mb-5 rounded-2xl bg-white/[0.03] p-3 ring-1 ring-white/10">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">Your Pick'em · {count}/{PICK_COUNT}</h3>
            <span className="flex items-center gap-3">
              <span className="text-[10px] text-neutral-600">{locked ? 'Frozen at the start of the stage' : 'Fills in from your simulation'}</span>
              {(odds || outside.length > 0) && (
                <button type="button" onClick={() => setCompare((v) => !v)} aria-expanded={compare}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    compare ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40' : 'bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                  }`}>
                  {compare ? 'Hide predictions' : 'Model & pundit predictions'}
                </button>
              )}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-[auto_1fr_auto]">
            {pickGroup('30', '3–0', 'text-emerald-300')}
            {pickGroup('adv', 'Advance (3–1 / 3–2)', 'text-sky-300')}
            {pickGroup('03', '0–3', 'text-rose-300')}
          </div>
          {compare && comparePanel()}
        </div>
      )}

      {/* bracket: wider than the page column on big screens, scrolls sideways on small ones */}
      <div className="relative left-1/2 w-[min(1320px,calc(100vw-2rem))] -translate-x-1/2">
        <div className="overflow-x-auto pb-3">
          <div className="grid min-w-[1220px] grid-cols-6 gap-4">
            {COLUMNS.map((c) => (
              <div key={c.label} className="text-center text-[10px] font-semibold uppercase tracking-wider text-neutral-600">{c.label}</div>
            ))}
            {COLUMNS.map((c) => (
              <div key={c.label} className="flex flex-col justify-center gap-4">
                {c.boxes.map((b) => (b.kind === 'pool' ? poolBox(b.rec) : finalBox(b)))}
              </div>
            ))}
          </div>
        </div>
      </div>

      <p className="mt-3 text-[11px] text-neutral-600">
        Violet = your simulated picks; dashed "sim" matches are projected pairings (top Buchholz vs bottom in each pool, no rematches).
        The official seeds aren't known, so a projected round can differ from Valve's real draw, round 2 especially.
        Real results and real draws replace them as they happen. Pick'em uses the official
        format (2 at 3–0, 6 advancing, 2 at 0–3; an advance pick counts at 3–1 or 3–2) and is saved in this browser only.
        Percentages are the model's odds for that match.
      </p>
    </div>
  )
}
