// The odds behind the model's Pick'em, Swiss and playoffs (pure). They must come from ratings
// as they stood before the stage began: ratings move with every result, so odds
// read later would let the stage's own matches change the model's picks.
//
//  - stage not started: snapshot the current ratings, replacing the last one
//  - stage started: the stored snapshot is locked, never rewritten
//  - started with no snapshot (backend was off): replay history up to the start
import { applyMatch, type ModelConfig, type Ratings } from './elo.js'
import { modelProb, recordH2H, type H2HMap, type StageMatch } from './logic.js'
import type { PSMatch } from './pandascore.js'

/** odds[a][b] = [P(a beats b) in a Bo1, … in a Bo3, … in a Bo5]. Snapshots
 *  locked before playoff picks existed have no Bo5 number. */
export type PairOdds = Record<string, Record<string, [number, number, number?]>>

export const stageTeamIds = (matches: StageMatch[]): number[] =>
  [...new Set(matches.flatMap((m) => m.teams.map((t) => t.id)))]

/** First scheduled start of the stage (ms), or null. */
export function stageStart(matches: StageMatch[]): number | null {
  const starts = matches.map((m) => Date.parse(m.scheduledAt || '')).filter(Number.isFinite)
  return starts.length ? Math.min(...starts) : null
}

/** Same rule as the page's Pick'em lock (pickemRules.isLocked): a match is
 *  running / finished, or the first scheduled start has passed. */
export function stageStarted(matches: StageMatch[], now = Date.now()): boolean {
  if (matches.some((m) => m.status === 'running' || m.status === 'finished')) return true
  const start = stageStart(matches)
  return start != null && start <= now
}

/** P(row team beats column team) for every pair of the given teams, from the
 *  model (ratings + head-to-head). */
export function pairOdds(r: Ratings, h2h: H2HMap, ids: number[], cfg: ModelConfig): PairOdds {
  const out: PairOdds = {}
  const stub = (a: number, b: number, bo: number) => ({
    id: 0, name: '', status: 'not_started', winner_id: null, begin_at: null, scheduled_at: null, number_of_games: bo,
    opponents: [{ type: 'Team', opponent: { id: a, name: String(a) } }, { type: 'Team', opponent: { id: b, name: String(b) } }],
  }) as PSMatch
  for (const a of ids) for (const b of ids) {
    if (a >= b) continue
    const p1 = modelProb(r, h2h, stub(a, b, 1), cfg)?.probA ?? 0.5
    const p3 = modelProb(r, h2h, stub(a, b, 3), cfg)?.probA ?? 0.5
    const p5 = modelProb(r, h2h, stub(a, b, 5), cfg)?.probA ?? 0.5
    ;(out[a] ??= {})[b] = [p1, p3, p5]
    ;(out[b] ??= {})[a] = [1 - p1, 1 - p3, 1 - p5]
  }
  return out
}

/** Does `odds` have every pairing of these teams? */
export const coversTeams = (odds: PairOdds | undefined, ids: number[]): boolean =>
  !!odds && ids.every((a) => ids.every((b) => a === b || odds[a]?.[b] != null))

export interface ReplayStage { tournamentId: number; matches: StageMatch[] }

/** Pre-stage odds rebuilt from history: replay everything scheduled before each
 *  stage's start (never the stage's own matches), then price its pairings.
 *  `history` must be in chronological order with team aliases already applied. */
export function replayStageOdds(history: PSMatch[], stages: ReplayStage[], cfg: ModelConfig): Map<number, PairOdds> {
  const out = new Map<number, PairOdds>()
  for (const s of stages) {
    const start = stageStart(s.matches)
    if (start == null) continue
    const own = new Set(s.matches.map((m) => m.id))
    const r: Ratings = new Map()
    const h2h: H2HMap = new Map()
    for (const m of history) {
      const at = Date.parse(m.scheduled_at || '')
      if (own.has(m.id) || at >= start) continue
      applyMatch(r, m, cfg)
      recordH2H(h2h, m)
    }
    // no history before the start means nothing to price from
    if (r.size) out.set(s.tournamentId, pairOdds(r, h2h, stageTeamIds(s.matches), cfg))
  }
  return out
}

export interface StoredOdds { odds: PairOdds; model: string; asOf: string }
export interface ServedOdds extends StoredOdds { locked: boolean }

/** What the bracket page gets for one stage. A started stage only ever gets its
 *  stored snapshot (none → no model picks yet, rather than leaky ones). */
export function servedOdds(
  stored: StoredOdds | undefined, matches: StageMatch[], current: () => StoredOdds, now = Date.now(),
): ServedOdds | null {
  const locked = stageStarted(matches, now)
  if (stored && coversTeams(stored.odds, stageTeamIds(matches))) return { ...stored, locked }
  return locked ? null : { ...current(), locked }
}
