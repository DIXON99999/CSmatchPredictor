import { describe, expect, test } from 'bun:test'
import { roundOf, swissState, pairPool, picksFrom, simKey, STAGE_MATCHES } from './swissPools'
import type { StageMatch } from './bracketGraph'

const team = (id: number) => ({ id, name: `T${id}`, logo: null })
let nextId = 1
const m = (round: number, a: number | null, b: number | null, winner: number | null = null): StageMatch => ({
  id: nextId++, name: `Round ${round}: x vs y`, status: winner ? 'finished' : 'not_started',
  scheduledAt: `2026-11-2${round}T${String(nextId % 24).padStart(2, '0')}:00:00Z`, endAt: null, bo: 1, winnerId: winner, forfeit: false,
  prev: [], teams: a && b ? [team(a), team(b)] : [], scores: winner && a && b ? { [winner]: 1, [winner === a ? b : a]: 0 } : {},
})
/** A Major stage before it starts: 8 round-1 matches (1v9, 2v10 …), later rounds undrawn. */
const freshStage = () => [
  ...Array.from({ length: 8 }, (_, i) => m(1, i + 1, i + 9)),
  ...Array.from({ length: 8 }, () => m(2, null, null)),
]

test('roundOf', () => {
  expect(roundOf('Round 3: FaZe vs NIP')).toBe(3)
  expect(roundOf('round 12: TBD vs TBD')).toBe(12)
  expect(roundOf('Grand Final: A vs B')).toBeNull()
})

describe('real results', () => {
  test('round-1 matches sit in 0-0; nothing is simulated without picks', () => {
    const s = swissState(freshStage())
    expect(s.pools.get('0-0')).toHaveLength(8)
    expect(s.pools.size).toBe(1)
    expect(s.decided).toBe(0)
  })

  test('later real rounds land in the pool of the record going into them', () => {
    const s = swissState([
      m(1, 1, 2, 1), m(1, 3, 4, 3), m(1, 5, 6, 6), m(1, 7, 8, 8),
      m(2, 1, 3, 1), m(2, 2, 4),
    ])
    expect(s.pools.get('1-0')![0].a.id).toBe(1)
    expect(s.pools.get('0-1')![0].a.id).toBe(2)
    expect(s.records.get(1)).toEqual({ w: 2, l: 0 })
  })

  test('three wins / losses land in a final box, flagged as real', () => {
    const s = swissState([m(1, 1, 2, 1), m(2, 1, 3, 1), m(3, 1, 4, 1)])
    expect(s.finals.get('3-0')).toEqual([{ team: team(1), sim: false }])
  })

  test('matches without a round number are ignored', () => {
    const x = m(1, 1, 2, 1)
    x.name = 'Showmatch: A vs B'
    expect(swissState([x]).pools.size).toBe(0)
  })
})

describe('simulator', () => {
  test('picking winners for round 1 pairs round 2 by record', () => {
    const st = freshStage()
    const picks: Record<string, number> = {}
    st.filter((x) => x.teams.length).forEach((x) => { picks[`m${x.id}`] = x.teams[0].id }) // seeds 1–8 win
    const s = swissState(st, picks)
    expect(s.pools.get('1-0')!.every((x) => x.simulated && x.a.id <= 8 && x.b.id <= 8)).toBe(true)
    expect(s.pools.get('0-1')).toHaveLength(4)
    // equal Buchholz → seeds decide: top seed meets the lowest seed in the pool
    expect(s.pools.get('1-0')![0]).toMatchObject({ a: { id: 1 }, b: { id: 8 } })
  })

  test('the next round waits until every match of the current one is decided', () => {
    const st = freshStage()
    const picks = { [`m${st[0].id}`]: st[0].teams[0].id }
    const s = swissState(st, picks)
    expect(s.decided).toBe(1)
    expect(s.pools.has('1-0')).toBe(false)
  })

  test('a whole stage simulated: 33 matches, the right number in every final box', () => {
    const st = freshStage()
    const picks: Record<string, number> = {}
    for (let i = 0; i < 6; i++) {
      // lower team id always wins — keep picking until nothing is left undecided
      for (const x of [...swissState(st, picks).pools.values()].flat())
        if (x.winnerId == null) picks[x.key] = Math.min(x.a.id, x.b.id)
    }
    const s = swissState(st, picks)
    expect(s.total).toBe(STAGE_MATCHES)
    expect(s.decided).toBe(STAGE_MATCHES)
    const sizes = Object.fromEntries([...s.finals].map(([k, v]) => [k, v.length]))
    expect(sizes).toEqual({ '3-0': 2, '3-1': 3, '3-2': 3, '2-3': 3, '1-3': 3, '0-3': 2 })
    expect([...s.finals.values()].flat().every((f) => f.sim)).toBe(true)
    const p = picksFrom(s)
    expect(p['30'].every((x) => x != null) && p.adv.every((x) => x != null) && p['03'].every((x) => x != null)).toBe(true)
    // no rematches anywhere
    const pairs = [...s.pools.values()].flat().map((x) => simKey(0, x.a.id, x.b.id))
    expect(new Set(pairs).size).toBe(pairs.length)
  })

  test('a real result overrides the pick for that match', () => {
    const st = freshStage()
    const first = st[0]
    const s0 = swissState(st, { [`m${first.id}`]: first.teams[0].id })
    expect(s0.pools.get('0-0')![0]).toMatchObject({ picked: true, winnerId: first.teams[0].id })
    first.status = 'finished'; first.winnerId = first.teams[1].id
    const s1 = swissState(st, { [`m${first.id}`]: first.teams[0].id })
    expect(s1.pools.get('0-0')![0]).toMatchObject({ picked: false, winnerId: first.teams[1].id })
  })

  test('picks naming a team not in the match are ignored', () => {
    const st = freshStage()
    expect(swissState(st, { [`m${st[0].id}`]: 999 }).decided).toBe(0)
  })
})

describe('pairPool', () => {
  test('highest Buchholz meets lowest, avoiding a rematch', () => {
    const bh: Record<number, number> = { 1: 3, 2: 2, 3: 1, 4: 0 }
    const pairs = pairPool([1, 2, 3, 4], (id) => bh[id], (id) => id, (a, b) => (a === 1 && b === 4) || (a === 4 && b === 1))
    expect(pairs).toEqual([[1, 3], [2, 4]])
  })
})
