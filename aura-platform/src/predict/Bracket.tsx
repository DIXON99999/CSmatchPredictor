// Bracket page: an event's stages as a bracket (or Swiss record grid). On open,
// the latest results replay in order — the score lands, then the winner's chip
// slides into its next slot and the loser drops to the lower bracket or fades out.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { getBracket, eventName, type BracketStage, type EventBracket } from './api'
import {
  layoutBracket, bracketMoves, pickReplay, batchMoves, defaultStage,
  type LaidMatch, type Move, type Slot, type BracketLayout, type BTeam,
} from './bracketGraph'
import { ThemedCard, TeamLogo, LiveBadge, Segmented, Spinner, ErrorNote } from './ui'
import { dayAndClock, fullDate, relativeDay, shortDate } from './time'
import { usePoll } from './usePoll'
import SwissBracket from './SwissBracket'
import PlayoffPicks from './PlayoffPicks'
import { usePlayoffSim, type PlayoffSim } from './usePlayoffSim'
import type { PairOdds } from './swissOdds'

const pct = (x: number) => `${Math.round(x * 100)}%`
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// ---- replay state ----------------------------------------------------------

interface ReplayState {
  /** slots whose team hasn't "arrived" yet */
  hidden: Set<string>
  /** matches whose result hasn't been revealed yet */
  pending: Set<number>
}
const EMPTY: ReplayState = { hidden: new Set(), pending: new Set() }

const seenKey = (tournamentId: string) => `csodds.bracket.seen.${tournamentId}`
function readSeen(id: string): number | null {
  try { const v = localStorage.getItem(seenKey(id)); return v ? Number(v) || null : null } catch { return null }
}
function writeSeen(id: string, at: number) {
  try { localStorage.setItem(seenKey(id), String(at)) } catch { /* private mode — fine */ }
}

