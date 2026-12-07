// Daily results reports (pure). One report per Melbourne calendar day: how the
// model's picks did, a rule-based "why" for each upset (from pre-match data
// only), what the day's results did to the model's and creators' Pick'ems, and
// a summary of any stage that finished (stageSummary.ts).
// DB side + storage: reports.ts. Grading matches the History tab (reportStats.grade).
import {
  grade, summarize, isTier1Tier, COIN_FLIP, PROVISIONAL_GAMES, HOT_TREND, IDLE_DAYS, type ResultRow, type Graded,
} from './reportStats.js'
import { matchProbFromMap, temperSeries } from './elo.js'
import { CURRENT_MODEL } from './model.js'
import type { StageMatch } from './logic.js'
import { teamIdByName, type OutsidePick, type PlayoffOutsidePick } from './creatorPicks.js'
import { playoffRounds, picksFromNames, playoffLists, gradeRound } from './playoffBracket.js'
import { modelPickem, chanceKey, MODEL_NAME, type ModelPickem } from './modelPickem.js'
import { stageSummary, stageEndedAt, type StageSummary } from './stageSummary.js'
import type { PairOdds } from './stageOdds.js'

const TZ = 'Australia/Melbourne'
const DAY_MS = 86_400_000

// ── Days ─────────────────────────────────────────────────────────────────────

/** ms the Melbourne wall clock is ahead of UTC at instant `t`. */
function zoneOffsetMs(t: number): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(t)).map((x) => [x.type, x.value]),
  )
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(t / 1000) * 1000
}

/** Melbourne midnight that starts `day` ("2026-11-24"). DST changes happen at
 *  2–3 am, never at midnight, so two passes are exact. */
export function dayStart(day: string): Date {
  const utc = Date.parse(`${day}T00:00:00Z`)
  const guess = utc - zoneOffsetMs(utc)
  return new Date(utc - zoneOffsetMs(guess))
}
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
export const dayEnd = (day: string) => dayStart(addDays(day, 1))

/** Results can show up in PandaScore a little after a match ends. */
export const SETTLE_GRACE_MS = 30 * 60_000

/** A day's report is final (stored, never rebuilt) once the day is over, a
 *  settle ran comfortably after midnight, and — if any match still has no pick
 *  — a full backfill ran after midnight too (it adds the replay picks). */
export function isDayFinal(
  day: string, now: Date, lastSettle: Date | null, lastBackfill: Date | null, unpriced: number,
): boolean {
  const end = dayEnd(day).getTime()
  if (now.getTime() < end) return false
  if (!lastSettle || lastSettle.getTime() < end + SETTLE_GRACE_MS) return false
  if (unpriced > 0 && (!lastBackfill || lastBackfill.getTime() < end)) return false
  return true
}

/** Days to (re)build: everything after the newest final day up to today,
 *  skipping days already final; `firstRunDays` back when nothing is stored. */
export function daysToBuild(today: string, stored: { day: string; final: boolean }[], firstRunDays = 14): string[] {
  const finals = new Set(stored.filter((s) => s.final).map((s) => s.day))
  const open = stored.filter((s) => !s.final).map((s) => s.day)
  const lastFinal = [...finals].sort().at(-1)
  const starts = [...open, ...(lastFinal ? [addDays(lastFinal, 1)] : [])]
  let from = starts.length ? starts.sort()[0] : addDays(today, -(firstRunDays - 1))
  if (from > today) from = today
  const out: string[] = []
  for (let d = from; d <= today; d = addDays(d, 1)) if (!finals.has(d)) out.push(d)
  return out
}

// ── Pre-match facts from match_log ───────────────────────────────────────────

/** match_log row (ids may arrive as strings from pg). */
export interface LogRow {
  match_id: string | number
  played_at: Date | string
  team_a_id: string | number
  team_b_id: string | number
  winner_id: string | number | null
  elo_a_after: number | null
  elo_b_after: number | null
  forfeit: boolean | null
}

export interface TeamFacts {
  /** non-forfeit matches on record before this one */
  games: number
  eloBefore: number | null
  eloAfter: number | null
  /** last (up to) 5 results before this match, newest first, e.g. "WWLWW" */
  form: string
  /** rating change over the 10 matches before this one (null if < 5 on record) */
  trend10: number | null
  /** days since the previous match */
  idleDays: number | null
}

export interface MatchFacts {
  a: TeamFacts
  b: TeamFacts
  /** meetings before this match (forfeits included, as the model counts them) */
  h2h: { aWins: number; bWins: number }
  regionA: string | null
  regionB: string | null
}

const same = (x: unknown, y: unknown) => x != null && y != null && String(x) === String(y)
const time = (x: Date | string) => new Date(x).getTime()
const eloFor = (r: LogRow, team: string | number) => (same(r.team_a_id, team) ? r.elo_a_after : r.elo_b_after)

