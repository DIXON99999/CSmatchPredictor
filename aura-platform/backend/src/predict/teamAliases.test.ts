import { describe, expect, test } from 'bun:test'
import { canonicalId, canonicalMatch, withCanonicalIds, TEAM_ALIASES } from './teamAliases'
import { explainPrediction, modelProb, pairKey, type H2HMap } from './logic'
import { applyMatch, V2_CONFIG, type Ratings } from './elo'
import type { PSMatch } from './pandascore'
import { teamIdByName } from './creatorPicks'

const map = new Map([[1, 2], [2, 3], [10, 11]])
const match = (a: number, b: number, w: number): PSMatch => ({
  id: 1, name: 'x', scheduled_at: '2026-01-01T00:00:00Z', begin_at: null, status: 'finished', winner_id: w, number_of_games: 1,
  opponents: [{ type: 'Team', opponent: { id: a, name: `T${a}` } }, { type: 'Team', opponent: { id: b, name: `T${b}` } }],
  results: [{ team_id: a, score: a === w ? 1 : 0 }, { team_id: b, score: b === w ? 1 : 0 }],
  games: [{ position: 1, finished: true, winner: { id: w } }],
})

describe('team aliases', () => {
  test('follows rename chains and leaves other ids alone', () => {
    expect(canonicalId(1, map)).toBe(3)
    expect(canonicalId(5, map)).toBe(5)
  })

  test('rewrites every team id in a match (opponents, winner, results, map winners)', () => {
    const m = canonicalMatch(match(10, 5, 10), map)
    expect(m.opponents.map((o) => o.opponent!.id)).toEqual([11, 5])
    expect(m.winner_id).toBe(11)
    expect(m.results!.map((r) => r.team_id)).toEqual([11, 5])
    expect(m.games![0].winner!.id).toBe(11)
    expect(m.opponents[0].opponent!.name).toBe('T10') // the old name stays on old matches
  })

  test('untouched matches are returned as-is', () => {
    const m = match(4, 5, 4)
    expect(canonicalMatch(m, map)).toBe(m)
  })

  test('history played under the old id rates the new id', () => {
    const r: Ratings = new Map()
    applyMatch(r, canonicalMatch(match(10, 5, 10), map), V2_CONFIG)
    expect(r.get(11)!.games).toBe(1)
    expect(r.has(10)).toBe(false)
  })

  test('a match listed under an old id is priced with the current rating and h2h', () => {
    const { from, to } = TEAM_ALIASES.find((a) => a.note.startsWith('1WIN'))!
    const r: Ratings = new Map([[to, { elo: 1800, formElo: 1800, games: 50, name: 'new' }]])
    const h2h: H2HMap = new Map([[pairKey(to, 5), { loId: 5, hiId: to, loWins: 0, hiWins: 6 }]])
    const old = modelProb(r, h2h, match(from, 5, from), V2_CONFIG)!
    const cur = modelProb(r, h2h, match(to, 5, to), V2_CONFIG)!
    expect(old.probA).toBe(cur.probA)
    expect(old.teamA).toMatchObject({ id: from, elo: 1800, games: 50 }) // keeps the listed id
    expect(explainPrediction(r, h2h, match(from, 5, from), V2_CONFIG)!.finalProbA).toBe(cur.probA)
  })

  test('lookup ids include the current ones', () => {
    expect(withCanonicalIds([1, 5], map)).toEqual([1, 3, 5])
  })

  test('a creator pick finds a renamed team under either name', () => {
    const teams = [{ id: 1, name: 'BB Team' }, { id: 2, name: 'THE ONE' }]
    expect(teamIdByName(teams, 'BetBoom Team')).toBe(1)
    expect(teamIdByName(teams, '1win')).toBe(2)
    expect(teamIdByName(teams, 'BB Team')).toBe(1)
    expect(teamIdByName(teams, 'Spirit')).toBeUndefined()
  })

  test('the shipped list has no duplicate sources or self-references', () => {
    expect(new Set(TEAM_ALIASES.map((a) => a.from)).size).toBe(TEAM_ALIASES.length)
    expect(TEAM_ALIASES.every((a) => a.from !== a.to)).toBe(true)
  })
})
