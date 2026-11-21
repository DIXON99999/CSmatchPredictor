import { describe, expect, test } from 'bun:test'
import { applyMatch, predict, regionOf, regionOffsets, regionAdj, type Ratings } from './elo'
import { V3_CONFIG, V4_CONFIG } from './model'
import type { PSMatch } from './pandascore'

let nid = 1
const match = (a: number, b: number, w: number, region: string): PSMatch => ({
  id: nid++, name: 'x', scheduled_at: '2026-01-01T00:00:00Z', begin_at: null, status: 'finished', winner_id: w, number_of_games: 1,
  tournament: { region, tier: 'c' },
  opponents: [{ type: 'Team', opponent: { id: a, name: `T${a}` } }, { type: 'Team', opponent: { id: b, name: `T${b}` } }],
  games: [{ position: 1, finished: true, winner: { id: w } }],
})
const upcoming = (a: number, b: number) => ({ ...match(a, b, a, 'WEU'), status: 'not_started', winner_id: null, games: [] }) as PSMatch

describe('region strength (elo-v4)', () => {
  test('WEU and EEU are one pool', () => {
    expect(regionOf('WEU')).toBe('EU')
    expect(regionOf('EEU')).toBe('EU')
    expect(regionOf('NA')).toBe('NA')
    expect(regionOf(null)).toBeNull()
  })

  test('a team takes the region it plays in most', () => {
    const r: Ratings = new Map()
    applyMatch(r, match(1, 2, 1, 'NA'), V4_CONFIG)
    applyMatch(r, match(1, 3, 1, 'NA'), V4_CONFIG)
    applyMatch(r, match(1, 4, 1, 'WEU'), V4_CONFIG)
    expect(r.get(1)!.region).toBe('NA')
  })

  test('matches inside a region never move its offset', () => {
    const r: Ratings = new Map()
    for (let i = 0; i < 20; i++) applyMatch(r, match(1, 2, i % 3 ? 1 : 2, 'SA'), V4_CONFIG)
    expect(regionOffsets(r).get('SA') ?? 0).toBe(0)
  })

  test('cross-region results move both offsets, equal and opposite', () => {
    const r: Ratings = new Map()
    applyMatch(r, match(1, 2, 1, 'NA'), V4_CONFIG)
    applyMatch(r, match(1, 2, 2, 'NA'), V4_CONFIG) // 1, 2 → NA
    applyMatch(r, match(3, 4, 3, 'WEU'), V4_CONFIG)
    applyMatch(r, match(3, 4, 4, 'WEU'), V4_CONFIG) // 3, 4 → EU
    applyMatch(r, match(3, 1, 3, 'ASIA'), V4_CONFIG) // EU team beats NA team at a neutral event
    const o = regionOffsets(r)
    expect(o.get('EU')!).toBeGreaterThan(0)
    expect(o.get('NA')!).toBeCloseTo(-o.get('EU')!, 10)
    // NA's other team inherits the drop without having played
    expect(regionAdj(r, r.get(2)!, V4_CONFIG)).toBeCloseTo(o.get('NA')!, 10)
  })

  test('saved snapshot is used once ratings come back from the database', () => {
    const r: Ratings = new Map([
      [1, { elo: 1600, formElo: 1600, games: 30, name: 'A', region: 'NA', regionOff: -50 }],
      [2, { elo: 1600, formElo: 1600, games: 30, name: 'B', region: 'EU', regionOff: 20 }],
    ])
    const p = predict(r, upcoming(1, 2), V4_CONFIG)!
    expect(p.teamA.elo).toBe(1550)
    expect(p.teamB.elo).toBe(1620)
    expect(p.probA).toBeLessThan(0.5)
    expect(predict(r, upcoming(1, 2), V3_CONFIG)!.probA).toBeCloseTo(0.5, 10) // v3 ignores regions
  })
})
