import { describe, expect, test } from 'bun:test'
import { CURRENT_MODEL, MODELS, V3_CONFIG, V4_CONFIG, V5_CONFIG } from './model'
import { V2_CONFIG, temperSeries } from './elo'

describe('model registry', () => {
  test('current model is the newest version', () => {
    expect(CURRENT_MODEL).toBe(MODELS.at(-1)!)
    expect(CURRENT_MODEL.version).toBe('elo-v5')
  })

  test('version names are unique (they key live results by model_version)', () => {
    expect(new Set(MODELS.map((m) => m.version)).size).toBe(MODELS.length)
  })

  test('v3 differs from v2 only by provisional K', () => {
    const { provisional, ...rest3 } = V3_CONFIG
    const { provisional: p2, ...rest2 } = V2_CONFIG
    expect(rest3).toEqual(rest2)
    expect(p2).toBeNull()
    expect(provisional).toEqual({ games: 10, mult: 2.5 })
  })

  test('v4 differs from v3 only by region offsets', () => {
    const { region, ...rest4 } = V4_CONFIG
    expect(rest4).toEqual(V3_CONFIG)
    expect(region).toEqual({ k: 2 })
  })

  test('v5 differs from v4 only by the series shrink', () => {
    const { series, ...rest5 } = V5_CONFIG
    expect(rest5).toEqual(V4_CONFIG)
    expect(series).toEqual({ shrink: 0.75 })
  })

  test('the shrink pulls best-of-3+ toward 50%, evenly from both sides', () => {
    expect(temperSeries(0.8, 1, V5_CONFIG)).toBe(0.8)
    expect(temperSeries(0.8, 3, V4_CONFIG)).toBe(0.8)
    const p = temperSeries(0.8, 3, V5_CONFIG)
    expect(p).toBeCloseTo(0.7388, 4)
    expect(temperSeries(0.8, 5, V5_CONFIG)).toBe(p)
    expect(temperSeries(0.2, 3, V5_CONFIG)).toBeCloseTo(1 - p, 12)
    expect(temperSeries(0.5, 3, V5_CONFIG)).toBeCloseTo(0.5, 12)
  })

  test('each shipped version improved on the one before (backtest log-loss)', () => {
    for (let i = 1; i < MODELS.length; i++) {
      expect(MODELS[i].backtest.logLoss).toBeLessThan(MODELS[i - 1].backtest.logLoss)
    }
  })
})
