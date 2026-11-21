// Offset experiments on the backtest (tune on TUNE, report CONFIRM).
// elo-v4 came from here (region offsets, k = 2). Currently: competition-level
// offsets on top of v4 — tried 2026-11-21 and rejected (worse on TUNE and CONFIRM).
//   bun src/predict/regionTune.ts [k]
import { walkForward, evaluate } from './backtest.js'
import { loadHistory } from './history.js'
import { V4_CONFIG } from './model.js'
import type { ModelConfig } from './elo.js'

const history = await loadHistory()
const fmt = (s: { logLoss: number; brier: number; acc: number; n: number }) =>
  `${s.logLoss.toFixed(4)}  ${s.brier.toFixed(4)}  ${(s.acc * 100).toFixed(1)}%`
const run = (cfg: ModelConfig) => evaluate(walkForward(history, cfg))
const base = run(V4_CONFIG)
console.log(`${''.padEnd(30)} TUNE logloss brier acc       | CONFIRM logloss brier acc | CONFIRM tier-1`)
const line = (label: string, e: ReturnType<typeof run>) =>
  console.log(`${label.padEnd(30)} ${fmt(e.tune)} | ${fmt(e.confirm)} | ${fmt(e.confirmTier1)}`)
line('v4 (live)', base)
const k = Number(process.argv[2] || 0)
const ks = k ? [k] : [2, 4, 8, 16]
for (const kk of ks) for (const share of [0.5]) line(`v4 + level k=${kk} share=${share}`, run({ ...V4_CONFIG, level: { k: kk, last: 20, share } }))
