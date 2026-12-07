// Swiss stage as a bracket (pure), with a simulator on top: real results fill
// the pools; for matches not played yet the user picks winners, and once a
// round is fully decided the next round is paired the way a Major Swiss does
// it — within each record pool, highest Buchholz (opponents' combined record)
// meets lowest, seed breaks ties, no rematches. (Valve's real draw also uses
// fixed priority tables for some pools, so simulated pairings are a close
// approximation; real draws always win once PandaScore publishes them.)
// Round number comes from PandaScore's match name ("Round 3: FaZe vs NIP").
import type { BTeam, StageMatch } from './stageTypes.js'
import { emptyPicks, type Picks } from './pickemRules.js'

export const SWISS_WINS = 3 // three wins advance, three losses eliminate
export const SWISS_ROUNDS = 5

export interface PoolMatch {
  /** stable id for the user's pick: 'm<id>' (real match) or 's<round>:<lo>-<hi>' (simulated pairing) */
  key: string
  /** PandaScore match id; null for a simulated pairing */
  id: number | null
  round: number
  a: BTeam
  b: BTeam
  /** real status ('not_started' | 'running' | 'finished' …); 'sim' for a simulated pairing */
  status: string
  /** real winner, else the user's pick, else null */
  winnerId: number | null
  /** the winner is the user's pick (not a real result) */
  picked: boolean
  /** the pairing itself is simulated (round not drawn yet) */
  simulated: boolean
  scores: Record<string, number>
  scheduledAt: string | null
}
export interface Rec { w: number; l: number }
export interface Finisher { team: BTeam; /** got here through at least one simulated result */ sim: boolean }
export interface SwissState {
  /** "w-l" → matches played from that record */
  pools: Map<string, PoolMatch[]>
  /** "3-0", "3-1", "3-2", "2-3", "1-3", "0-3" → teams in the order they finished */
  finals: Map<string, Finisher[]>
  /** records including simulated results */
  records: Map<number, Rec>
  /** records from real results only (for grading) */
  realRecords: Map<number, Rec>
  /** matches with a winner (real or picked) / all matches so far */
  decided: number
  total: number
}

/** Matches each pool holds in a 16-team Major Swiss stage. */
export const POOL_MATCHES: Record<string, number> = {
  '0-0': 8, '1-0': 4, '0-1': 4, '2-0': 2, '1-1': 4, '0-2': 2, '2-1': 3, '1-2': 3, '2-2': 3,
}
/** Teams each final record ends up with. */
export const FINAL_TEAMS: Record<string, number> = { '3-0': 2, '3-1': 3, '3-2': 3, '2-3': 3, '1-3': 3, '0-3': 2 }
export const STAGE_MATCHES = Object.values(POOL_MATCHES).reduce((a, b) => a + b, 0) // 33

export function roundOf(name: string): number | null {
  const m = /^\s*round\s+(\d+)/i.exec(name)
  return m ? Number(m[1]) : null
}

const recKey = (r: Rec) => `${r.w}-${r.l}`
export const simKey = (round: number, x: number, y: number) => `s${round}:${Math.min(x, y)}-${Math.max(x, y)}`
const byTime = (x: StageMatch, y: StageMatch) => (x.scheduledAt || '').localeCompare(y.scheduledAt || '') || x.id - y.id

/** Pair one record pool: highest Buchholz meets lowest (seed breaks ties),
 *  backtracking so nobody faces the same team twice when that's avoidable. */
export function pairPool(ids: number[], buchholz: (id: number) => number, seed: (id: number) => number,
  faced: (a: number, b: number) => boolean): [number, number][] {
  const list = [...ids].sort((x, y) => buchholz(y) - buchholz(x) || seed(x) - seed(y))
  const solve = (rest: number[]): [number, number][] | null => {
    if (rest.length < 2) return []
    const [top, ...others] = rest
    for (let j = others.length - 1; j >= 0; j--) { // lowest-ranked opponent first
      if (faced(top, others[j])) continue
      const tail = solve(others.filter((_, k) => k !== j))
      if (tail) return [[top, others[j]], ...tail]
    }
    return null
  }
  const ok = solve(list)
  if (ok) return ok
  // no rematch-free pairing exists: plain top-vs-bottom
  const out: [number, number][] = []
  while (list.length >= 2) out.push([list.shift()!, list.pop()!])
  return out
}

