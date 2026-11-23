import { describe, expect, test } from 'bun:test'
import {
  grade, summarize, lastDays, latest, biggestUpsets, confidenceBucket, melbourneDay, isTier1Tier,
  type ResultRow, type Graded,
} from './reportStats'

const row = (o: Partial<ResultRow> = {}): ResultRow => ({
  match_id: 1, finished_at: '2026-11-20T10:00:00Z', league: 'L', serie: 'S', tier: 'b', bo: 3,
  forfeit: false, team_a_id: 10, team_a_name: 'A', team_b_name: 'B', score_a: 2, score_b: 0,
  winner_id: 10, replay_prob_a: null, prob_a: null, p_team_a_id: null, model_version: null, ...o,
})
const g = (o: Partial<ResultRow> = {}) => grade(row(o))!

describe('grade', () => {
  test('prefers the live pick, oriented to the result row', () => {
    // prediction stored with teams swapped: 0.7 for team 20 → 0.3 for team 10
    const x = g({ prob_a: 0.7, p_team_a_id: 20, replay_prob_a: 0.9 })
    expect(x.source).toBe('live')
    expect(x.probA).toBeCloseTo(0.3)
    expect(x.correct).toBe(false)
    expect(x.confidence).toBeCloseTo(0.7)
  })
  test('falls back to the replay pick', () => {
    const x = g({ replay_prob_a: 0.6 })
    expect(x.source).toBe('replay')
    expect(x.correct).toBe(true)
    expect(x.logLoss).toBeCloseTo(-Math.log(0.6))
  })
  test('ungradeable rows', () => {
    expect(grade(row())).toBeNull()                                   // no pick
    expect(grade(row({ replay_prob_a: 0.6, winner_id: null }))).toBeNull()
    expect(grade(row({ replay_prob_a: 0.6, finished_at: null }))).toBeNull()
  })
  test('tier 1 = S or A', () => {
    expect(isTier1Tier('s')).toBe(true)
    expect(isTier1Tier('a')).toBe(true)
    expect(isTier1Tier('b')).toBe(false)
    expect(isTier1Tier(null)).toBe(false)
  })
})

describe('summarize', () => {
  test('hits, expected hits and z', () => {
    const xs = [g({ replay_prob_a: 0.8 }), g({ replay_prob_a: 0.8, winner_id: 20 })]
    const s = summarize(xs)
    expect(s.n).toBe(2)
    expect(s.hits).toBe(1)
    expect(s.expectedHits).toBeCloseTo(1.6)
    expect(s.z).toBeCloseTo((1 - 1.6) / Math.sqrt(2 * 0.16))
  })
  test('empty', () => {
    const s = summarize([])
    expect(s.n).toBe(0)
    expect(Number.isNaN(s.hitRate)).toBe(true)
    expect(s.z).toBe(0)
  })
})

describe('windows', () => {
  const at = (iso: string): Graded => g({ replay_prob_a: 0.6, finished_at: iso })
  test('melbourneDay uses AEDT', () => {
    expect(melbourneDay('2026-11-15T13:30:00Z')).toBe('2026-11-16') // 00:30 AEDT
  })
  test('last 7 Melbourne days, today included', () => {
    const now = new Date('2026-11-23T02:00:00Z')                       // 23 Nov 1 pm AEDT
    const xs = [at('2026-11-16T13:30:00Z'), at('2026-11-16T12:30:00Z'), at('2026-11-23T01:00:00Z')]
    // 17 Nov 00:30 AEDT in, 16 Nov 23:30 AEDT out, today in
    expect(lastDays(xs, 7, now).map((x) => x.finishedAt)).toEqual([
      '2026-11-16T13:30:00.000Z', '2026-11-23T01:00:00.000Z',
    ])
  })
  test('latest + biggest upsets', () => {
    const a = g({ replay_prob_a: 0.9, winner_id: 20, finished_at: '2026-11-01T00:00:00Z' })
    const b = g({ replay_prob_a: 0.6, winner_id: 20, finished_at: '2026-11-02T00:00:00Z' })
    const c = g({ replay_prob_a: 0.7, finished_at: '2026-11-03T00:00:00Z' })
    expect(latest([a, b, c], 2)).toEqual([c, b])
    expect(biggestUpsets([b, c, a], 5)).toEqual([a, b])
  })
  test('confidence buckets', () => {
    expect(confidenceBucket(0.55)).toBe('50–60%')
    expect(confidenceBucket(0.6)).toBe('60–70%')
    expect(confidenceBucket(0.79)).toBe('70–80%')
    expect(confidenceBucket(0.8)).toBe('80%+')
  })
})