/** Rows involving `teamId` played before `before` (excluding `matchId`), newest first. */
function priorRows(log: LogRow[], teamId: string | number, matchId: string | number, before: number): LogRow[] {
  return log
    .filter((r) => (same(r.team_a_id, teamId) || same(r.team_b_id, teamId)) && !same(r.match_id, matchId) && time(r.played_at) < before)
    .sort((x, y) => time(y.played_at) - time(x.played_at))
}

export function teamFacts(log: LogRow[], teamId: string | number, matchId: string | number, before: number): TeamFacts {
  const prior = priorRows(log, teamId, matchId, before)
  const played = prior.filter((r) => !r.forfeit)
  const rated = played.map((r) => eloFor(r, teamId)).filter((e): e is number => e != null)
  const own = log.find((r) => same(r.match_id, matchId))
  const eloBefore = rated[0] ?? null
  const back = rated.length >= 5 ? rated[Math.min(10, rated.length - 1)] : null
  return {
    games: played.length,
    eloBefore,
    eloAfter: own ? eloFor(own, teamId) : null,
    form: played.slice(0, 5).map((r) => (same(r.winner_id, teamId) ? 'W' : 'L')).join(''),
    trend10: eloBefore != null && back != null ? eloBefore - back : null,
    idleDays: prior[0] ? Math.floor((before - time(prior[0].played_at)) / DAY_MS) : null,
  }
}

export function headToHead(log: LogRow[], aId: string | number, bId: string | number, matchId: string | number, before: number) {
  const meetings = priorRows(log, aId, matchId, before).filter((r) => same(r.team_a_id, bId) || same(r.team_b_id, bId))
  const aWins = meetings.filter((r) => same(r.winner_id, aId)).length
  const bWins = meetings.filter((r) => same(r.winner_id, bId)).length
  return { aWins, bWins }
}

// ── Why: rule-based notes ────────────────────────────────────────────────────

const pct = (p: number) => `${Math.round(p * 100)}%`

interface Sides { fav: string; dog: string; favF: TeamFacts | null; dogF: TeamFacts | null; favRegion: string | null; dogRegion: string | null; favH2H: number; dogH2H: number }
function sides(g: Graded, f: MatchFacts | null): Sides {
  const aFav = g.probA >= 0.5
  const r = g.row
  return {
    fav: aFav ? r.team_a_name : r.team_b_name,
    dog: aFav ? r.team_b_name : r.team_a_name,
    favF: f ? (aFav ? f.a : f.b) : null,
    dogF: f ? (aFav ? f.b : f.a) : null,
    favRegion: f ? (aFav ? f.regionA : f.regionB) : null,
    dogRegion: f ? (aFav ? f.regionB : f.regionA) : null,
    favH2H: f ? (aFav ? f.h2h.aWins : f.h2h.bWins) : 0,
    dogH2H: f ? (aFav ? f.h2h.bWins : f.h2h.aWins) : 0,
  }
}
/** "FaZe's", "100 Thieves'" */
export const poss = (name: string) => (/s$/i.test(name) ? `${name}'` : `${name}'s`)
const wins = (form: string) => [...form].filter((c) => c === 'W').length
const signed = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(Math.round(x))}`

/** "2–0" from the winner's side. */
function winnerScore(g: Graded): string | null {
  const r = g.row
  if (r.score_a == null || r.score_b == null) return null
  const hi = Math.max(r.score_a, r.score_b), lo = Math.min(r.score_a, r.score_b)
  return `${hi}–${lo}`
}

/** Why the favourite lost — every note comes from data the model had (or
 *  ignored) before the match, plus how the result moved the ratings. */
export function upsetReasons(g: Graded, f: MatchFacts | null): string[] {
  const r = g.row
  if (r.forfeit) return ['Forfeit: no maps were played, so this says little about either team.']
  const s = sides(g, f)
  const why: string[] = []
  if (g.confidence < COIN_FLIP) why.push(`Close to a coin flip: the model only had ${s.fav} at ${pct(g.confidence)}.`)
  else if ((r.bo ?? 1) === 1) why.push(`Best-of-one: a single map. ${poss(s.fav)} ${pct(g.confidence)} would have been about ${pct(temperSeries(matchProbFromMap(g.confidence, 3), 3, CURRENT_MODEL.config))} over a best-of-three.`)
  if (s.dogF && s.dogF.games < PROVISIONAL_GAMES)
    why.push(`${poss(s.dog)} rating was still provisional (${s.dogF.games} matches on record), so the model may have under-rated them.`)
  if (s.favF && s.favF.games < PROVISIONAL_GAMES)
    why.push(`${poss(s.fav)} rating was still provisional (${s.favF.games} matches on record), so the model may have over-rated them.`)
  if (s.dogF && s.dogF.form.length >= 4 && wins(s.dogF.form) >= 4)
    why.push(`${s.dog} came in on form: won ${wins(s.dogF.form)} of their last ${s.dogF.form.length}.`)
  if (s.dogF?.trend10 != null && s.dogF.trend10 >= HOT_TREND)
    why.push(`${poss(s.dog)} rating had climbed ${signed(s.dogF.trend10)} over their last 10 matches: a rising team the ratings may still be catching up with.`)
  if (s.favF && s.favF.form.length >= 4 && s.favF.form.length - wins(s.favF.form) >= 3)
    why.push(`${s.fav} came in cold: lost ${s.favF.form.length - wins(s.favF.form)} of their last ${s.favF.form.length}.`)
  if (s.favF?.trend10 != null && s.favF.trend10 <= -HOT_TREND)
    why.push(`${poss(s.fav)} rating had dropped ${Math.abs(Math.round(s.favF.trend10))} over their last 10 matches.`)
  if (s.favF?.idleDays != null && s.favF.idleDays >= IDLE_DAYS)
    why.push(`${s.fav} hadn't played for ${s.favF.idleDays} days.`)
  if (s.dogH2H > s.favH2H) why.push(`${s.dog} led the head-to-head ${s.dogH2H}–${s.favH2H}.`)
  if (s.favRegion && s.dogRegion && s.favRegion !== s.dogRegion)
    why.push(`Cross-region match (${s.favRegion} vs ${s.dogRegion}): region strength is a learned average, one of the model's shakier inputs.`)
  if (!why.length) why.push(`Nothing in the pre-match data pointed this way: ${s.dog} beat a higher-rated side.`)

  const score = winnerScore(g)
  if (score && (r.bo ?? 1) >= 3) {
    const lo = Math.min(r.score_a ?? 0, r.score_b ?? 0)
    why.push(lo === 0 ? `${s.dog} won ${score}: a clear result, not a close loss.` : `It went the distance (${score}).`)
  }
  if (s.favF?.eloBefore != null && s.favF.eloAfter != null && s.dogF?.eloBefore != null && s.dogF.eloAfter != null)
    why.push(`Ratings after: ${s.dog} ${signed(s.dogF.eloAfter - s.dogF.eloBefore)}, ${s.fav} ${signed(s.favF.eloAfter - s.favF.eloBefore)}.`)
  return why
}