/** The stage with real results plus the user's picks (`winners`: match key → team id). */
export function swissState(matches: StageMatch[], winners: Record<string, number> = {}, seedOrder?: number[]): SwissState {
  const teams = new Map<number, BTeam>()
  for (const m of matches) for (const t of m.teams) teams.set(t.id, t)

  const byRound = new Map<number, StageMatch[]>()
  for (const m of matches) {
    const r = roundOf(m.name)
    if (r != null) byRound.set(r, [...(byRound.get(r) || []), m])
  }
  for (const ms of byRound.values()) ms.sort(byTime)

  // seeds from the round-1 draw (Majors pair seed i with seed i+8 in round 1)
  const r1 = (byRound.get(1) || []).filter((m) => m.teams.length === 2)
  const seeds = new Map<number, number>()
  if (seedOrder?.length) seedOrder.forEach((id, i) => seeds.set(id, i)) // real seeding (1 = first)
  else r1.forEach((m, i) => { seeds.set(m.teams[0].id, i); seeds.set(m.teams[1].id, i + r1.length) })
  const canSimulate = r1.length === POOL_MATCHES['0-0'] // full field known

  const records = new Map<number, Rec>()
  const realRecords = new Map<number, Rec>()
  const rec = (map: Map<number, Rec>, id: number) => { let r = map.get(id); if (!r) { r = { w: 0, l: 0 }; map.set(id, r) } return r }
  const opponents = new Map<number, number[]>()
  const simPath = new Set<number>() // teams whose record includes a simulated result
  const pools = new Map<string, PoolMatch[]>()
  const finals = new Map<string, Finisher[]>()
  let decided = 0, total = 0

  const lastRound = Math.max(SWISS_ROUNDS, ...byRound.keys())
  for (let round = 1; round <= lastRound; round++) {
    const real = (byRound.get(round) || []).filter((m) => m.teams.length === 2)
    const rows: PoolMatch[] = real.map((m) => {
      const done = m.status === 'finished' && m.winnerId != null
      const key = `m${m.id}`
      const pick = winners[key]
      const valid = !done && (pick === m.teams[0].id || pick === m.teams[1].id)
      return {
        key, id: m.id, round, a: m.teams[0], b: m.teams[1], status: m.status,
        winnerId: done ? m.winnerId : valid ? pick : null, picked: valid, simulated: false,
        scores: m.scores, scheduledAt: m.scheduledAt,
      }
    })
    // teams still alive that the real draw hasn't placed yet → simulated pairings
    if (round > 1 && canSimulate) {
      const placed = new Set(rows.flatMap((x) => [x.a.id, x.b.id]))
      const rest = [...teams.keys()].filter((id) => {
        const r = records.get(id) ?? { w: 0, l: 0 }
        return !placed.has(id) && r.w < SWISS_WINS && r.l < SWISS_WINS
      })
      const groups = new Map<string, number[]>()
      for (const id of rest) { const k = recKey(records.get(id) ?? { w: 0, l: 0 }); groups.set(k, [...(groups.get(k) || []), id]) }
      const order = [...groups.keys()].sort((x, y) => Number(y.split('-')[0]) - Number(x.split('-')[0]))
      const bh = (id: number) => (opponents.get(id) || []).reduce((s, o) => { const r = records.get(o)!; return s + r.w - r.l }, 0)
      for (const k of order) {
        for (const [x, y] of pairPool(groups.get(k)!, bh, (id) => seeds.get(id) ?? 99, (p, q) => (opponents.get(p) || []).includes(q))) {
          const key = simKey(round, x, y)
          const pick = winners[key]
          const valid = pick === x || pick === y
          rows.push({
            key, id: null, round, a: teams.get(x)!, b: teams.get(y)!, status: 'sim',
            winnerId: valid ? pick : null, picked: valid, simulated: true, scores: {}, scheduledAt: null,
          })
        }
      }
    }
    if (!rows.length) break

    for (const x of rows) {
      const k = recKey(records.get(x.a.id) ?? { w: 0, l: 0 })
      pools.set(k, [...(pools.get(k) || []), x])
    }
    total += rows.length
    decided += rows.filter((x) => x.winnerId != null).length

    for (const x of rows) {
      if (x.winnerId == null) continue
      const sim = x.picked || x.simulated
      for (const [t, o] of [[x.a, x.b], [x.b, x.a]] as const) {
        opponents.set(t.id, [...(opponents.get(t.id) || []), o.id])
        const r = rec(records, t.id)
        if (t.id === x.winnerId) r.w++; else r.l++
        if (sim) simPath.add(t.id)
        else { const rr = rec(realRecords, t.id); if (t.id === x.winnerId) rr.w++; else rr.l++ }
        if (r.w === SWISS_WINS || r.l === SWISS_WINS) {
          const k = recKey(r)
          finals.set(k, [...(finals.get(k) || []), { team: t, sim: simPath.has(t.id) }])
        }
      }
    }
    // the next round can only be paired once this one is fully decided
    if (rows.some((x) => x.winnerId == null)) break
  }
  return { pools, finals, records, realRecords, decided, total }
}

/** The Pick'em a simulation implies: its 3–0, 3–1 + 3–2 and 0–3 finishers. */
export function picksFrom(s: SwissState): Picks {
  const p = emptyPicks()
  const ids = (k: string) => (s.finals.get(k) || []).map((f) => f.team.id)
  ids('3-0').slice(0, 2).forEach((id, i) => { p['30'][i] = id })
  ;[...ids('3-1'), ...ids('3-2')].slice(0, 6).forEach((id, i) => { p.adv[i] = id })
  ids('0-3').slice(0, 2).forEach((id, i) => { p['03'][i] = id })
  return p
}
