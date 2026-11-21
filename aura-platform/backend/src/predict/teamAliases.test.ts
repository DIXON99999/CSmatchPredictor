import { describe, expect, test } from 'bun:test'
import { canonicalId, canonicalMatch, TEAM_ALIASES } from './teamAliases'
import { applyMatch, V2_CONFIG, type Ratings } from './elo'
import type { PSMatch } from './pandascore'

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

  test('the shipped list has no duplicate sources or self-references', () => {
    expect(new Set(TEAM_ALIASES.map((a) => a.from)).size).toBe(TEAM_ALIASES.length)
    expect(TEAM_ALIASES.every((a) => a.from !== a.to)).toBe(true)
  })
})
