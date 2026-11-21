import { describe, expect, test } from 'bun:test'
import {
  emptyPicks, place, unpick, locate, pickedCount, unpicked, sanitize, swissRecords, grade, score, isLocked, lockTime,
} from './pickemRules'
import type { StageMatch } from './bracketGraph'

const team = (id: number) => ({ id, name: `T${id}`, logo: null })
const match = (id: number, a: number, b: number, winner: number | null, status = winner ? 'finished' : 'not_started', at = '2026-11-24T04:00:00Z'): StageMatch => ({
  id, name: `Round 1: T${a} vs T${b}`, status, scheduledAt: at, endAt: null, bo: 1,
  winnerId: winner, forfeit: false, prev: [], teams: [team(a), team(b)], scores: {},
})

describe('placing picks', () => {
  test('from the pool into an empty slot', () => {
    const p = place(emptyPicks(), 7, '30', 0)
    expect(p['30']).toEqual([7, null])
    expect(locate(p, 7)).toEqual({ zone: '30', idx: 0 })
    expect(pickedCount(p)).toBe(1)
  })

  test('moving a picked team leaves its old slot empty', () => {
    const p = place(place(emptyPicks(), 7, '30', 0), 7, 'adv', 3)
    expect(p['30']).toEqual([null, null])
    expect(p.adv[3]).toBe(7)
  })

  test('dropping onto a filled slot swaps the two teams', () => {
    let p = place(emptyPicks(), 1, '30', 0)
    p = place(p, 2, '03', 1)
    p = place(p, 2, '30', 0)
    expect(p['30'][0]).toBe(2)
    expect(p['03'][1]).toBe(1)
  })

  test('a pool team dropped on a filled slot sends the occupant back to the pool', () => {
    const p = place(place(emptyPicks(), 1, 'adv', 0), 9, 'adv', 0)
    expect(p.adv[0]).toBe(9)
    expect(locate(p, 1)).toBeNull()
  })

  test('does not mutate the input; out-of-range slot is a no-op', () => {
    const p = emptyPicks()
    place(p, 1, '30', 0)
    expect(p['30']).toEqual([null, null])
    expect(place(p, 1, '30', 5)).toBe(p)
  })

  test('unpick and unpicked', () => {
    const p = unpick(place(emptyPicks(), 1, '03', 0), 1)
    expect(pickedCount(p)).toBe(0)
    expect(unpicked([team(1), team(2)], place(emptyPicks(), 2, 'adv', 0)).map((t) => t.id)).toEqual([1])
  })
})

describe('sanitize saved picks', () => {
  test('drops unknown teams, duplicates and bad shapes', () => {
    const p = sanitize({ '30': [1, 99], adv: [1, 2, 'x'], '03': 'nope' }, [1, 2, 3])
    expect(p['30']).toEqual([1, null])
    expect(p.adv).toEqual([null, 2, null, null, null, null])
    expect(p['03']).toEqual([null, null])
  })
  test('garbage → empty', () => expect(pickedCount(sanitize('junk', [1]))).toBe(0))
})

describe('grading', () => {
  test('3–0 pick: wrong at the first loss, right at three straight wins', () => {
    expect(grade('30', { w: 2, l: 0 })).toBe('pending')
    expect(grade('30', { w: 1, l: 1 })).toBe('wrong')
    expect(grade('30', { w: 3, l: 0 })).toBe('correct')
  })
  test('0–3 pick mirrors it', () => {
    expect(grade('03', undefined)).toBe('pending')
    expect(grade('03', { w: 1, l: 0 })).toBe('wrong')
    expect(grade('03', { w: 0, l: 3 })).toBe('correct')
  })
  test('advance pick: 3–1 / 3–2 right; 3–0 or elimination wrong', () => {
    expect(grade('adv', { w: 3, l: 1 })).toBe('correct')
    expect(grade('adv', { w: 3, l: 2 })).toBe('correct')
    expect(grade('adv', { w: 3, l: 0 })).toBe('wrong')
    expect(grade('adv', { w: 2, l: 3 })).toBe('wrong')
    expect(grade('adv', { w: 2, l: 2 })).toBe('pending')
  })

  test('records come from finished matches only', () => {
    const rec = swissRecords([match(1, 1, 2, 1), match(2, 1, 3, 3), match(3, 2, 4, null)])
    expect(rec.get(1)).toEqual({ w: 1, l: 1 })
    expect(rec.get(2)).toEqual({ w: 0, l: 1 })
    expect(rec.get(3)).toEqual({ w: 1, l: 0 })
    expect(rec.has(4)).toBe(false)
  })

  test('score tallies the placed picks', () => {
    let p = place(emptyPicks(), 1, '30', 0) // 1 lost → wrong
    p = place(p, 3, '30', 1)                 // 3 is 1–0 → pending
    p = place(p, 2, '03', 0)                 // 2 beat 1 → wrong
    const rec = swissRecords([match(1, 1, 2, 2), match(2, 3, 4, 3)])
    expect(rec.get(2)).toEqual({ w: 1, l: 0 })
    expect(score(p, rec)).toEqual({ correct: 0, wrong: 2, pending: 1 })
  })
})

describe('locking', () => {
  const now = Date.parse('2026-11-23T00:00:00Z')
  test('open before the first scheduled match', () => {
    expect(isLocked([match(1, 1, 2, null)], now)).toBe(false)
    expect(lockTime([match(1, 1, 2, null, 'not_started', '2026-11-25T00:00:00Z'), match(2, 3, 4, null)])).toBe('2026-11-24T04:00:00Z')
  })
  test('locked once a match is running or its start time has passed', () => {
    expect(isLocked([match(1, 1, 2, null, 'running')], now)).toBe(true)
    expect(isLocked([match(1, 1, 2, null, 'not_started', '2026-11-22T00:00:00Z')], now)).toBe(true)
  })
})
