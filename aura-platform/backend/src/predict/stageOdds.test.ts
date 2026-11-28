import { describe, expect, test } from 'bun:test'
import { coversTeams, pairOdds, replayStageOdds, servedOdds, stageStarted, type StoredOdds } from './stageOdds'
import { V2_CONFIG } from './elo'
import type { StageMatch } from './logic'
import type { PSMatch } from './pandascore'

const START = '2026-11-24T04:00:00Z'
const before = Date.parse(START) - 1000
const after = Date.parse(START) + 1000

const sm = (id: number, a: number, b: number, status = 'not_started', scheduledAt = START): StageMatch => ({
  id, name: 'Round 1: x', status, scheduledAt, endAt: null, bo: 1, winnerId: null, forfeit: false, prev: [],
  teams: [a, b].map((t) => ({ id: t, name: String(t), logo: null })), scores: {},
})

/** a finished Bo1 that `winner` took */
const played = (id: number, winner: number, loser: number, at: string) => ({
  id, name: '', status: 'finished', winner_id: winner, scheduled_at: at, begin_at: at, number_of_games: 1,
  opponents: [winner, loser].map((t) => ({ type: 'Team', opponent: { id: t, name: String(t) } })),
  games: [{ winner: { id: winner } }],
}) as unknown as PSMatch

describe('stage start', () => {
  test('by scheduled time, or as soon as a match is running', () => {
    expect(stageStarted([sm(1, 10, 20)], before)).toBe(false)
    expect(stageStarted([sm(1, 10, 20)], after)).toBe(true)
    expect(stageStarted([sm(1, 10, 20, 'running')], before)).toBe(true)
  })
})

describe('replayed pre-stage odds', () => {
  const stage = { tournamentId: 5, matches: [sm(100, 10, 20, 'finished')] }
  const history = [played(1, 10, 20, '2026-11-20T00:00:00Z')]

  test('results from the stage start onwards change nothing', () => {
    const clean = replayStageOdds(history, [stage], V2_CONFIG).get(5)!
    const later = [
      played(100, 20, 10, START), // the stage's own match
      played(101, 20, 10, '2026-11-25T00:00:00Z'),
    ]
    expect(replayStageOdds([...history, ...later], [stage], V2_CONFIG).get(5)).toEqual(clean)
    expect(clean['10']['20'][0]).toBeGreaterThan(0.5)
    expect(clean['20']['10'][0]).toBeCloseTo(1 - clean['10']['20'][0], 10)
  })

  test('no earlier history → no odds', () => {
    expect(replayStageOdds([], [stage], V2_CONFIG).has(5)).toBe(false)
  })
})

describe('served odds', () => {
  const odds = pairOdds(new Map(), new Map(), [10, 20], V2_CONFIG)
  const stored: StoredOdds = { odds, model: 'old', asOf: START }
  const current = () => ({ odds, model: 'new', asOf: START })
  const ms = [sm(1, 10, 20)]

  test('a started stage keeps its snapshot and never falls back to current ratings', () => {
    expect(servedOdds(stored, ms, current, after)).toMatchObject({ model: 'old', locked: true })
    expect(servedOdds(undefined, ms, current, after)).toBeNull()
  })

  test('before the start: snapshot if complete, else current', () => {
    expect(servedOdds(stored, ms, current, before)).toMatchObject({ model: 'old', locked: false })
    expect(servedOdds(undefined, ms, current, before)).toMatchObject({ model: 'new', locked: false })
    const grown = [...ms, sm(2, 30, 40)]
    expect(coversTeams(odds, [10, 20, 30])).toBe(false)
    expect(servedOdds(stored, grown, current, before)).toMatchObject({ model: 'new' })
  })
})