/** One line for a correct pick. */
export function callNote(g: Graded): string {
  const r = g.row
  if (r.forfeit) return `Won by forfeit (model had them at ${pct(g.confidence)}).`
  const base = g.confidence < COIN_FLIP ? `Coin flip that landed the right way (${pct(g.confidence)}).` : `Called it at ${pct(g.confidence)}.`
  const score = winnerScore(g)
  if (!score || (r.bo ?? 1) < 3) return base
  const lo = Math.min(r.score_a ?? 0, r.score_b ?? 0)
  if (lo > 0 && g.confidence >= 0.7) return `${base} Closer than the odds suggested: ${score}.`
  if (lo === 0 && g.confidence >= 0.65) return `${base} Comfortable ${score}.`
  return base
}

// ── Swiss / bracket context ──────────────────────────────────────────────────

export interface Rec { w: number; l: number }
export const roundOf = (name: string): number | null => {
  const m = /^\s*round\s+(\d+)/i.exec(name)
  return m ? Number(m[1]) : null
}
const finished = (m: StageMatch) => m.status === 'finished' && m.winnerId != null && m.teams.length === 2
const doneAt = (m: StageMatch) => Date.parse(m.endAt || m.scheduledAt || '') || 0

/** Win–loss per team from the given matches. */
export function swissRecords(matches: StageMatch[]): Map<number, Rec> {
  const rec = new Map<number, Rec>()
  for (const m of matches) {
    if (!finished(m)) continue
    for (const t of m.teams) {
      const r = rec.get(t.id) ?? { w: 0, l: 0 }
      if (t.id === m.winnerId) r.w++
      else r.l++
      rec.set(t.id, r)
    }
  }
  return rec
}

/** "Round 4 · 2–1 vs 1–2 · elimination match" for a Swiss match; the stage +
 *  match name for a bracket match. Records are from earlier rounds only. */
export function matchContext(stageName: string, hasBracket: boolean, matches: StageMatch[], match: StageMatch, teamAId: string | number): string {
  if (hasBracket) return `${stageName} · ${match.name.replace(/:.*$/, '')}`
  const round = roundOf(match.name)
  const earlier = matches.filter((m) => m.id !== match.id && (round != null
    ? (roundOf(m.name) ?? 99) < round
    : doneAt(m) < doneAt(match)))
  const rec = swissRecords(earlier)
  const [ta, tb] = same(match.teams[0]?.id, teamAId) ? match.teams : [match.teams[1], match.teams[0]]
  const ra = (ta && rec.get(ta.id)) || { w: 0, l: 0 }, rb = (tb && rec.get(tb.id)) || { w: 0, l: 0 }
  const parts = [stageName]
  if (round != null) parts.push(`Round ${round}`)
  parts.push(`${ra.w}–${ra.l} vs ${rb.w}–${rb.l}`)
  const loseOut = ra.l === 2 || rb.l === 2, winIn = ra.w === 2 || rb.w === 2
  if (ra.w === 2 && ra.l === 2 && rb.w === 2 && rb.l === 2) parts.push('decider: winner advances, loser is out')
  else if (loseOut && winIn) parts.push('advancement / elimination match')
  else if (loseOut) parts.push('elimination match')
  else if (winIn) parts.push('advancement match')
  return parts.join(' · ')
}

