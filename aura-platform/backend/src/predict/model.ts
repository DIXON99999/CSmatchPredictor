// Model registry: every model version the site has shipped, its config, and
// its walk-forward backtest scores (from `bun src/predict/backtest.ts` on the
// CONFIRM window — the most recent 25% of ~18k cached matches, never used for
// tuning). CURRENT_MODEL is what ingest uses for new predictions.
import { V2_CONFIG, type ModelConfig } from './elo.js'

export interface Backtest {
  logLoss: number
  brier: number
  accuracy: number
  n: number
  tier1Accuracy: number
  tier1N: number
}

export interface ModelInfo {
  version: string
  summary: string
  config: ModelConfig
  backtest: Backtest
}

/** v3 = v2 + provisional K: a team's first 10 matches move its rating 2.5× as
 *  fast, so new teams / reshuffled rosters reach their true level sooner.
 *  Tried and rejected (no reliable gain): tier-weighted K, inactivity shrink,
 *  LAN rating, rating scale, base K, stronger head-to-head. */
export const V3_CONFIG: ModelConfig = { ...V2_CONFIG, provisional: { games: 10, mult: 2.5 } }

/** v4 = v3 + region strength offsets (k = 2 per cross-region map). Teams that
 *  mostly play in an isolated pool (NA, SA, …) were rated as if their pool were
 *  as strong as Europe's: vs European teams the model gave them ~43% and they
 *  won ~31%. One learned offset per region, updated only by cross-region maps. */
export const V4_CONFIG: ModelConfig = { ...V3_CONFIG, region: { k: 2 } }

/** v5 = v4 + less confident best-of-3 / best-of-5 odds (log-odds × 0.75, before
 *  head-to-head). Compounding map odds as if maps were independent overrated
 *  favourites: tier-1 picks of 80%+ won 70% of the time. Best-of-1 was fine. */
export const V5_CONFIG: ModelConfig = { ...V4_CONFIG, series: { shrink: 0.75 } }

export const MODELS: ModelInfo[] = [
  {
    version: 'map-elo-h2h-v2',
    summary: 'Map-level Elo + head-to-head',
    config: V2_CONFIG,
    backtest: { logLoss: 0.6388, brier: 0.2243, accuracy: 0.630, n: 3674, tier1Accuracy: 0.620, tier1N: 245 },
  },
  {
    version: 'elo-v3',
    summary: 'v2 + fast-converging ratings for new teams',
    config: V3_CONFIG,
    backtest: { logLoss: 0.6349, brier: 0.2226, accuracy: 0.642, n: 3674, tier1Accuracy: 0.641, tier1N: 245 },
  },
  {
    version: 'elo-v4',
    summary: 'v3 + region strength (fixes overrated non-European pools)',
    config: V4_CONFIG,
    backtest: { logLoss: 0.6323, brier: 0.2214, accuracy: 0.647, n: 3674, tier1Accuracy: 0.641, tier1N: 245 },
  },
  {
    version: 'elo-v5',
    summary: 'v4 + less overconfident best-of-3 and best-of-5 odds',
    config: V5_CONFIG,
    backtest: { logLoss: 0.6299, brier: 0.2205, accuracy: 0.648, n: 3674, tier1Accuracy: 0.645, tier1N: 245 },
  },
]

export const CURRENT_MODEL: ModelInfo = MODELS[MODELS.length - 1]
