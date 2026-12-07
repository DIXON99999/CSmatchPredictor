// The model's playoff Pick'em (pure): from the pre-playoff pairing odds, every
// team's chance of getting through each round of a single-elimination bracket,
// and the bracket expected to get the most picks right. Results are never read
// here, so the picks don't move once matches are played.
import { bracketTree, type BracketNode } from '../../backend/src/predict/playoffBracket'
import type { BTeam, StageMatch } from './bracketGraph'
import type { PairOdds } from './swissOdds'

export { playoffRounds } from '../../backend/src/predict/playoffBracket'

export interface PlayoffPick {
  match: StageMatch
  /** 0 = first round (quarterfinals), the final is the highest */
  round: number
  pick: BTeam
  /** chance the picked team really wins this match (incl. getting there) */
  chance: number
}
export interface TeamRun {
  team: BTeam
  /** reach[r] = chance of winning the round-r match */
  reach: number[]
}
export interface PlayoffPrediction {
  rounds: number
  picks: PlayoffPick[]
  /** best title chance first */
  teams: TeamRun[]
  expectedCorrect: number
}

/** P(a beats b) over the match's length. */
function winProb(odds: PairOdds, a: number, b: number, bo: number | null): number {
  const o = odds[String(a)]?.[String(b)]
  if (!o) return 0.5
  const n = bo ?? 3
  return n >= 5 ? (o[2] ?? o[1]) : n >= 3 ? o[1] : o[0]
}

interface Solved {
  /** chance each team wins this node's match */
  wins: Map<number, number>
  /** most expected correct picks in this subtree with that team winning it */
  best: Map<number, number>
  /** the sub-bracket that gets `best` */
  picks: Map<number, PlayoffPick[]>
}

export function predictPlayoffs(matches: StageMatch[], odds: PairOdds): PlayoffPrediction | null {
  const root = bracketTree(matches)
  if (!root) return null
  const teams = new Map<number, BTeam>()
  const reach = new Map<number, number[]>()
  const rounds = root.round + 1
  const top = (s: Solved) => [...s.best.keys()].reduce((a, b) => (s.best.get(b)! > s.best.get(a)! ? b : a))

  const solve = (n: BracketNode<StageMatch>): Solved => {
    const kids = n.kids.map(solve)
    // who can be on each side: the two drawn teams, or the feeder's winners
    const sides: Map<number, number>[] = kids.length
      ? kids.map((k) => k.wins)
      : n.m.teams.map((t) => new Map([[t.id, 1]]))
    if (!kids.length) for (const t of n.m.teams) teams.set(t.id, t)

    const wins = new Map<number, number>()
    for (const [a, pa] of sides[0]) for (const [b, pb] of sides[1]) {
      const p = winProb(odds, a, b, n.m.bo)
      wins.set(a, (wins.get(a) ?? 0) + pa * pb * p)
      wins.set(b, (wins.get(b) ?? 0) + pa * pb * (1 - p))
    }

    const best = new Map<number, number>()
    const picks = new Map<number, PlayoffPick[]>()
    for (const [id, chance] of wins) {
      const r = reach.get(id) ?? Array(rounds).fill(0)
      r[n.round] = chance
      reach.set(id, r)
      let total = chance
      let sub: PlayoffPick[] = []
      for (const k of kids) {
        const winner = k.wins.has(id) ? id : top(k)
        total += k.best.get(winner)!
        sub = sub.concat(k.picks.get(winner)!)
      }
      best.set(id, total)
      picks.set(id, [...sub, { match: n.m, round: n.round, pick: teams.get(id)!, chance }])
    }
    return { wins, best, picks }
  }

  const s = solve(root)
  const champion = top(s)
  return {
    rounds,
    // a stable sort: each round stays in drawn order
    picks: s.picks.get(champion)!.sort((a, b) => a.round - b.round),
    teams: [...teams.values()]
      .map((team) => ({ team, reach: reach.get(team.id)! }))
      .sort((a, b) => b.reach[rounds - 1] - a.reach[rounds - 1]),
    expectedCorrect: s.best.get(champion)!,
  }
}
