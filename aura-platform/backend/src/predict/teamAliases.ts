// Teams PandaScore re-created under a new id after a rename (e.g. betting-
// sponsor rules at the Singapore Major). Without this the new id has no
// history, so the model rates it as a brand-new 1500 team. Matches played under
// the old id are counted for the new one: ratings, head-to-head and the match
// log all carry over. Old matches keep the old team name in the match log.
// PandaScore can also go back to listing a team under its old id (1WIN at the
// Major's Stage 3), so every ratings / head-to-head / match-log lookup has to
// go through canonicalId too, not just the history replay.
//
// Add an entry when a known team shows up "unrated" (ingest logs a warning for
// tier-1 teams with no history).
import type { PSMatch } from './pandascore.js'

export interface TeamAlias { from: number; to: number; note: string }

export const TEAM_ALIASES: TeamAlias[] = [
  { from: 133719, to: 139565, note: 'PARIVISION → PVISION (Nov 2026)' },
  { from: 135177, to: 139562, note: 'BC.Game Esports → GOSH (Nov 2026)' },
  { from: 126944, to: 139563, note: '1WIN → THE ONE (Nov 2026)' },
  { from: 133458, to: 139564, note: 'BetBoom Team → BB Team (Dec 2026)' },
]

const MAP = new Map(TEAM_ALIASES.map((a) => [a.from, a.to]))

/** Current id for a team (follows chains: A → B → C). */
export function canonicalId(id: number, map: Map<number, number> = MAP): number {
  const seen = new Set<number>()
  while (map.has(id) && !seen.has(id)) { seen.add(id); id = map.get(id)! }
  return id
}

/** The ids plus their current ones — what to load from the ratings tables for
 *  matches that may still carry an old id. */
export function withCanonicalIds(ids: number[], map: Map<number, number> = MAP): number[] {
  return [...new Set(ids.flatMap((id) => [id, canonicalId(id, map)]))]
}

/** The match with every old team id replaced by the current one. Returns the
 *  same object when nothing changes. */
export function canonicalMatch(m: PSMatch, map: Map<number, number> = MAP): PSMatch {
  const ids = m.opponents?.map((o) => o.opponent?.id).filter((x): x is number => x != null) ?? []
  if (!ids.some((id) => map.has(id))) return m
  const c = (id: number | null | undefined) => (id == null ? id : canonicalId(id, map))
  return {
    ...m,
    winner_id: c(m.winner_id) ?? null,
    opponents: m.opponents.map((o) => (o.opponent?.id == null ? o : { ...o, opponent: { ...o.opponent, id: c(o.opponent.id)! } })),
    results: m.results?.map((r) => ({ ...r, team_id: c(r.team_id)! })),
    games: m.games?.map((g) => (g.winner?.id == null ? g : { ...g, winner: { ...g.winner, id: c(g.winner.id)! } })),
  }
}
