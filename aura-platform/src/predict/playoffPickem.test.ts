import { describe, expect, test } from 'bun:test'
import type { StageMatch } from './bracketGraph'
import { playoffRounds } from './playoffOdds'
import { choose, emptyBracketPicks, entrants, gradeRound, picksFromNames, sanitizeBracketPicks, scoreBracket, sharedPicks, simulate } from './playoffPickem'

const team = (id: number) => ({ id, name: `T${id}`, logo: null })
const match = (id: number, ids: number[], prev: number[] = [], extra: Partial<StageMatch> = {}): StageMatch => ({
  id, name: `M${id}`, status: 'not_started', scheduledAt: null, endAt: null, bo: 3, winnerId: null, forfeit: false,
  prev: prev.map((matchId) => ({ type: 'winner' as const, matchId })), teams: ids.map(team), scores: {}, ...extra,
})
// listed out of order on purpose: the rounds follow the links, not the list
const bracket = () => [match(2, [3, 4]), match(1, [1, 2]), match(3, [], [1, 2])]
const rounds = () => playoffRounds(bracket())!

describe('playoff picks', () => {
  test('rounds follow the bracket links', () => {
    expect(rounds().map((r) => r.map((m) => m.id))).toEqual([[1, 2], [3]])
  })

  test('picking fills the next match; changing a pick drops what depended on it', () => {
    let p = choose(choose(emptyBracketPicks(rounds()), 0, 0, 1), 0, 1, 3)
    expect(entrants(rounds(), p, 1, 0).map((t) => t?.id)).toEqual([1, 3])
    p = choose(p, 1, 0, 1)
    expect(choose(p, 0, 0, 2)).toEqual([[2, 3], [null]])
    expect(choose(p, 0, 1, 4)).toEqual([[1, 4], [1]])
    expect(choose(p, 1, 0, 1)).toEqual([[1, 3], [null]])
  })

  test('a real result overrides your choice and what followed from it', () => {
    const played = playoffRounds([match(1, [1, 2], [], { status: 'finished', winnerId: 2 }), match(2, [3, 4]), match(3, [], [1, 2])])!
    expect(simulate(played, [[1, 3], [1]])).toEqual([[2, 3], [null]])
    expect(simulate(played, [[1, 3], [3]])).toEqual([[2, 3], [3]])
    expect(simulate(rounds(), null)).toEqual([[null, null], [null]])
  })

  test('saved picks that are impossible are dropped', () => {
    expect(sanitizeBracketPicks([[1, 3], [2]], rounds())).toEqual([[1, 3], [null]])
    expect(sanitizeBracketPicks('junk', rounds())).toEqual([[null, null], [null]])
  })

  test('a pundit list in any order lines up with the bracket', () => {
    const ids: Record<string, number> = { a: 1, b: 2, c: 3, d: 4 }
    const out = picksFromNames(rounds(), [['d', 'a', 'b', 'nobody'], ['d']], (n) => ids[n])
    expect(out.picks).toEqual([[1, 4], [4]])
    expect(out.rejected).toEqual(['b', 'nobody'])
  })

  test('graded as results land; a knocked-out champion pick is wrong at once', () => {
    const played = playoffRounds([match(1, [1, 2], [], { status: 'finished', winnerId: 1 }), match(2, [3, 4]), match(3, [], [1, 2])])!
    expect(gradeRound(played, 0, 1)).toBe('correct')
    expect(gradeRound(played, 1, 1)).toBe('pending')
    expect(gradeRound(played, 1, 2)).toBe('wrong')
    expect(scoreBracket(played, [[1, 3], [2]])).toEqual({ correct: 1, wrong: 1, pending: 1 })
  })

  test('shared picks are counted match by match', () => {
    expect(sharedPicks([[1, 3], [1]], [[1, 4], [1]])).toBe(2)
  })
})
