import { describe, expect, test } from 'bun:test'
import { simulateChances, picksFromChances, expectedCorrect, preStage, stageFormats, rng, type PairOdds, type Chances } from './swissOdds'
import { pickedCount } from './pickemRules'
import type { StageMatch } from './bracketGraph'

const team = (id: number) => ({ id, name: `T${id}`, logo: null })
let nid = 1
const m = (round: number, a: number | null, b: number | null, bo = 1, winner: number | null = null): StageMatch => ({
  id: nid++, name: `Round ${round}: x`, status: winner ? 'finished' : 'not_started', scheduledAt: `2026-11-2${round}T00:00:${String(nid % 60).padStart(2, '0')}Z`,
  endAt: null, bo, winnerId: winner, forfeit: false, prev: [], teams: a && b ? [team(a), team(b)] : [], scores: {},
})
const stage = () => [...Array.from({ length: 8 }, (_, i) => m(1, i + 1, i + 9)), m(3, null, null, 3)]
/** team strength = 17 − id: lower id is better; P(a beats b) from the gap */
const odds: PairOdds = {}
for (let a = 1; a <= 16; a++) for (let b = 1; b <= 16; b++) if (a !== b) {
  const p = 1 / (1 + Math.pow(10, (a - b) / 8))
  ;(odds[a] ??= {})[b] = [p, p * p * (3 - 2 * p)]
}

test('rng is deterministic and in [0, 1)', () => {
  const a = rng(1), b = rng(1)
  const xs = Array.from({ length: 5 }, () => a())
  expect(xs).toEqual(Array.from({ length: 5 }, () => b()))
  expect(xs.every((x) => x >= 0 && x < 1)).toBe(true)
})

test('preStage drops results and later rounds', () => {
  const st = [m(1, 1, 9, 1, 1), m(2, 1, 2)]
  const p = preStage(st)
  expect(p).toHaveLength(1)
  expect(p[0]).toMatchObject({ status: 'not_started', winnerId: null })
})

test('stageFormats: Bo1 normally, Bo3 when it decides', () => {
  expect(stageFormats(stage())).toEqual({ normal: 1, decisive: 3 })
})

describe('simulateChances', () => {
  const ch = simulateChances(stage(), odds, 600, 3)
  test('probabilities per team are valid and add up across the stage', () => {
    for (const c of ch.values()) expect(c.p30 + c.pAdv + c.p03).toBeLessThanOrEqual(1 + 1e-9)
    const sum = (k: 'p30' | 'pAdv' | 'p03') => [...ch.values()].reduce((s, c) => s + c[k], 0)
    expect(sum('p30')).toBeCloseTo(2, 5)  // exactly two teams go 3–0 every run
    expect(sum('pAdv')).toBeCloseTo(6, 5)
    expect(sum('p03')).toBeCloseTo(2, 5)
  })
  test('the strongest team is likelier to go 3–0 than the weakest', () => {
    expect(ch.get(1)!.p30).toBeGreaterThan(ch.get(16)!.p30)
    expect(ch.get(16)!.p03).toBeGreaterThan(ch.get(1)!.p03)
  })
  test('results that came in later do not change the model (pre-stage only)', () => {
    const played = stage().map((x) => (x.name.startsWith('Round 1') ? { ...x, status: 'finished', winnerId: x.teams[1].id } : x))
    expect(simulateChances(played, odds, 600, 3)).toEqual(ch)
  })
  test('picks: 10 distinct teams, strong ones at 3–0, weak ones at 0–3', () => {
    const p = picksFromChances(ch)
    expect(pickedCount(p)).toBe(10)
    expect(new Set([...p['30'], ...p.adv, ...p['03']]).size).toBe(10)
    expect(Math.max(...(p['30'] as number[]))).toBeLessThan(Math.min(...(p['03'] as number[])))
  })
})

test('picks maximise expected correct picks — a team likelier to advance at 3–1/3–2 can still be the best 3–0 pick', () => {
  // team 1: 34% 3–0 but 50% 3–1/3–2; teams 2 and 3: decent 3–0 chances, weak otherwise
  const ch = new Map<number, Chances>()
  ch.set(1, { p30: 0.34, pAdv: 0.5, p03: 0 })
  ch.set(2, { p30: 0.3, pAdv: 0.1, p03: 0 })
  ch.set(3, { p30: 0.25, pAdv: 0.1, p03: 0 })
  for (let id = 4; id <= 16; id++) ch.set(id, { p30: 0.01, pAdv: 0.4, p03: 0.12 })
  const p = picksFromChances(ch)
  // optimal = no swap of any two picks raises the expected number correct
  const base = expectedCorrect(p, ch)
  const all = [...p['30'], ...p.adv, ...p['03']] as number[]
  for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) {
    const q = structuredClone(p)
    const flat = [...q['30'], ...q.adv, ...q['03']] as number[]
    ;[flat[a], flat[b]] = [flat[b], flat[a]]
    q['30'] = flat.slice(0, 2); q.adv = flat.slice(2, 8); q['03'] = flat.slice(8)
    expect(expectedCorrect(q, ch)).toBeLessThanOrEqual(base + 1e-9)
  }
})
