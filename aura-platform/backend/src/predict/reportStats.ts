// Pure grading + aggregation for the results report (`report.ts`).
// Grades the same way the History tab does: the live pre-match pick when there
// is one, else the walk-forward replay pick from the backfill.
import { orientProbA } from './logic.js'

/** A `results` row joined with its live prediction (if any). */
export interface ResultRow {
  match_id: string | number
  finished_at: Date | string | null
  league: string | null
  serie: string | null
  tier: string | null
  bo: number | null
  forfeit: boolean | null
  team_a_id: string | number
  team_a_name: string
  team_b_name: string
  score_a: number | null
  score_b: number | null
  winner_id: string | number | null
  replay_prob_a: number | null
  prob_a: number | null       // live prediction, oriented to p_team_a_id
  p_team_a_id: string | number | null
  model_version: string | null
}

export interface Graded {
  row: ResultRow
  finishedAt: string
  probA: number               // oriented to row.team_a_id
  source: 'live' | 'replay'
  correct: boolean
  confidence: number          // probability given to the picked side, 0.5–1
  logLoss: number
  tier1: boolean
}

// What the reports' "why" notes count as notable (dailyReport.ts, stageSummary.ts).
export const COIN_FLIP = 0.58
export const PROVISIONAL_GAMES = 10
export const HOT_TREND = 35
export const IDLE_DAYS = 21

/** Tier 1 = tournament tier S or A (same rule as logic.isTier1, on a stored tier string). */
export const isTier1Tier = (tier: string | null) => tier === 's' || tier === 'a'

export function grade(row: ResultRow): Graded | null {
  if (!row.finished_at || row.winner_id == null) return null
  const live = orientProbA(row.prob_a, row.p_team_a_id, row.team_a_id)
  const probA = live ?? row.replay_prob_a
  if (probA == null) return null
  const winnerA = String(row.winner_id) === String(row.team_a_id)
  const pWinner = Math.min(Math.max(winnerA ? probA : 1 - probA, 1e-6), 1 - 1e-6)
  return {
    row,
    finishedAt: new Date(row.finished_at).toISOString(),
    probA,
    source: live != null ? 'live' : 'replay',
    correct: (probA >= 0.5) === winnerA,
    confidence: Math.max(probA, 1 - probA),
    logLoss: -Math.log(pWinner),
    tier1: isTier1Tier(row.tier),
  }
}

export interface Summary {
  n: number
  hits: number
  hitRate: number             // 0–1, NaN when n = 0
  expectedHits: number        // sum of pick confidences
  avgConfidence: number
  logLoss: number
  /** (hits − expected) / sd, treating matches as independent */
  z: number
}

export function summarize(xs: Graded[]): Summary {
  const n = xs.length
  const hits = xs.filter((g) => g.correct).length
  const expectedHits = xs.reduce((s, g) => s + g.confidence, 0)
  const variance = xs.reduce((s, g) => s + g.confidence * (1 - g.confidence), 0)
  return {
    n,
    hits,
    hitRate: n ? hits / n : NaN,
    expectedHits,
    avgConfidence: n ? expectedHits / n : NaN,
    logLoss: n ? xs.reduce((s, g) => s + g.logLoss, 0) / n : NaN,
    z: variance > 0 ? (hits - expectedHits) / Math.sqrt(variance) : 0,
  }
}

export function groupBy<K extends string>(xs: Graded[], key: (g: Graded) => K): Map<K, Graded[]> {
  const m = new Map<K, Graded[]>()
  for (const g of xs) {
    const k = key(g)
    const arr = m.get(k)
    if (arr) arr.push(g)
    else m.set(k, [g])
  }
  return m
}

export const CONFIDENCE_BUCKETS = ['50–60%', '60–70%', '70–80%', '80%+'] as const
export function confidenceBucket(c: number): (typeof CONFIDENCE_BUCKETS)[number] {
  return c < 0.6 ? '50–60%' : c < 0.7 ? '60–70%' : c < 0.8 ? '70–80%' : '80%+'
}

const TZ = 'Australia/Melbourne'
/** "2026-11-16" — the Melbourne calendar day of an instant. */
export function melbourneDay(iso: string | Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(iso))
}

/** Matches in the last `days` Melbourne calendar days, today included
 *  (same window as the History tab's "This week"). */
export function lastDays(xs: Graded[], days: number, now: Date = new Date()): Graded[] {
  const d = new Date(`${melbourneDay(now)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - (days - 1))
  const from = d.toISOString().slice(0, 10)
  return xs.filter((g) => melbourneDay(g.finishedAt) >= from)
}

/** Most recent `n` graded matches. */
export function latest(xs: Graded[], n: number): Graded[] {
  return [...xs].sort((a, b) => b.finishedAt.localeCompare(a.finishedAt)).slice(0, n)
}

/** Wrong picks, most confident first. */
export function biggestUpsets(xs: Graded[], n: number): Graded[] {
  return xs.filter((g) => !g.correct).sort((a, b) => b.confidence - a.confidence).slice(0, n)
}