/** Fly a clone of the chip at slot `from` to slot `to` (both inside `content`). */
function fly(content: HTMLElement, scroller: HTMLElement | null, overlay: HTMLElement, from: string, to: string, kind: 'win' | 'lose') {
  return new Promise<void>((done) => {
    const src = content.querySelector<HTMLElement>(`[data-slot="${from}"] [data-chip]`)
    const dstSlot = content.querySelector<HTMLElement>(`[data-slot="${to}"]`)
    const dst = dstSlot?.querySelector<HTMLElement>('[data-chip]') ?? dstSlot
    if (!src || !dst || !dstSlot) return done()
    // keep the landing spot in view when the bracket scrolls sideways (phones)
    if (scroller) {
      const s = scroller.getBoundingClientRect(), d = dst.getBoundingClientRect()
      if (d.right > s.right - 16 || d.left < s.left + 16)
        scroller.scrollBy({ left: d.left - s.left - s.width / 2 + d.width / 2, behavior: 'smooth' })
    }
    const c = content.getBoundingClientRect(), a = src.getBoundingClientRect(), b = dst.getBoundingClientRect()
    const ghost = src.cloneNode(true) as HTMLElement
    ghost.classList.remove('invisible')
    ghost.classList.add('bracket-ghost', kind === 'win' ? 'bracket-ghost-win' : 'bracket-ghost-lose')
    Object.assign(ghost.style, { left: `${a.left - c.left}px`, top: `${a.top - c.top}px`, width: `${a.width}px`, height: `${a.height}px` })
    overlay.appendChild(ghost)
    const dx = b.left - a.left, dy = b.top - a.top
    const anim = ghost.animate([
      { transform: 'translate(0, 0) scale(1)', width: `${a.width}px` },
      { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 14}px) scale(1.08)`, offset: 0.5 },
      { transform: `translate(${dx}px, ${dy}px) scale(1)`, width: `${b.width}px` },
    ], { duration: 850, easing: 'cubic-bezier(0.3, 0.7, 0.2, 1)' })
    anim.onfinish = anim.oncancel = () => {
      ghost.remove()
      dstSlot.classList.add('slot-land')
      setTimeout(() => dstSlot.classList.remove('slot-land'), 700)
      done()
    }
  })
}

/** Runs the replay for one stage: what to hide, then reveals step by step. */
function useReplay(stageId: string, moves: Move[], refs: {
  content: RefObject<HTMLDivElement | null>; scroller: RefObject<HTMLDivElement | null>; overlay: RefObject<HTMLDivElement | null>
}) {
  const [state, setState] = useState<ReplayState>(EMPTY)
  const [info, setInfo] = useState<{ count: number; reason: string; running: boolean } | null>(null)
  const token = useRef(0)
  const known = useRef<Set<number> | null>(null)
  /** last-visit time, read once before we overwrite it (survives StrictMode's remount) */
  const since = useRef<number | null | undefined>(undefined)

  const run = useCallback(async (list: Move[], reason: string) => {
    const my = ++token.current
    if (!list.length) { setState(EMPTY); setInfo({ count: 0, reason, running: false }); return }
    if (reducedMotion()) { setState(EMPTY); setInfo({ count: list.length, reason, running: false }); return }
    const hidden = new Set<string>(), pending = new Set<number>()
    for (const mv of list) {
      pending.add(mv.matchId)
      if (mv.winner.to) hidden.add(mv.winner.to)
      if (mv.loser?.to) hidden.add(mv.loser.to)
    }
    const push = () => setState({ hidden: new Set(hidden), pending: new Set(pending) })
    push()
    setInfo({ count: list.length, reason, running: true })
    await wait(800)
    // a round at a time: every score in the round lands, then all chips fly together
    for (const round of batchMoves(list)) {
      if (token.current !== my) return
      for (const mv of round) pending.delete(mv.matchId)
      push()
      await wait(600)
      if (token.current !== my) return
      const { content, scroller, overlay } = refs
      if (content.current && overlay.current) {
        const c = content.current, s = scroller.current, o = overlay.current
        await Promise.all(round.flatMap((mv) => [
          mv.winner.to ? fly(c, s, o, mv.winner.from, mv.winner.to, 'win') : null,
          mv.loser?.to ? fly(c, s, o, mv.loser.from, mv.loser.to, 'lose') : null,
        ]))
      }
      if (token.current !== my) return
      for (const mv of round) {
        if (mv.winner.to) hidden.delete(mv.winner.to)
        if (mv.loser?.to) hidden.delete(mv.loser.to)
      }
      push()
      await wait(350)
    }
    if (token.current === my) setInfo({ count: list.length, reason, running: false })
  }, [refs])

  // on open: results since the last visit; later polls: whatever is new
  useEffect(() => {
    const ids = new Set(moves.map((m) => m.matchId))
    if (!known.current) {
      known.current = ids
      if (since.current === undefined) {
        since.current = readSeen(stageId)
        writeSeen(stageId, Date.now())
      }
      const s = since.current
      const list = pickReplay(moves, s, Date.now())
      void run(list, s == null ? 'from the start' : 'since your last visit')
      return
    }
    const fresh = moves.filter((m) => !known.current!.has(m.matchId))
    known.current = ids
    if (fresh.length) { writeSeen(stageId, Date.now()); void run(fresh, 'just now') }
  }, [moves, stageId, run])

  // unmount: stop the replay. (React StrictMode unmounts + remounts once in dev,
  // so also forget what we've seen — the remount starts the same replay again.)
  useEffect(() => () => { token.current++; known.current = null }, [])

  const skip = useCallback(() => { token.current++; refs.overlay.current?.replaceChildren(); setState(EMPTY); setInfo((i) => i && { ...i, running: false }) }, [refs])
  // Replay = the whole stage from round 1
  const replay = useCallback(() => { void run(pickReplay(moves, null, Date.now()), 'from the start') }, [moves, run])
  return { state, info, skip, replay, canReplay: moves.length > 0 }
}

// ---- connectors --------------------------------------------------------------

interface Line { d: string; key: string; on: boolean }
/** SVG connector paths from each match to the slots its winner fills,
 *  measured from the DOM so they follow whatever the flex layout did. */
function useConnectors(contentRef: RefObject<HTMLDivElement | null>, links: { from: number; to: string }[], hidden: Set<string>) {
  const [lines, setLines] = useState<Line[]>([])
  const measure = useCallback(() => {
    const content = contentRef.current
    if (!content) return
    const c = content.getBoundingClientRect()
    const out: Line[] = []
    for (const l of links) {
      const a = content.querySelector(`[data-match="${l.from}"]`)?.getBoundingClientRect()
      const b = content.querySelector(`[data-slot="${l.to}"]`)?.getBoundingClientRect()
      if (!a || !b) continue
      const x1 = a.right - c.left, y1 = a.top + a.height / 2 - c.top
      const x2 = b.left - c.left, y2 = b.top + b.height / 2 - c.top
      if (x2 <= x1) continue
      const xm = x1 + Math.min(24, (x2 - x1) / 2)
      const r = Math.min(6, Math.abs(y2 - y1) / 2, (x2 - xm) / 2)
      const dir = y2 > y1 ? 1 : -1
      out.push({
        d: Math.abs(y2 - y1) < 1 ? `M${x1},${y1} H${x2}`
          : `M${x1},${y1} H${xm - r} Q${xm},${y1} ${xm},${y1 + dir * r} V${y2 - dir * r} Q${xm},${y2} ${xm + r},${y2} H${x2}`,
        key: l.to, on: false,
      })
    }
    setLines(out)
  }, [contentRef, links])
  useLayoutEffect(() => {
    measure()
    const el = contentRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [measure, contentRef])
  return lines.map((l) => ({ ...l, on: !hidden.has(l.key) }))
}

// ---- pieces ------------------------------------------------------------------

function Chip({ team, size = 20, invisible, className = '' }: { team: BTeam; size?: number; invisible?: boolean; className?: string }) {
  return (
    <span data-chip className={`flex min-w-0 flex-1 items-center gap-2 ${invisible ? 'invisible' : ''} ${className}`}>
      <TeamLogo name={team.name} logo={team.logo} size={size} />
      <span className="truncate">{team.name}</span>
    </span>
  )
}

/** What your simulation adds to one match: who it would put in the slots. */
interface MatchSim {
  /** team per slot, drawn or simulated */
  teams: (BTeam | null)[]
  winnerId: number | null
  /** odds for this pairing, keyed by team id */
  probs: Record<string, number> | undefined
  pick: ((team: number) => void) | null
}

function SlotRow({ slot, lm, probs, revealed, hidden, sim, simTeam }: {
  slot: Slot; lm: LaidMatch; probs: Record<string, number> | undefined; revealed: boolean; hidden: boolean
  sim?: MatchSim; simTeam?: BTeam | null
}) {
  const m = lm.m
  const t = slot.team ?? simTeam ?? null
  const live = m.status === 'running'
  const picked = !revealed && t != null && sim?.winnerId === t.id
  const won = revealed && t != null && m.winnerId === t.id
  const lost = revealed && t != null && m.winnerId != null && m.winnerId !== t.id
  const passed = !revealed && t != null && sim?.winnerId != null && sim.winnerId !== t.id
  const score = t && (revealed || live) ? m.scores[String(t.id)] : undefined
  const p = t && probs ? probs[String(t.id)] : undefined
  const projected = !slot.team && t != null
  const cls = `slot flex h-8 w-full items-center gap-2 px-2.5 text-left text-[13px] transition-opacity duration-500 ${
    lost ? 'opacity-40' : passed ? 'opacity-50' : ''} ${picked ? 'bg-violet-500/15' : ''}`
  const body = (
    <>
      {t ? <Chip team={t} invisible={hidden} className={won ? 'font-semibold text-white' : picked ? 'font-semibold text-violet-200' : projected ? 'text-violet-200/80' : 'text-neutral-300'} />
        : <span data-chip className="flex-1 text-neutral-600">TBD</span>}
      {t && !hidden && (
        score != null ? <span className={`font-display tabular-nums ${won ? 'font-bold text-emerald-400' : 'text-neutral-400'}`}>{score}</span>
        : !revealed && m.status !== 'finished' && p != null ? <span className="text-[11px] tabular-nums text-neutral-500">{pct(p)}</span>
        : null
      )}
    </>
  )
  return t && sim?.pick ? (
    <button type="button" data-slot={slot.key} onClick={() => sim.pick!(t.id)} aria-pressed={picked}
      aria-label={picked ? `${t.name} picked to win. Click to undo` : `Pick ${t.name} to win`}
      className={`${cls} cursor-pointer hover:bg-white/[0.07]`}>{body}</button>
  ) : (
    <div data-slot={slot.key} className={cls}>{body}</div>
  )
}

function MatchBox({ lm, probs, st, sim }: { lm: LaidMatch; probs: Record<string, number> | undefined; st: ReplayState; sim?: MatchSim }) {
  const m = lm.m
  const revealed = m.status === 'finished' && m.winnerId != null && !st.pending.has(m.id)
  const live = m.status === 'running'
  const pick = probs && m.teams.length === 2 ? m.teams.reduce((a, b) => ((probs[String(a.id)] ?? 0) >= (probs[String(b.id)] ?? 0) ? a : b)) : null
  const called = revealed && pick ? pick.id === m.winnerId : null
  // while you can simulate a match its teams are buttons, so only the header links to it
  const open = sim && m.status !== 'finished' ? sim : undefined
  const box = `block w-48 shrink-0 overflow-hidden rounded-xl bg-white/[0.04] ring-1 transition-colors ${live ? 'ring-rose-500/50' : 'ring-white/10'}`
  const header = 'flex h-6 items-center justify-between gap-2 border-b border-white/5 px-2.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-500'
  const headerBody = (
    <>
      {live ? <LiveBadge /> : revealed ? <span>Final{m.forfeit ? ' · FF' : ''}</span>
        : m.status === 'finished' ? <span className="normal-case tracking-normal" title={m.scheduledAt ? fullDate(m.scheduledAt) : undefined}>{m.scheduledAt ? relativeDay(m.scheduledAt) : shortDate(m.scheduledAt)}</span>
        : <span className="truncate normal-case tracking-normal" title={m.scheduledAt ? fullDate(m.scheduledAt) : undefined}>{m.scheduledAt ? dayAndClock(m.scheduledAt) : 'TBA'}</span>}
      {called != null && (
        <span className={called ? 'text-emerald-400' : 'text-rose-400'} title={called ? 'The model picked the winner' : 'The model picked the other team'}>
          {called ? '✓ called' : '✗ upset'}
        </span>
      )}
      {!revealed && m.bo && m.status !== 'finished' && <span className="shrink-0">BO{m.bo}</span>}
    </>
  )
  const rows = lm.slots.map((s, i) => (
    <SlotRow key={s.key} slot={s} lm={lm} probs={open?.probs ?? probs} revealed={revealed} hidden={st.hidden.has(s.key)}
      sim={open} simTeam={open?.teams[i]} />
  ))
  return (
    <div className="flex items-center gap-6">
      {open ? (
        <div data-match={m.id} className={box}>
          <Link to={`/match/${m.id}`} title="Match details" className={`${header} hover:text-white`}>{headerBody}</Link>
          {rows}
        </div>
      ) : (
        <Link to={`/match/${m.id}`} data-match={m.id} className={`${box} hover:bg-white/[0.07]`}>
          <div className={header}>{headerBody}</div>
          {rows}
        </Link>
      )}
      {lm.out && <OutSlot slot={lm.out} hidden={st.hidden.has(lm.out.key) || (lm.out.team != null && !revealed)}
        simTeam={sim?.teams.find((t) => t != null && t.id === sim.winnerId) ?? null} />}
    </div>
  )
}

function OutSlot({ slot, hidden, simTeam }: { slot: Slot & { label: string }; hidden: boolean; simTeam?: BTeam | null }) {
  const champ = slot.label === 'Champion'
  return (
    <div className={`w-36 shrink-0 rounded-xl px-2.5 py-1.5 ring-1 ${champ ? 'bg-[#ffc93c]/[0.07] ring-[#ffc93c]/40' : 'bg-white/[0.03] ring-white/10'}`}>
      <div className={`text-[10px] font-bold uppercase tracking-wider ${champ ? 'text-[#ffc93c]' : 'text-neutral-500'}`}>{champ ? '🏆 ' : ''}{slot.label}</div>
      <div data-slot={slot.key} className="slot mt-1 flex h-7 items-center text-[13px] font-semibold text-white">
        {slot.team ? <Chip team={slot.team} invisible={hidden} />
          : simTeam ? <Chip team={simTeam} className="text-violet-200" />
          : <span data-chip className="text-neutral-600">TBD</span>}
      </div>
    </div>
  )
}

function Row({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div>
      {label && <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-neutral-500">{label}</div>}
      <div className="flex items-stretch gap-10">{children}</div>
    </div>
  )
}

function Col({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex shrink-0 flex-col">
      <div className="mb-2 h-4 truncate text-[10px] font-semibold uppercase tracking-wider text-neutral-600">{label}</div>
      <div className="flex flex-1 flex-col justify-around gap-4">{children}</div>
    </div>
  )
}

// ---- stage views -------------------------------------------------------------

function ReplayBar({ info, skip, replay, canReplay }: ReturnType<typeof useReplay>) {
  if (!canReplay) return null
  const what = info && (info.reason === 'from the start'
    ? 'the stage from round 1'
    : `${info.count} result${info.count === 1 ? '' : 's'} ${info.reason}`)
  const text = !info ? '' : info.running ? `Replaying ${what}…`
    : !info.count ? 'No new results since your last visit'
    : info.reason === 'from the start' ? `${info.count} result${info.count === 1 ? '' : 's'} so far`
    : `Showing ${what}`
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 text-xs text-neutral-400">
      {info?.running && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />}
      <span>{text}</span>
      <button
        onClick={info?.running ? skip : replay}
        className="rounded-md bg-white/5 px-2.5 py-1 font-medium text-neutral-300 transition-colors hover:bg-white/10 hover:text-white"
      >
        {info?.running ? 'Skip' : '↺ Replay'}
      </button>
    </div>
  )
}

function useStageRefs() {
  const content = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const overlay = useRef<HTMLDivElement>(null)
  return useMemo(() => ({ content, scroller, overlay }), [])
}

function Canvas({ refs, lines, children }: { refs: ReturnType<typeof useStageRefs>; lines: Line[]; children: ReactNode }) {
  return (
    <div ref={refs.scroller} className="-mx-4 overflow-x-auto px-4 pb-3 sm:mx-0 sm:px-0">
      <div ref={refs.content} className="relative inline-flex min-w-full flex-col gap-10 py-1">
        <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden>
          {lines.map((l, i) => (
            <path key={i} d={l.d} fill="none" strokeWidth={1.5}
              className={`transition-[stroke] duration-500 ${l.on ? 'stroke-emerald-400/35' : 'stroke-white/10'}`} />
          ))}
        </svg>
        {children}
        <div ref={refs.overlay} className="pointer-events-none absolute inset-0 z-10" />
      </div>
    </div>
  )
}

/** Each simulable match of the bracket, from the shared playoff simulation. */
function matchSims(layout: BracketLayout, play: PlayoffSim, probs: EventBracket['probs'], odds: PairOdds | undefined) {
  const teams = new Map(play.rounds[0].flatMap((m) => m.teams).map((t) => [t.id, t]))
  const at = new Map(play.rounds.flatMap((round, r) => round.map((m, i) => [m.id, { r, i }] as const)))
  const winnerOf = (id: number) => { const x = at.get(id); return x ? play.sim[x.r][x.i] : null }
  const out = new Map<number, MatchSim>()
  for (const lm of [...layout.upper, ...layout.lower].flatMap((c) => c.matches)) {
    const x = at.get(lm.m.id)
    if (!x) continue // e.g. the 3rd-place match: not part of a Pick'em
    const sides = lm.slots.map((s) => {
      if (s.team) return s.team
      const id = s.from?.type === 'winner' ? winnerOf(s.from.matchId) : null
      return id != null ? teams.get(id) ?? null : null
    })
    const [a, b] = sides
    const o = a && b ? odds?.[String(a.id)]?.[String(b.id)] : undefined
    const n = lm.m.bo ?? 3
    const p = o ? (n >= 5 ? o[2] ?? o[1] : n >= 3 ? o[1] : o[0]) : undefined
    out.set(lm.m.id, {
      teams: sides,
      winnerId: play.sim[x.r][x.i],
      // a real pairing keeps its own odds; a simulated one is priced from the snapshot
      probs: probs[lm.m.id] ?? (a && b && p != null ? { [a.id]: p, [b.id]: 1 - p } : undefined),
      pick: a && b ? (team) => play.pick(x.r, x.i, team) : null,
    })
  }
  return out
}

function BracketView({ stage, isLast, probs, play, odds }: {
  stage: BracketStage; isLast: boolean; probs: EventBracket['probs']; play?: PlayoffSim | null; odds?: PairOdds
}) {
  const layout: BracketLayout = useMemo(() => layoutBracket(stage.matches, isLast), [stage.matches, isLast])
  const moves = useMemo(() => bracketMoves(layout), [layout])
  const refs = useStageRefs()
  const replay = useReplay(stage.tournamentId, moves, refs)
  const links = useMemo(() => {
    const all = [...layout.upper, ...layout.lower].flatMap((c) => c.matches)
    const ids = new Set(all.map((x) => x.m.id))
    return all.flatMap((lm) => [
      ...lm.slots.filter((s) => s.from?.type === 'winner' && ids.has(s.from.matchId)).map((s) => ({ from: s.from!.matchId, to: s.key })),
      ...(lm.out ? [{ from: lm.m.id, to: lm.out.key }] : []),
    ])
  }, [layout])
  const lines = useConnectors(refs.content, links, replay.state.hidden)
  const sims = play ? matchSims(layout, play, probs, odds) : null
  const hasLower = layout.lower.length > 0
  const lowerLabel = layout.lower.some((c) => c.matches.some((x) => /lower/i.test(x.m.name))) ? 'Lower bracket' : undefined
  return (
    <>
      <ReplayBar {...replay} />
      <Canvas refs={refs} lines={lines}>
        <Row label={hasLower && lowerLabel ? 'Upper bracket' : undefined}>
          {layout.upper.map((c, i) => (
            <Col key={i} label={c.label}>
              {c.matches.map((lm) => <MatchBox key={lm.m.id} lm={lm} probs={probs[lm.m.id]} st={replay.state} sim={sims?.get(lm.m.id)} />)}
            </Col>
          ))}
        </Row>
        {hasLower && (
          <Row label={lowerLabel}>
            {layout.lower.map((c, i) => (
              <Col key={i} label={c.label}>
                {c.matches.map((lm) => <MatchBox key={lm.m.id} lm={lm} probs={probs[lm.m.id]} st={replay.state} sim={sims?.get(lm.m.id)} />)}
              </Col>
            ))}
          </Row>
        )}
      </Canvas>
    </>
  )
}

/** A bracket stage with its Pick'em panel, both reading one simulation. */
function PlayoffStage({ stage, isLast, data }: { stage: BracketStage; isLast: boolean; data: EventBracket }) {
  const play = usePlayoffSim(stage)
  const pickOdds = data.stageOdds?.[stage.tournamentId]
  return (
    <>
      {play && <PlayoffPicks stage={stage} play={play} pickOdds={pickOdds} serieId={data.serieId} />}
      {stage.matches.length === 0
        ? <p className="py-10 text-sm text-neutral-500">{stage.name}: matches haven't been drawn yet.</p>
        : <BracketView stage={stage} isLast={isLast} probs={data.probs} play={play} odds={pickOdds?.odds} />}
    </>
  )
}

// ---- page --------------------------------------------------------------------

export default function BracketPage() {
  const { serieId = '' } = useParams()
  const [sp, setSp] = useSearchParams()
  const [data, setData] = useState<EventBracket | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(() => {
    getBracket(serieId).then((d) => { setData(d); setErr(null) }).catch((e) => setErr(String(e.message || e)))
  }, [serieId])
  useEffect(() => { setData(null); load() }, [load])
  const live = !!data?.stages.some((s) => s.matches.some((m) => m.status === 'running'))
  usePoll(live, load, 60_000)

  if (err) return err === '404'
    ? <p className="py-16 text-sm text-neutral-500">No bracket for this event yet — it appears once the organiser publishes the stages. <Link to="/" className="text-emerald-400">Back to matches</Link></p>
    : <ErrorNote msg={err} />
  if (!data) return <Spinner label="Loading bracket…" />

  const want = sp.get('stage')
  const idx = Math.max(0, want ? data.stages.findIndex((s) => s.tournamentId === want) : defaultStage(data.stages))
  const stage = data.stages[idx] ?? data.stages[0]
  const begin = data.stages.map((s) => s.beginAt).filter(Boolean).sort()[0] ?? null
  const end = data.stages.map((s) => s.endAt).filter(Boolean).sort().at(-1) ?? null

  return (
    <div className="min-w-0">
      <ThemedCard
        league={data.league}
        event={eventName(data.league, data.serie)}
        right={live ? <LiveBadge /> : `${shortDate(begin)} – ${shortDate(end)}`}
        bodyClassName="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
      >
        <h1 className="font-display text-xl font-bold text-white">Bracket</h1>
        {data.stages.length > 1 && (
          <Segmented
            options={data.stages.map((s) => ({ value: s.tournamentId, label: s.name }))}
            value={stage.tournamentId}
            onChange={(v) => setSp((p) => { p.set('stage', v); return p }, { replace: true })}
          />
        )}
      </ThemedCard>
      <div className="mt-5">
        {stage.hasBracket
          ? <PlayoffStage key={stage.tournamentId} stage={stage} isLast={idx === data.stages.length - 1} data={data} />
          : stage.matches.length === 0
            ? <p className="py-10 text-sm text-neutral-500">{stage.name}: matches haven't been drawn yet.</p>
            : <SwissBracket key={stage.tournamentId} stage={stage} probs={data.probs} pickOdds={data.stageOdds?.[stage.tournamentId]} serieId={data.serieId} />}
      </div>
      {stage.hasBracket && (
        <p className="mt-6 text-[11px] text-neutral-600">
          Percentages are the model's pre-match odds (live odds while a match is on). ✓ called / ✗ upset = whether the model's pick won. In a playoff bracket, click a team to send it through (violet = your simulation).
        </p>
      )}
    </div>
  )
}
