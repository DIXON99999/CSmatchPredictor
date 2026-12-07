// Playoff Pick'em (pure logic): who wins each quarterfinal, semifinal and the
// final. `rounds` comes from playoffOdds.playoffRounds; picks[r][i] is the team
// picked to win match i of round r, so every row of picks lines up by match.
import { emptyBracketPicks, gradeRound, type BracketPicks } from '../../backend/src/predict/playoffBracket'
import type { BTeam, StageMatch } from './bracketGraph'
import type { Grade } from './pickemRules'

export { emptyBracketPicks, gradeRound, picksFromNames, playoffLists, type BracketPicks } from '../../backend/src/predict/playoffBracket'

export const bracketPickCount = (p: BracketPicks) => p.flat().filter((id) => id != null).length

export const bracketTeams = (rounds: StageMatch[][]): BTeam[] => rounds[0].flatMap((m) => m.teams)

/** The two sides of a match as the picks so far would draw it. */
export function entrants(rounds: StageMatch[][], picks: BracketPicks, r: number, i: number): (BTeam | null)[] {
  if (r === 0) return rounds[0][i].teams
  const teams = bracketTeams(rounds)
  return [2 * i, 2 * i + 1].map((k) => teams.find((t) => t.id === picks[r - 1][k]) ?? null)
}

/** Pick `team` to win match i of round r (again to undo). Later picks of the
 *  team it replaces go too: it can no longer get there. */
export function choose(picks: BracketPicks, r: number, i: number, team: number): BracketPicks {
  const next = picks.map((x) => [...x])
  const old = next[r][i]
  next[r][i] = old === team ? null : team
  if (old != null) {
    for (let round = r + 1, k = i >> 1; round < next.length; round++, k >>= 1)
      if (next[round][k] === old) next[round][k] = null
  }
  return next
}

/** The bracket as simulated: real winners always, otherwise your choice if that
 *  team can still be in the match. */
export function simulate(rounds: StageMatch[][], chosen: unknown): BracketPicks {
  const out = emptyBracketPicks(rounds)
  rounds.forEach((round, r) => round.forEach((m, i) => {
    if (m.status === 'finished' && m.winnerId != null) { out[r][i] = m.winnerId; return }
    const id = Array.isArray(chosen) && Array.isArray(chosen[r]) ? chosen[r][i] : null
    if (entrants(rounds, out, r, i).some((t) => t?.id === id)) out[r][i] = id as number
  }))
  return out
}

/** Saved picks → picks that are possible in this bracket. */
export function sanitizeBracketPicks(raw: unknown, rounds: StageMatch[][]): BracketPicks {
  const out = emptyBracketPicks(rounds)
  if (!Array.isArray(raw)) return out
  rounds.forEach((round, r) => round.forEach((_, i) => {
    const id = Array.isArray(raw[r]) ? raw[r][i] : null
    if (entrants(rounds, out, r, i).some((t) => t?.id === id)) out[r][i] = id as number
  }))
  return out
}

export function scoreBracket(rounds: StageMatch[][], picks: BracketPicks): Record<Grade, number> {
  const out: Record<Grade, number> = { correct: 0, wrong: 0, pending: 0 }
  picks.forEach((round, r) => round.forEach((id) => { if (id != null) out[gradeRound(rounds, r, id)]++ }))
  return out
}

/** How many picks two brackets share. */
export const sharedPicks = (a: BracketPicks, b: BracketPicks) =>
  a.reduce((n, round, r) => n + round.filter((id, i) => id != null && b[r]?.[i] === id).length, 0)
