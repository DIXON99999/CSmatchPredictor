// Swiss-stage Pick'em (pure logic). Same format as the official CS Major
// Pick'em: two teams that go 3–0, six that advance 3–1 / 3–2, two that go 0–3.
// Picks lock when the stage's first match starts; each pick is graded as
// soon as its outcome is certain (e.g. a 3–0 pick is wrong at the first loss).
import type { BTeam, StageMatch } from './stageTypes.js'

export type Zone = '30' | 'adv' | '03'
export const ZONES: Zone[] = ['30', 'adv', '03']
export const ZONE_SIZE: Record<Zone, number> = { '30': 2, adv: 6, '03': 2 }
export const PICK_COUNT = ZONE_SIZE['30'] + ZONE_SIZE.adv + ZONE_SIZE['03'] // 10
/** Teams a Major Swiss stage needs before picking makes sense. */
export const STAGE_TEAMS = 16

/** team id per slot, null = empty */
export type Picks = Record<Zone, (number | null)[]>

export const emptyPicks = (): Picks => ({
  '30': Array(ZONE_SIZE['30']).fill(null),
  adv: Array(ZONE_SIZE.adv).fill(null),
  '03': Array(ZONE_SIZE['03']).fill(null),
})

const clone = (p: Picks): Picks => ({ '30': [...p['30']], adv: [...p.adv], '03': [...p['03']] })

/** Where a team currently sits, or null if it's still in the pool. */
export function locate(p: Picks, team: number): { zone: Zone; idx: number } | null {
  for (const zone of ZONES) {
    const idx = p[zone].indexOf(team)
    if (idx >= 0) return { zone, idx }
  }
  return null
}

/** Put `team` in a slot. If another team is there, the two swap places
 *  (or the other team goes back to the pool when `team` came from the pool). */
export function place(p: Picks, team: number, zone: Zone, idx: number): Picks {
  if (idx < 0 || idx >= ZONE_SIZE[zone]) return p
  const next = clone(p)
  const from = locate(p, team)
  if (from) next[from.zone][from.idx] = null
  const occupant = next[zone][idx]
  next[zone][idx] = team
  if (from && occupant != null && occupant !== team) next[from.zone][from.idx] = occupant
  return next
}

/** Send a team back to the pool. */
export function unpick(p: Picks, team: number): Picks {
  const at = locate(p, team)
  if (!at) return p
  const next = clone(p)
  next[at.zone][at.idx] = null
  return next
}

export const pickedCount = (p: Picks) => ZONES.reduce((n, z) => n + p[z].filter((x) => x != null).length, 0)

/** Teams not placed yet, in the order given. */
export const unpicked = (teams: BTeam[], p: Picks) => teams.filter((t) => !locate(p, t.id))

/** Saved picks → valid picks for this stage: right shape, only this stage's
 *  teams, no team twice. Anything malformed comes back empty. */
export function sanitize(raw: unknown, teamIds: number[]): Picks {
  const out = emptyPicks()
  if (!raw || typeof raw !== 'object') return out
  const ok = new Set(teamIds)
  const seen = new Set<number>()
  for (const zone of ZONES) {
    const arr = (raw as Record<string, unknown>)[zone]
    if (!Array.isArray(arr)) continue
    for (let i = 0; i < ZONE_SIZE[zone]; i++) {
      const id = arr[i]
      if (typeof id === 'number' && ok.has(id) && !seen.has(id)) { out[zone][i] = id; seen.add(id) }
    }
  }
  return out
}

// ---- results ------------------------------------------------------------------

export interface Record_ { w: number; l: number }

/** Each team's win–loss in the stage so far (finished matches, forfeits included). */
export function swissRecords(matches: StageMatch[]): Map<number, Record_> {
  const rec = new Map<number, Record_>()
  const get = (id: number) => { let r = rec.get(id); if (!r) { r = { w: 0, l: 0 }; rec.set(id, r) } return r }
  for (const m of matches) {
    if (m.status !== 'finished' || m.winnerId == null || m.teams.length !== 2) continue
    for (const t of m.teams) if (t.id === m.winnerId) get(t.id).w++; else get(t.id).l++
  }
  return rec
}

export type Grade = 'correct' | 'wrong' | 'pending'

/** Is this pick right, wrong, or still open? Decided as early as possible. */
export function grade(zone: Zone, r: Record_ | undefined): Grade {
  const { w, l } = r ?? { w: 0, l: 0 }
  if (zone === '30') return l > 0 ? 'wrong' : w >= 3 ? 'correct' : 'pending'
  if (zone === '03') return w > 0 ? 'wrong' : l >= 3 ? 'correct' : 'pending'
  // advance 3–1 / 3–2: a 3–0 run or elimination both miss
  if (l >= 3) return 'wrong'
  if (w >= 3) return l === 0 ? 'wrong' : 'correct'
  return 'pending'
}

export function score(p: Picks, rec: Map<number, Record_>): Record<Grade, number> {
  const out: Record<Grade, number> = { correct: 0, wrong: 0, pending: 0 }
  for (const zone of ZONES) for (const id of p[zone]) if (id != null) out[grade(zone, rec.get(id))]++
  return out
}

/** Picks lock once the stage has started (a match running/finished, or the
 *  first scheduled start has passed). */
export function isLocked(matches: StageMatch[], now = Date.now()): boolean {
  if (matches.some((m) => m.status === 'running' || m.status === 'finished')) return true
  const starts = matches.map((m) => Date.parse(m.scheduledAt || '')).filter(Number.isFinite)
  return starts.length > 0 && Math.min(...starts) <= now
}

/** First scheduled start of the stage (when picks lock), or null. */
export function lockTime(matches: StageMatch[]): string | null {
  const starts = matches.map((m) => m.scheduledAt).filter((x): x is string => !!x).sort()
  return starts[0] ?? null
}
