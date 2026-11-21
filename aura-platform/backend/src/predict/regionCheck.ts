// One-off analysis: is the live model biased in cross-region matches?
// Walk-forward over the history cache with the shipped model; each team's
// region = where it has played most of its matches *so far* (tournament region,
// WEU + EEU merged into EU). For matches between a European and a non-European
// team, compare the model's average P(non-EU team wins) with how often it did.
//   bun src/predict/regionCheck.ts
import { applyMatch } from './elo.js'
import { modelProb, recordH2H, isScorable, type H2HMap } from './logic.js'
import { MODELS } from './model.js'
import { loadHistory } from './history.js'
import type { Ratings } from './elo.js'

const regionOf = (r: string | null | undefined) => (r === 'WEU' || r === 'EEU' ? 'EU' : r || null)

const history = await loadHistory()
const model = MODELS.find((x) => x.version === (process.argv[2] || MODELS.at(-1)!.version))!
const cfg = model.config
console.log(`model: ${model.version}`)
const r: Ratings = new Map()
const h2h: H2HMap = new Map()
const counts = new Map<number, Map<string, number>>()
const teamRegion = (id: number) => {
  const c = counts.get(id)
  if (!c) return null
  return [...c].sort((a, b) => b[1] - a[1])[0][0]
}
type Row = { i: number; reg: string; p: number; y: number; tier: string }
const rows: Row[] = []
let i = 0
for (const m of history) {
  if (!isScorable(m)) continue
  const [a, b] = m.opponents.map((o) => o.opponent!.id!)
  const p = modelProb(r, h2h, m, cfg)!
  const ra = teamRegion(a), rb = teamRegion(b)
  const warm = Math.min(p.teamA.games, p.teamB.games) >= 5
  if (warm && ra && rb && ra !== rb && (ra === 'EU' || rb === 'EU')) {
    // orient to the non-EU team
    const nonEuIsA = rb === 'EU'
    rows.push({ i, reg: nonEuIsA ? ra : rb, p: nonEuIsA ? p.probA : 1 - p.probA, y: (m.winner_id === (nonEuIsA ? a : b)) ? 1 : 0, tier: (m.tournament?.tier || '?') })
  }
  i++
  applyMatch(r, m, cfg)
  recordH2H(h2h, m)
  const reg = regionOf(m.tournament?.region)
  if (reg) for (const id of [a, b]) {
    const c = counts.get(id) ?? new Map<string, number>()
    c.set(reg, (c.get(reg) ?? 0) + 1)
    counts.set(id, c)
  }
}
const n = i
const show = (label: string, xs: Row[]) => {
  if (!xs.length) return console.log(`${label.padEnd(34)} n=0`)
  const pred = xs.reduce((s, x) => s + x.p, 0) / xs.length
  const act = xs.reduce((s, x) => s + x.y, 0) / xs.length
  const se = Math.sqrt(act * (1 - act) / xs.length)
  console.log(`${label.padEnd(34)} n=${String(xs.length).padStart(4)}  model says ${(pred * 100).toFixed(1)}%  actually won ${(act * 100).toFixed(1)}% (±${(se * 196).toFixed(1)})  gap ${((act - pred) * 100).toFixed(1)} pts`)
}
console.log('Non-European team vs European team — P(non-EU team wins)\n')
for (const [label, lo, hi] of [['all history (after warm-up 50%)', 0.5, 1], ['TUNE window (50–75%)', 0.5, 0.75], ['CONFIRM window (last 25%)', 0.75, 1]] as const) {
  const xs = rows.filter((x) => x.i >= n * lo && x.i < n * hi)
  console.log(`— ${label}`)
  show('  all non-EU', xs)
  for (const reg of ['NA', 'SA', 'ASIA', 'OCE']) show(`  ${reg}`, xs.filter((x) => x.reg === reg))
  show('  tier S/A events only', xs.filter((x) => x.tier === 's' || x.tier === 'a'))
}
