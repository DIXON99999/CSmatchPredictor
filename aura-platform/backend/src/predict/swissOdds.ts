// The model's Pick'em (pure): play the Swiss stage thousands of times with the
// model's win probability for every pairing (Bo1 / Bo3 as the stage uses them),
// count where each team finishes, and pick the 10 likeliest outcomes.
// Always run from the pre-stage state (round-1 draw, no results), so the
// model's picks are made with the same information a person had — results
// that come in later don't leak into them.
import type { StageMatch } from './stageTypes.js'
import { emptyPicks, type Picks } from './pickemRules.js'
import { swissState, roundOf } from './swissPools.js'

/** odds[a][b] = [P(a beats b) in a Bo1, … in a Bo3, … in a Bo5] */
export type PairOdds = Record<string, Record<string, [number, number, number?]>>

export interface Chances { p30: number; pAdv: number; p03: number }

/** Deterministic RNG (mulberry32) so the model's picks don't jitter between visits. */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The stage as it stood before it began: round-1 draw only, nothing played. */
export function preStage(matches: StageMatch[]): StageMatch[] {
  return matches
    .filter((m) => roundOf(m.name) === 1 && m.teams.length === 2)
    .map((m) => ({ ...m, status: 'not_started', winnerId: null, scores: {} }))
}

/** Best-of used for ordinary matches and for ones that decide advancement /
 *  elimination (Majors: Bo1 early, Bo3 when a team is on 2 wins or 2 losses). */
export function stageFormats(matches: StageMatch[]): { normal: number; decisive: number } {
  const r1 = matches.filter((m) => roundOf(m.name) === 1).map((m) => m.bo ?? 1)
  const all = matches.map((m) => m.bo ?? 1)
  return { normal: Math.min(...(r1.length ? r1 : [1])), decisive: Math.max(...(all.length ? all : [1])) }
}

/** Each team's chance of finishing 3–0, advancing at 3–1/3–2, or going 0–3. */
export function simulateChances(matches: StageMatch[], odds: PairOdds, runs = 2000, seed = 7): Map<number, Chances> {
  const base = preStage(matches)
  const fmt = stageFormats(matches)
  const rand = rng(seed)
  const tally = new Map<number, Chances>()
  for (const id of base.flatMap((m) => m.teams.map((t) => t.id))) tally.set(id, { p30: 0, pAdv: 0, p03: 0 })
  if (base.length < 2) return tally

  for (let run = 0; run < runs; run++) {
    const winners: Record<string, number> = {}
    for (let round = 0; round < 8; round++) {
      const s = swissState(base, winners)
      let added = false
      for (const m of [...s.pools.values()].flat()) {
        if (m.winnerId != null) continue
        const ra = s.records.get(m.a.id) ?? { w: 0, l: 0 }
        const decisive = ra.w === 2 || ra.l === 2
        const p = odds[String(m.a.id)]?.[String(m.b.id)]?.[(decisive ? fmt.decisive : fmt.normal) >= 3 ? 1 : 0] ?? 0.5
        winners[m.key] = rand() < p ? m.a.id : m.b.id
        added = true
      }
      if (!added) {
        for (const [k, fs] of swissState(base, winners).finals) for (const f of fs) {
          const t = tally.get(f.team.id)
          if (!t) continue
          if (k === '3-0') t.p30++
          else if (k === '3-1' || k === '3-2') t.pAdv++
          else if (k === '0-3') t.p03++
        }
        break
      }
    }
  }
  for (const t of tally.values()) { t.p30 /= runs; t.pAdv /= runs; t.p03 /= runs }
  return tally
}

/** Expected number of correct picks for a Pick'em, given each team's chances. */
export function expectedCorrect(p: Picks, ch: Map<number, Chances>): number {
  const get = (id: number | null) => (id == null ? undefined : ch.get(id))
  return p['30'].reduce<number>((s, id) => s + (get(id)?.p30 ?? 0), 0)
    + p.adv.reduce<number>((s, id) => s + (get(id)?.pAdv ?? 0), 0)
    + p['03'].reduce<number>((s, id) => s + (get(id)?.p03 ?? 0), 0)
}

/** The Pick'em with the most expected correct picks: every 3–0 pair × every
 *  0–3 pair (disjoint), advance = the best six of the rest. ~11k combinations
 *  for 16 teams — exact, and instant. */
export function picksFromChances(ch: Map<number, Chances>): Picks {
  const ids = [...ch.keys()].sort((x, y) => x - y)
  const c = (id: number) => ch.get(id)!
  let best: { score: number; p: Picks } | null = null
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    for (let k = 0; k < ids.length; k++) for (let l = k + 1; l < ids.length; l++) {
      const top = [ids[i], ids[j]], bottom = [ids[k], ids[l]]
      if (bottom.some((x) => top.includes(x))) continue
      const adv = ids.filter((x) => !top.includes(x) && !bottom.includes(x))
        .sort((x, y) => c(y).pAdv - c(x).pAdv || x - y).slice(0, 6)
      const score = c(top[0]).p30 + c(top[1]).p30 + c(bottom[0]).p03 + c(bottom[1]).p03 + adv.reduce((s, x) => s + c(x).pAdv, 0)
      if (!best || score > best.score + 1e-12) {
        const p = emptyPicks()
        p['30'] = [...top]; p['03'] = [...bottom]
        adv.forEach((x, n) => { p.adv[n] = x })
        best = { score, p }
      }
    }
  }
  return best?.p ?? emptyPicks()
}
