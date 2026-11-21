// Region offsets on top of elo-v3: tune K on the TUNE window, report CONFIRM.
//   bun src/predict/regionTune.ts
import { walkForward, evaluate } from './backtest.js'
import { loadHistory } from './history.js'
import { V3_CONFIG } from './model.js'
import type { ModelConfig } from './elo.js'

const history = await loadHistory()
const fmt = (s: { logLoss: number; brier: number; acc: number; n: number }) =>
  `${s.logLoss.toFixed(4)}  ${s.brier.toFixed(4)}  ${(s.acc * 100).toFixed(1)}%`
const run = (cfg: ModelConfig) => evaluate(walkForward(history, cfg))
const base = run(V3_CONFIG)
console.log(`${''.padEnd(22)} TUNE logloss brier acc       | CONFIRM logloss brier acc | CONFIRM tier-1`)
const line = (label: string, e: ReturnType<typeof run>) =>
  console.log(`${label.padEnd(22)} ${fmt(e.tune)} | ${fmt(e.confirm)} | ${fmt(e.confirmTier1)}`)
line('v3 (live)', base)
for (const k of [1, 1.5, 2, 3]) line(`v3 + region k=${k}`, run({ ...V3_CONFIG, region: { k } }))
