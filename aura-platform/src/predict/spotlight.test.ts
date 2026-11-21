import { describe, expect, test } from 'bun:test'
import { pickFeatured } from './spotlight'

const now = Date.parse('2026-11-20T00:00:00Z')
const m = (id: string, at: string, probA: number | null, name = 'Round 1: A vs B', live: unknown = null) => ({
  matchId: id, name, scheduledAt: at, probA, live, teamA: { name: `A${id}` }, teamB: { name: `B${id}` },
})

describe('pickFeatured', () => {
  test('a scheduled grand final beats an earlier ordinary match', () => {
    const r = pickFeatured([m('1', '2026-11-21T00:00:00Z', 0.5), m('2', '2026-11-23T00:00:00Z', 0.5, 'Grand Final: X vs Y')], now)
    expect(r).toMatchObject({ reason: 'grand-final', match: { matchId: '2' } })
  })
  test('otherwise the soonest match that has not started', () => {
    const r = pickFeatured([m('3', '2026-11-22T00:00:00Z', 0.5), m('1', '2026-11-21T00:00:00Z', 0.5), m('0', '2026-11-19T00:00:00Z', 0.5)], now)
    expect(r).toMatchObject({ reason: 'next', match: { matchId: '1' } })
  })
  test('live matches are never featured', () => {
    expect(pickFeatured([m('1', '2026-11-21T00:00:00Z', 0.5, 'Grand Final: X vs Y', { scoreA: 1 })], now)).toBeNull()
  })
})