// ── Pick'em ──────────────────────────────────────────────────────────────────

export type Zone = '30' | 'adv' | '03'
const ZONES: Zone[] = ['30', 'adv', '03']
export const ZONE_LABEL: Record<Zone, string> = { '30': '3–0', adv: 'advance', '03': '0–3' }
export type PlayoffZone = 'qf' | 'sf' | 'champ'
/** Correct picks needed to pass a Major Pick'em stage. */
export const PICKEM_PASS = 5
export type PickGrade = 'correct' | 'wrong' | 'pending'

/** Same rules as the bracket page (src/predict/pickemRules.ts): decided as early as possible. */
export function pickGrade(zone: Zone, r: Rec | undefined): PickGrade {
  const { w, l } = r ?? { w: 0, l: 0 }
  if (zone === '30') return l > 0 ? 'wrong' : w >= 3 ? 'correct' : 'pending'
  if (zone === '03') return w > 0 ? 'wrong' : l >= 3 ? 'correct' : 'pending'
  if (l >= 3) return 'wrong'
  if (w >= 3) return l === 0 ? 'wrong' : 'correct'
  return 'pending'
}

export interface StageInput {
  serieId: string
  tournamentId: string
  league: string | null
  serie: string | null
  name: string
  hasBracket: boolean
  matches: StageMatch[]
  /** locked pre-stage odds, behind the model's Pick'em */
  odds?: { odds: PairOdds; model: string }
}

export interface PickemChange {
  team: string
  logo: string | null
  /** record after the day, e.g. "0–3" */
  record: string
  /** "eliminated 0–3", "advanced 3–1", "3–0", or null if still alive */
  fate: string | null
  /** today's results for this team, e.g. ["lost to Imperial", "beat 9z"] */
  results: string[]
  busted: { who: string; zone: Zone | PlayoffZone }[]
  hit: { who: string; zone: Zone | PlayoffZone }[]
}
export interface CreatorStanding {
  who: string
  correct: number
  wrong: number
  pending: number
  todayCorrect: number
  todayWrong: number
  status: 'passed' | 'out' | 'alive'
  /** status changed on this day */
  statusNew: boolean
  /** pick names that didn't match a team in the stage */
  unknown: string[]
  /** the model's own entry, listed with the creators */
  isModel?: boolean
  /** playoffs only: their pick for the title, as it stands after the day */
  champion?: { team: string; logo: string | null; grade: PickGrade } | null
}
export interface ModelPick {
  zone: Zone | PlayoffZone
  team: string
  logo: string | null
  grade: PickGrade
  /** the model's pre-stage chance of it coming true */
  chance: number
}
export interface PickemSection {
  /** the model's Pick'em as it stands after the day */
  model?: { version: string; expected: number; picks: ModelPick[] } | null
  /** a bracket stage: no pass mark, champion picks instead */
  playoffs?: boolean
  serieId: string
  tournamentId: string
  league: string | null
  serie: string | null
  stage: string
  /** one-line summary, e.g. "Heroic lost: busts the 3–0 pick of Mauisnake, Banks, kingT" */
  lines: string[]
  changes: PickemChange[]
  standings: CreatorStanding[]
}

function fateOf(r: Rec): string | null {
  if (r.w >= 3) return r.l === 0 ? 'went 3–0' : `advanced ${r.w}–${r.l}`
  if (r.l >= 3) return r.w === 0 ? 'went 0–3' : `eliminated ${r.w}–${r.l}`
  return null
}
const statusOf = (c: { correct: number; pending: number }): CreatorStanding['status'] =>
  c.correct >= PICKEM_PASS ? 'passed' : c.correct + c.pending < PICKEM_PASS ? 'out' : 'alive'

function listNames(xs: string[]): string {
  if (xs.length <= 1) return xs.join('')
  return `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`
}

/** What the day's results (matches ending in [start, end)) did to the model's
 *  and creators' picks for one Swiss stage. Null when no match of the stage
 *  ended that day or there are no picks for it at all. */
