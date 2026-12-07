import { describe, expect, test } from 'bun:test'
import type { StageMatch } from './bracketGraph'
import { predictPlayoffs } from './playoffOdds'
import type { PairOdds } from './swissOdds'

const team = (id: number) => ({ id, name: `T${id}`, logo: null })
const match = (id: number, ids: number[], prev: number[] = [], extra: Partial<StageMatch> = {}): StageMatch => ({
  id, name: `M${id}`, status: 'not_started', scheduledAt: null, endAt: null, bo: 3, winnerId: null, forfeit: false,
  prev: prev.map((matchId) => ({ type: 'winner' as const, matchId })), teams: ids.map(team), scores: {}, ...extra,
})
/** a beats b with the given Bo3 chance; every other pairing is 50/50 */
const oddsOf = (rows: [number, number, number, number?][]): PairOdds => {
  const out: PairOdds = {}
  for (const a of [1, 2, 3, 4]) for (const b of [1, 2, 3, 4]) if (a !== b) (out[a] ??= {})[b] = [0.5, 0.5, 0.5]
  for (const [a, b, p, p5] of rows) {
    out[a][b] = [p, p, p5 ?? p]
    out[b][a] = [1 - p, 1 - p, 1 - (p5 ?? p)]
  }
  return out
}
const bracket = () => [match(1, [1, 2]), match(2, [3, 4]), match(3, [], [1, 2], { bo: 5 })]

describe('predictPlayoffs', () => {
  test('title chances run through every possible opponent and add to 1', () => {
    const p = predictPlayoffs(bracket(), oddsOf([[1, 2, 0.8], [3, 4, 0.6], [1, 3, 0.7], [1, 4, 0.9]]))!
    const t1 = p.teams.find((t) => t.team.id === 1)!
    expect(t1.reach[0]).toBeCloseTo(0.8)
    expect(t1.reach[1]).toBeCloseTo(0.8 * (0.6 * 0.7 + 0.4 * 0.9))
    expect(p.teams.reduce((s, t) => s + t.reach[1], 0)).toBeCloseTo(1)
    expect(p.teams[0].team.id).toBe(1)
  })

  test('picks one consistent bracket', () => {
    const p = predictPlayoffs(bracket(), oddsOf([[1, 2, 0.8], [3, 4, 0.6], [1, 3, 0.7]]))!
    expect(p.picks.map((x) => [x.match.id, x.pick.id])).toEqual([[1, 1], [2, 3], [3, 1]])
    expect(p.expectedCorrect).toBeCloseTo(p.picks.reduce((s, x) => s + x.chance, 0))
  })

  test('uses the match length: a Bo5 final reads the Bo5 number', () => {
    const p = predictPlayoffs(bracket(), oddsOf([[1, 2, 1], [3, 4, 1], [1, 3, 0.4, 0.9]]))!
    expect(p.teams.find((t) => t.team.id === 1)!.reach[1]).toBeCloseTo(0.9)
  })

  test('leaves out a 3rd-place match', () => {
    const third = match(4, [], [], { prev: [{ type: 'loser', matchId: 1 }, { type: 'loser', matchId: 2 }] })
    const p = predictPlayoffs([...bracket(), third], oddsOf([]))!
    expect(p.picks.map((x) => x.match.id)).toEqual([1, 2, 3])
  })

  test('null for a double-elimination bracket or an undrawn one', () => {
    const lower = match(3, [], [], { prev: [{ type: 'loser', matchId: 1 }, { type: 'loser', matchId: 2 }] })
    const upper = match(4, [], [1, 2])
    expect(predictPlayoffs([match(1, [1, 2]), match(2, [3, 4]), lower, upper, match(5, [], [4, 3])], oddsOf([]))).toBeNull()
    expect(predictPlayoffs([match(1, []), match(2, [3, 4]), match(3, [], [1, 2])], oddsOf([]))).toBeNull()
  })
})
