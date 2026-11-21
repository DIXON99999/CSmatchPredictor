// Analysis: is the model biased between teams that mostly play top events and
// teams that mostly play lower tiers? Walk-forward with a given model version;
// a team is "top" when at least half of its last 20 matches were tier S/A.
// For top-vs-lower matches, compare the model's average P(top team wins) with
// how often it did.
//   bun src/predict/tierCheck.ts [model-version]
import { applyMatch, type Ratings } from './elo.js'
import { modelProb, recordH2H, isScorable, isTier1, type H2HMap } from './logic.js'
import { MODELS } from './model.js'
import { loadHistory } from './history.js'

const LAST = 20
const history = await loadHistory()
const model = MODELS.find((x) => x.version === (process.argv[2] || MODELS.at(-1)!.version))!
console.log(`model: ${model.version}`)
const r: Ratings = new Map()
const h2h: H2HMap = new Map()
const recent = new Map<number, boolean[]>() // last LAST matches: was it tier S/A
const isTop = (id: number) => {
  const xs = recent.get(id)
  return xs && xs.length >= 10 ? xs.filter(Boolean).length / xs.length >= 0.5 : null
}
type Row = { i: number; p: number; y: number; event: boolean }
const rows: Row[] = []
let i = 0
for (const m of history) {
  if (!isScorable(m)) continue
  const [a, b] = m.opponents.map((o) => o.opponent!.id!)
  const p = modelProb(r, h2h, m, model.config)!
  const ta = isTop(a), tb = isTop(b)
  if (ta != null && tb != null && ta !== tb && Math.min(p.teamA.games, p.teamB.games) >= 5) {
    const topIsA = ta
    rows.push({ i, p: topIsA ? p.probA : 1 - p.probA, y: m.winner_id === (topIsA ? a : b) ? 1 : 0, event: isTier1(m) })
  }
  i++
  applyMatch(r, m, model.config)
  recordH2H(h2h, m)
  for (const id of [a, b]) recent.set(id, [...(recent.get(id) || []), isTier1(m)].slice(-LAST))
}
const show = (label: string, xs: Row[]) => {
  if (!xs.length) return console.log(`${label.padEnd(30)} n=0`)
  const pred = xs.reduce((s, x) => s + x.p, 0) / xs.length
  const act = xs.reduce((s, x) => s + x.y, 0) / xs.length
  const se = Math.sqrt(act * (1 - act) / xs.length)
  console.log(`${label.padEnd(30)} n=${String(xs.length).padStart(4)}  model ${(pred * 100).toFixed(1)}%  actual ${(act * 100).toFixed(1)}% (±${(se * 196).toFixed(1)})  gap ${((act - pred) * 100).toFixed(1)} pts`)
}
console.log('Top-event team vs lower-tier team: P(top-event team wins)\n')
for (const [label, lo, hi] of [['TUNE (50–75%)', 0.5, 0.75], ['CONFIRM (last 25%)', 0.75, 1]] as const) {
  const xs = rows.filter((x) => x.i >= i * lo && x.i < i * hi)
  show(label, xs)
  show('  …at tier S/A events', xs.filter((x) => x.event))
  show('  …at lower-tier events', xs.filter((x) => !x.event))
}