export function pickemSection(
  stage: StageInput, picks: OutsidePick[], start: number, end: number, model: ModelPickem | null = modelPickem(stage),
): PickemSection | null {
  if (stage.hasBracket) return null
  const mine = picks.filter((p) => p.serie === stage.serieId && p.stage.toLowerCase() === stage.name.toLowerCase())
  if (model?.swiss) mine.push(model.swiss)
  if (!mine.length) return null
  const today = stage.matches.filter((m) => finished(m) && doneAt(m) >= start && doneAt(m) < end)
  if (!today.length) return null
  const before = swissRecords(stage.matches.filter((m) => finished(m) && doneAt(m) < start))
  const after = swissRecords(stage.matches.filter((m) => finished(m) && doneAt(m) < end))

  const teams = new Map<number, { name: string; logo: string | null }>()
  for (const m of stage.matches) for (const t of m.teams) teams.set(t.id, { name: t.name, logo: t.logo })
  const named = [...teams].map(([id, t]) => ({ id, name: t.name }))

  const changes = new Map<number, PickemChange>()
  const changeOf = (id: number): PickemChange => {
    let c = changes.get(id)
    if (!c) {
      const r = after.get(id) ?? { w: 0, l: 0 }
      const t = teams.get(id)
      c = { team: t?.name ?? '?', logo: t?.logo ?? null, record: `${r.w}–${r.l}`, fate: fateOf(r), results: [], busted: [], hit: [] }
      changes.set(id, c)
    }
    return c
  }
  for (const m of [...today].sort((x, y) => doneAt(x) - doneAt(y))) {
    for (const t of m.teams) {
      const opp = m.teams.find((o) => o.id !== t.id)
      changeOf(t.id).results.push(`${t.id === m.winnerId ? 'beat' : 'lost to'} ${opp?.name ?? '?'}`)
    }
  }

  const standings: CreatorStanding[] = mine.map((p) => {
    const s = { correct: 0, wrong: 0, pending: 0, todayCorrect: 0, todayWrong: 0 }
    const was = { correct: 0, pending: 0 }
    const unknown: string[] = []
    for (const zone of ZONES) {
      for (const name of p[zone]) {
        const id = teamIdByName(named, name)
        if (id == null) { unknown.push(name); continue }
        const g0 = pickGrade(zone, before.get(id)), g1 = pickGrade(zone, after.get(id))
        s[g1]++
        if (g0 === 'correct') was.correct++
        if (g0 === 'pending') was.pending++
        if (g0 === 'pending' && g1 !== 'pending') {
          const c = changeOf(id)
          if (g1 === 'wrong') { s.todayWrong++; c.busted.push({ who: p.who, zone }) }
          else { s.todayCorrect++; c.hit.push({ who: p.who, zone }) }
        }
      }
    }
    const status = statusOf(s)
    return { who: p.who, ...s, status, statusNew: status !== statusOf(was), unknown, ...(p === model?.swiss && { isModel: true }) }
  })

  const modelPicks: ModelPick[] = !model?.swiss ? [] : ZONES.flatMap((zone) => model.swiss![zone].map((name) => {
    const id = teamIdByName(named, name)!
    return { zone, team: name, logo: teams.get(id)!.logo, grade: pickGrade(zone, after.get(id)), chance: model.chance.get(chanceKey(zone, id)) ?? 0 }
  }))

  const ordered = [...changes.values()]
    .filter((c) => c.busted.length || c.hit.length || c.fate)
    .sort((x, y) => (y.busted.length + y.hit.length) - (x.busted.length + x.hit.length) || x.team.localeCompare(y.team))

  const lines: string[] = []
  for (const c of ordered) {
    const what = c.fate ? `${c.team} ${c.fate}` : `${c.team} ${c.results.at(-1) ?? ''}`.trim()
    const zoneParts = (xs: PickemChange['hit']) => ZONES
      .map((z) => ({ z, who: xs.filter((x) => x.zone === z).map((x) => x.who) }))
      .filter((x) => x.who.length)
      .map((x) => `the ${ZONE_LABEL[x.z]} pick of ${listNames(x.who)}`)
    const bust = zoneParts(c.busted), hit = zoneParts(c.hit)
    if (bust.length) lines.push(`${what}: busts ${listNames(bust)}.`)
    if (hit.length) lines.push(`${what}: lands ${listNames(hit)}.`)
  }
  for (const s of standings.filter((x) => x.statusNew)) {
    const who = s.isModel ? 'The model' : s.who
    if (s.status === 'passed') lines.push(`${who} has passed the stage (${s.correct} correct).`)
    if (s.status === 'out') lines.push(`${who} can no longer reach ${PICKEM_PASS} correct: Pick'em failed.`)
  }

  return {
    model: model?.swiss ? { version: model.version, expected: model.expected, picks: modelPicks } : null,
    serieId: stage.serieId, tournamentId: stage.tournamentId, league: stage.league, serie: stage.serie,
    stage: stage.name, lines, changes: ordered,
    standings: standings.sort((x, y) => y.correct - x.correct || x.wrong - y.wrong || x.who.localeCompare(y.who)),
  }
}

// ── Playoff Pick'em impact ───────────────────────────────────────────────────

const PLAYOFF_LABEL: Record<PlayoffZone, string> = { qf: 'quarterfinal', sf: 'semifinal', champ: 'champion' }
const PLAYOFF_ZONES: PlayoffZone[] = ['qf', 'sf', 'champ']

/** The same for a single-elimination stage: who won through, who went out, and
 *  which creators' picks that settled. A knockout busts every later pick of the
 *  team at once. */
export function playoffSection(
  stage: StageInput, picks: PlayoffOutsidePick[], start: number, end: number, model: ModelPickem | null = modelPickem(stage),
): PickemSection | null {
  if (!stage.hasBracket) return null
  const mine = picks.filter((p) => p.serie === stage.serieId && p.stage.toLowerCase() === stage.name.toLowerCase())
  if (model?.playoff) mine.push(model.playoff)
  if (!mine.length) return null
  const rounds = playoffRounds(stage.matches)
  if (!rounds) return null
  const n = rounds.length
  const today = rounds.flat().filter((m) => finished(m) && doneAt(m) >= start && doneAt(m) < end)
  if (!today.length) return null
  const asOf = (cut: number) => rounds.map((r) => r.map((m) =>
    finished(m) && doneAt(m) < cut ? m : { ...m, status: 'not_started', winnerId: null }))
  const before = asOf(start), after = asOf(end)
  const zoneOf = (r: number): PlayoffZone => PLAYOFF_ZONES[Math.max(0, 3 - n + r)]
  const roundName = (r: number) => ['final', 'semifinals', 'quarterfinals'][n - 1 - r] ?? 'opening round'

  const teams = rounds[0].flatMap((m) => m.teams)
  const teamById = new Map(teams.map((t) => [t.id, t]))

  const changes = new Map<number, PickemChange>()
  for (const m of [...today].sort((x, y) => doneAt(x) - doneAt(y))) {
    const r = rounds.findIndex((round) => round.includes(m))
    for (const t of m.teams) {
      const opp = m.teams.find((o) => o.id !== t.id)
      const won = t.id === m.winnerId
      changes.set(t.id, {
        team: t.name, logo: t.logo,
        record: `${m.scores[String(t.id)] ?? 0}–${m.scores[String(opp?.id)] ?? 0}`,
        fate: r === n - 1 ? (won ? 'won the title' : 'runner-up')
          : won ? `into the ${roundName(r + 1)}` : `out in the ${roundName(r)}`,
        results: [`${won ? 'beat' : 'lost to'} ${opp?.name ?? '?'}`],
        busted: [], hit: [],
      })
    }
  }

  const titleLines: string[] = []
  const modelPicks: ModelPick[] = []
  const standings: CreatorStanding[] = mine.map((p) => {
    const { picks: mineByRound, rejected } = picksFromNames(rounds, playoffLists(p, n), (name) => teamIdByName(teams, name))
    const s = { correct: 0, wrong: 0, pending: 0, todayCorrect: 0, todayWrong: 0 }
    const isModel = p === model?.playoff
    mineByRound.forEach((round, r) => round.forEach((id) => {
      if (id == null) return
      if (isModel) {
        const t = teamById.get(id)!
        modelPicks.push({ zone: zoneOf(r), team: t.name, logo: t.logo, grade: gradeRound(after, r, id), chance: model!.chance.get(chanceKey(r, id)) ?? 0 })
      }
      const g0 = gradeRound(before, r, id), g1 = gradeRound(after, r, id)
      s[g1]++
      if (g0 !== 'pending' || g1 === 'pending') return
      // a team knocked out earlier has no change today; its picks were settled then
      const c = changes.get(id)
      if (g1 === 'wrong') { s.todayWrong++; c?.busted.push({ who: p.who, zone: zoneOf(r) }) }
      else { s.todayCorrect++; c?.hit.push({ who: p.who, zone: zoneOf(r) }) }
    }))
    const id = mineByRound[n - 1][0]
    const team = id != null ? teamById.get(id) : undefined
    const champion = team ? { team: team.name, logo: team.logo, grade: gradeRound(after, n - 1, team.id) } : null
    if (team && gradeRound(before, n - 1, team.id) === 'pending') {
      if (champion!.grade === 'wrong') titleLines.push(`${isModel ? "The model's" : `${p.who}'s`} champion pick is out (${team.name}).`)
      if (champion!.grade === 'correct') titleLines.push(`${isModel ? 'The model' : p.who} called the champion (${team.name}).`)
    }
    return { who: p.who, ...s, status: 'alive', statusNew: false, unknown: rejected, champion, ...(isModel && { isModel: true }) }
  })

  const ordered = [...changes.values()]
    .sort((x, y) => (y.busted.length + y.hit.length) - (x.busted.length + x.hit.length) || x.team.localeCompare(y.team))
  const lines: string[] = []
  for (const c of ordered) {
    const parts = (xs: PickemChange['hit']) => PLAYOFF_ZONES
      .map((z) => ({ z, who: xs.filter((x) => x.zone === z).map((x) => x.who) }))
      .filter((x) => x.who.length)
      .map((x) => `the ${PLAYOFF_LABEL[x.z]} pick of ${listNames(x.who)}`)
    if (c.busted.length) lines.push(`${c.team} ${c.fate}: busts ${listNames(parts(c.busted))}.`)
    if (c.hit.length) lines.push(`${c.team} ${c.fate}: lands ${listNames(parts(c.hit))}.`)
  }

  return {
    playoffs: true,
    model: model?.playoff ? { version: model.version, expected: model.expected, picks: modelPicks } : null,
    serieId: stage.serieId, tournamentId: stage.tournamentId, league: stage.league, serie: stage.serie,
    stage: stage.name, lines: [...lines, ...titleLines], changes: ordered,
    standings: standings.sort((x, y) => y.correct - x.correct || x.wrong - y.wrong || x.who.localeCompare(y.who)),
  }
}

// ── The report ───────────────────────────────────────────────────────────────

/** A `results` row for the report: ResultRow plus what the cards need. */
export interface ReportRow extends ResultRow {
  name: string | null
  team_b_id: string | number
  team_a_logo: string | null
  team_b_logo: string | null
}

export interface ReportTeam { id: string; name: string; logo: string | null; score: number | null }
export interface ReportMatch {
  matchId: string
  finishedAt: string | null
  name: string | null
  league: string | null
  serie: string | null
  bo: number | null
  forfeit: boolean
  tier1: boolean
  teamA: ReportTeam
  teamB: ReportTeam
  winnerId: string
  /** model's pre-match P(team A), null if never priced */
  probA: number | null
  source: 'live' | 'replay' | null
  correct: boolean | null
  /** "Stage 1 · Round 3 · 2–0 vs 1–1 · advancement match" */
  context: string | null
  /** one line: "Called it at 72%." / "Upset: model had FaZe at 68%." */
  summary: string
  /** the why, for upsets */
  reasons: string[]
}
export interface RecordLine { n: number; hits: number; expected: number; logLoss: number | null; unpriced: number }
export interface DailyReport {
  day: string
  final: boolean
  generatedAt: string
  /** a few sentences at the top */
  headline: string[]
  tier1: RecordLine
  other: RecordLine
  /** every tier-1 match of the day, oldest first */
  matches: ReportMatch[]
  /** tier-2 wrong picks, most confident first (forfeits left out) */
  otherUpsets: ReportMatch[]
  pickems: PickemSection[]
  /** stages whose last match ended this day (absent on older stored reports) */
  stageSummaries?: StageSummary[]
}

export interface DayInput {
  day: string
  final: boolean
  generatedAt: Date
  rows: ReportRow[]
  /** keyed by match id */
  facts: Map<string, MatchFacts>
  stages: StageInput[]
  picks: OutsidePick[]
  playoffPicks?: PlayoffOutsidePick[]
}

export const OTHER_UPSETS = 5

function recordLine(rows: ReportRow[], graded: Graded[]): RecordLine {
  const s = summarize(graded)
  return { n: s.n, hits: s.hits, expected: s.expectedHits, logLoss: s.n ? s.logLoss : null, unpriced: rows.length - graded.length }
}

function toMatch(r: ReportRow, g: Graded | null, f: MatchFacts | null, context: string | null): ReportMatch {
  const fav = g ? (g.probA >= 0.5 ? r.team_a_name : r.team_b_name) : null
  return {
    matchId: String(r.match_id),
    finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
    name: r.name, league: r.league, serie: r.serie, bo: r.bo, forfeit: !!r.forfeit,
    tier1: isTier1Tier(r.tier),
    teamA: { id: String(r.team_a_id), name: r.team_a_name, logo: r.team_a_logo, score: r.score_a },
    teamB: { id: String(r.team_b_id), name: r.team_b_name, logo: r.team_b_logo, score: r.score_b },
    winnerId: String(r.winner_id),
    probA: g?.probA ?? null,
    source: g?.source ?? null,
    correct: g?.correct ?? null,
    context,
    summary: !g ? 'Not priced: no live pick, and the backfill hasn\'t replayed it yet.'
      : g.correct ? callNote(g)
      : r.forfeit ? `Forfeit loss for ${fav} (model had them at ${pct(g.confidence)}).`
      : `Upset: the model had ${fav} at ${pct(g.confidence)}.`,
    reasons: g && !g.correct ? upsetReasons(g, f) : [],
  }
}

/** The headline's lines about the model's Pick'ems and finished stages. */
export function modelLines(pickems: PickemSection[], summaries: StageSummary[]): string[] {
  const out: string[] = []
  for (const p of pickems) {
    const own = p.standings.find((s) => s.isModel)
    if (own) out.push(`Model's ${p.stage} Pick'em: ${own.correct} right, ${own.wrong} wrong, ${own.pending} still open.`)
  }
  for (const s of summaries) out.push(`${s.stage} finished: the model went ${s.hits}/${s.n} on its matches (${s.expected.toFixed(1)} expected).`)
  return out
}

function headlineOf(t1: RecordLine, other: RecordLine, matches: ReportMatch[], otherUpsets: ReportMatch[], pickems: PickemSection[]): string[] {
  const out: string[] = []
  const verdict = (l: RecordLine) => l.hits - l.expected >= 1 ? 'better than its confidence implied'
    : l.hits - l.expected <= -1 ? 'worse than its confidence implied' : 'about what its confidence implied'
  if (t1.n) out.push(`Tier 1: ${t1.hits}/${t1.n} correct (${pct(t1.hits / t1.n)}) against ${t1.expected.toFixed(1)} expected, ${verdict(t1)}.`)
  else if (!matches.length) out.push('No tier-1 matches finished this day.')
  if (other.n) out.push(`Other: ${other.hits}/${other.n} (${pct(other.hits / other.n)}), ${other.expected.toFixed(1)} expected.`)
  const upsets = [...matches.filter((m) => m.correct === false && !m.forfeit), ...otherUpsets]
    .sort((x, y) => conf(y) - conf(x))
  const big = upsets[0]
  if (big) {
    const aFav = (big.probA ?? 0.5) >= 0.5
    const dog = aFav ? big.teamB.name : big.teamA.name, fav = aFav ? big.teamA.name : big.teamB.name
    out.push(`Biggest upset: ${dog} beat ${fav}, whom the model had at ${pct(conf(big))}${big.tier1 ? '' : ' (tier 2)'}.`)
  }
  const busts = pickems.flatMap((p) => p.changes).reduce((n, c) => n + c.busted.filter((b) => b.who !== MODEL_NAME).length, 0)
  const fails = pickems.flatMap((p) => p.standings).filter((s) => !s.isModel && s.statusNew && s.status === 'out').length
  if (busts) out.push(`Pick'em: ${busts} creator pick${busts === 1 ? '' : 's'} busted${fails ? `, ${fails} creator${fails === 1 ? '' : 's'} can no longer pass` : ''}.`)
  return out
}
const conf = (m: ReportMatch) => (m.probA == null ? 0 : Math.max(m.probA, 1 - m.probA))

export function buildDailyReport(input: DayInput): DailyReport {
  const start = dayStart(input.day).getTime(), end = dayEnd(input.day).getTime()
  const rows = input.rows
    .filter((r) => r.finished_at && time(r.finished_at) >= start && time(r.finished_at) < end && r.winner_id != null)
    .sort((x, y) => time(x.finished_at!) - time(y.finished_at!))
  const gradeOf = new Map(rows.map((r) => [String(r.match_id), grade(r)]))

  // stage + match for context lines
  const stageOf = new Map<string, { stage: StageInput; match: StageMatch }>()
  for (const s of input.stages) for (const m of s.matches) stageOf.set(String(m.id), { stage: s, match: m })
  const contextOf = (r: ReportRow) => {
    const hit = stageOf.get(String(r.match_id))
    return hit ? matchContext(hit.stage.name, hit.stage.hasBracket, hit.stage.matches, hit.match, r.team_a_id) : null
  }

  const t1Rows = rows.filter((r) => isTier1Tier(r.tier))
  const otherRows = rows.filter((r) => !isTier1Tier(r.tier))
  const gradedOf = (rs: ReportRow[]) => rs.map((r) => gradeOf.get(String(r.match_id))).filter((g): g is Graded => g != null)

  const matches = t1Rows.map((r) => toMatch(r, gradeOf.get(String(r.match_id)) ?? null, input.facts.get(String(r.match_id)) ?? null, contextOf(r)))
  const otherUpsets = gradedOf(otherRows)
    .filter((g) => !g.correct && !g.row.forfeit)
    .sort((x, y) => y.confidence - x.confidence)
    .slice(0, OTHER_UPSETS)
    .map((g) => toMatch(g.row as ReportRow, g, input.facts.get(String(g.row.match_id)) ?? null, contextOf(g.row as ReportRow)))

  const pickems: PickemSection[] = []
  const summaries: StageSummary[] = []
  const byId = new Map(input.rows.map((r) => [String(r.match_id), r]))
  for (const s of input.stages) {
    // only stages with a result today, so the model's picks are worked out for those alone
    if (!s.matches.some((m) => finished(m) && doneAt(m) >= start && doneAt(m) < end)) continue
    const model = modelPickem(s)
    const section = pickemSection(s, input.picks, start, end, model) ?? playoffSection(s, input.playoffPicks ?? [], start, end, model)
    if (section) pickems.push(section)

    const ended = stageEndedAt(s)
    if (ended == null || ended < start || ended >= end) continue
    const stageRows = s.matches.map((m) => byId.get(String(m.id))).filter((r): r is ReportRow => !!r && r.winner_id != null)
    const games = stageRows.flatMap((r) => {
      const g = grade(r)
      return g ? [{ g, facts: input.facts.get(String(r.match_id)) ?? null, teamBId: String(r.team_b_id) }] : []
    })
    const summary = stageSummary(s, games, stageRows.length - games.length, section)
    if (summary) summaries.push(summary)
  }

  const tier1 = recordLine(t1Rows, gradedOf(t1Rows))
  const other = recordLine(otherRows, gradedOf(otherRows))
  return {
    day: input.day,
    final: input.final,
    generatedAt: input.generatedAt.toISOString(),
    headline: [...headlineOf(tier1, other, matches, otherUpsets, pickems), ...modelLines(pickems, summaries)],
    tier1, other, matches, otherUpsets, pickems, stageSummaries: summaries,
  }
}

/** Matches that get a "why" (and so need pre-match facts): every tier-1 match
 *  and the tier-2 wrong picks. */
export function needsFacts(r: ResultRow): boolean {
  if (isTier1Tier(r.tier)) return true
  const g = grade(r)
  return !!g && !g.correct && !r.forfeit
}
