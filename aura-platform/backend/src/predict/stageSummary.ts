// What the model did over a whole stage, and why (pure). Written into the daily
// report of the day the stage's last match ended. Every "why" is a count or a
// comparison from the stage's graded matches and their pre-match data.
import {
  summarize, COIN_FLIP, PROVISIONAL_GAMES, HOT_TREND, IDLE_DAYS, type Graded,
} from './reportStats.js'
import { swissRecords } from './pickemRules.js'
import { roundOf } from './swissPools.js'
import type { StageMatch } from './stageTypes.js'
import type { MatchFacts, PickemSection } from './dailyReport.js'

/** A graded stage match with its pre-match data. */
export interface StageGame {
  g: Graded
  facts: MatchFacts | null
  teamBId: string
}

export interface StageSummary {
  serieId: string
  tournamentId: string
  league: string | null
  serie: string | null
  stage: string
  n: number
  hits: number
  expected: number
  logLoss: number | null
  /** stage matches the model never priced */
  unpriced: number
  /** one sentence on the match picks */
  verdict: string
  why: string[]
  /** how its Pick'em went, empty when the stage had none */
  pickem: string[]
}

/** Every team has finished: three wins or losses in a Swiss stage, otherwise
 *  no match left to play. */
export function stageComplete(stage: { hasBracket: boolean; matches: StageMatch[] }): boolean {
  const { matches } = stage
  const done = matches.filter((m) => m.status === 'finished' && m.winnerId != null)
  if (!done.length || matches.some((m) => !['finished', 'canceled'].includes(m.status))) return false
  if (stage.hasBracket || !matches.some((m) => roundOf(m.name) === 1)) return true
  // later Swiss rounds may not be drawn yet
  const records = swissRecords(matches)
  return matches.every((m) => m.teams.every((t) => {
    const r = records.get(t.id)
    return !!r && (r.w >= 3 || r.l >= 3)
  }))
}

/** When the stage's last match ended (ms), or null if it isn't complete. */
export function stageEndedAt(stage: { hasBracket: boolean; matches: StageMatch[] }): number | null {
  if (!stageComplete(stage)) return null
  const ends = stage.matches
    .filter((m) => m.status === 'finished')
    .map((m) => Date.parse(m.endAt || m.scheduledAt || ''))
    .filter(Number.isFinite)
  return ends.length ? Math.max(...ends) : null
}

const pct = (p: number) => `${Math.round(p * 100)}%`
const one = (x: number) => x.toFixed(1)
const tally = (xs: StageGame[]) => summarize(xs.map((x) => x.g))
const line = (xs: StageGame[]) => { const s = tally(xs); return `${s.hits}/${s.n} (${one(s.expectedHits)} expected)` }
const matchesWord = (n: number) => `${n} match${n === 1 ? '' : 'es'}`

const favourite = (x: StageGame) => (x.g.probA >= 0.5 ? x.g.row.team_a_name : x.g.row.team_b_name)
const underdog = (x: StageGame) => (x.g.probA >= 0.5 ? x.g.row.team_b_name : x.g.row.team_a_name)

/** Pre-match conditions worth checking the record of. */
const FACTORS: { label: string; has: (x: StageGame) => boolean }[] = (() => {
  const side = (x: StageGame, fav: boolean) => (x.facts ? ((x.g.probA >= 0.5) === fav ? x.facts.a : x.facts.b) : null)
  const wins = (form: string) => [...form].filter((c) => c === 'W').length
  return [
    { label: `a team had under ${PROVISIONAL_GAMES} matches on record`, has: (x) => !!x.facts && Math.min(x.facts.a.games, x.facts.b.games) < PROVISIONAL_GAMES },
    { label: 'the underdog had won 4 of its last 5', has: (x) => { const f = side(x, false); return !!f && f.form.length >= 4 && wins(f.form) >= 4 } },
    { label: "the underdog's rating was climbing fast", has: (x) => (side(x, false)?.trend10 ?? 0) >= HOT_TREND },
    { label: 'the favourite had lost 3 of its last 5', has: (x) => { const f = side(x, true); return !!f && f.form.length >= 4 && f.form.length - wins(f.form) >= 3 } },
    { label: `the favourite hadn't played for ${IDLE_DAYS}+ days`, has: (x) => (side(x, true)?.idleDays ?? 0) >= IDLE_DAYS },
    { label: 'the teams were from different regions', has: (x) => !!x.facts?.regionA && !!x.facts.regionB && x.facts.regionA !== x.facts.regionB },
  ]
})()

/** Live picks this far from today's replay were made from something wrong. */
const BAD_INPUT_GAP = 0.2
/** A slice is worth naming when it is this many wins short of (or over) expected. */
const NOTABLE = 1

function verdictOf(s: ReturnType<typeof summarize>): string {
  const gap = s.hits - s.expectedHits
  const how = Math.abs(gap) < NOTABLE ? 'about what its confidence implied'
    : gap > 0 ? `${one(gap)} more than its confidence implied` : `${one(-gap)} fewer than its confidence implied`
  return `${s.hits}/${s.n} match picks correct (${pct(s.hits / s.n)}): ${how}.`
}

function luck(s: ReturnType<typeof summarize>): string {
  const z = Math.abs(s.z)
  const gap = s.hits >= s.expectedHits ? 'above' : 'below'
  if (z < 1) return `Overall, the gap from expected is within normal luck for ${matchesWord(s.n)}.`
  if (z < 2) return `That is further ${gap} expected than usual for ${matchesWord(s.n)}, but still within what luck can do.`
  return `That is further ${gap} expected than luck alone would usually explain.`
}

/** Teams the model misjudged: wins against the wins its odds added up to. */
export function teamSurprises(games: StageGame[]): { name: string; wins: number; expected: number; played: number }[] {
  const by = new Map<string, { name: string; wins: number; expected: number; played: number }>()
  for (const { g, teamBId } of games) {
    const sides = [
      { id: String(g.row.team_a_id), name: g.row.team_a_name, p: g.probA },
      { id: teamBId, name: g.row.team_b_name, p: 1 - g.probA },
    ]
    for (const side of sides) {
      const t = by.get(side.id) ?? { name: side.name, wins: 0, expected: 0, played: 0 }
      t.played++
      t.expected += side.p
      if (String(g.row.winner_id) === side.id) t.wins++
      by.set(side.id, t)
    }
  }
  return [...by.values()].sort((x, y) => (y.wins - y.expected) - (x.wins - x.expected))
}

function whyOf(games: StageGame[]): string[] {
  const all = tally(games)
  const gap = all.hits - all.expectedHits
  const why = [luck(all)]

  // near the top, because it changes how the rest should be read
  const bad = games
    .filter((x) => x.g.source === 'live' && x.g.row.replay_prob_a != null && Math.abs(x.g.probA - x.g.row.replay_prob_a) >= BAD_INPUT_GAP)
    .sort((x, y) => Math.abs(y.g.probA - y.g.row.replay_prob_a!) - Math.abs(x.g.probA - x.g.row.replay_prob_a!))
  if (bad.length) {
    const x = bad[0]
    const replay = x.g.probA >= 0.5 ? x.g.row.replay_prob_a! : 1 - x.g.row.replay_prob_a!
    why.push(`${bad.length === 1 ? '1 live pick was' : `${bad.length} live picks were`} far from what a replay with today's data and model gives (${favourite(x)} vs ${underdog(x)}: ${pct(x.g.confidence)} live, ${pct(replay)} replayed), which points to a fault at the time, such as a renamed team.`)
  }

  const bo1 = games.filter((x) => (x.g.row.bo ?? 1) === 1), series = games.filter((x) => (x.g.row.bo ?? 1) > 1)
  if (bo1.length && series.length) why.push(`Best-of-ones went ${line(bo1)}, longer series ${line(series)}.`)
  const sure = games.filter((x) => x.g.confidence >= 0.7), flips = games.filter((x) => x.g.confidence < COIN_FLIP)
  const parts = [sure.length ? `picks at 70%+ went ${line(sure)}` : '', flips.length ? `near coin flips went ${line(flips)}` : ''].filter(Boolean)
  if (parts.length) { const t = parts.join(', '); why.push(`${t[0].toUpperCase()}${t.slice(1)}.`) }

  const surprises = teamSurprises(games)
  const named = (t: (typeof surprises)[number]) => `${t.name} won ${t.wins} of ${t.played} (${one(t.expected)} expected)`
  const under = surprises.filter((t) => t.wins - t.expected >= NOTABLE).slice(0, 3)
  const over = surprises.filter((t) => t.expected - t.wins >= NOTABLE).reverse().slice(0, 3)
  if (under.length) why.push(`Under-rated: ${under.map(named).join('; ')}.`)
  if (over.length) why.push(`Over-rated: ${over.map(named).join('; ')}.`)

  // where a shortfall was concentrated (nothing to explain if it beat expected)
  if (gap <= -NOTABLE) {
    const short = FACTORS
      .map((f) => ({ f, s: tally(games.filter(f.has)) }))
      .filter((x) => x.s.n >= 3 && x.s.hits - x.s.expectedHits <= -NOTABLE)
      .sort((x, y) => (x.s.hits - x.s.expectedHits) - (y.s.hits - y.s.expectedHits))
      .slice(0, 2)
    for (const { f, s } of short) why.push(`When ${f.label}, picks went ${s.hits}/${s.n} (${one(s.expectedHits)} expected).`)
  }

  const upsets = games.filter((x) => !x.g.correct && !x.g.row.forfeit).sort((x, y) => y.g.confidence - x.g.confidence).slice(0, 3)
  if (upsets.length) why.push(`Biggest misses: ${upsets.map((x) => `${underdog(x)} beat ${favourite(x)} (${pct(x.g.confidence)})`).join('; ')}.`)
  const forfeits = games.filter((x) => x.g.row.forfeit).length
  if (forfeits) why.push(`${matchesWord(forfeits)} ended by forfeit and still count in the record.`)
  return why
}

const ZONE_WORDS: Record<string, string> = { '30': 'to go 3–0', adv: 'to advance', '03': 'to go 0–3', qf: 'to win its quarterfinal', sf: 'to win its semifinal', champ: 'to win the title' }

/** The model's Pick'em result at the end of a stage, from that day's section. */
function pickemOf(section: PickemSection | null): string[] {
  const model = section?.model
  const own = section?.standings.find((s) => s.isModel)
  if (!section || !model || !own) return []
  const total = model.picks.length
  const out: string[] = []
  const pass = section.playoffs ? '' : own.status === 'passed' ? ', passing the stage' : ', short of the 5 needed to pass'
  out.push(`The model's Pick'em got ${own.correct}/${total} right${pass}. Before the stage it expected ${one(model.expected)}.`)

  const creators = section.standings.filter((s) => !s.isModel)
  if (creators.length) {
    const better = creators.filter((s) => s.correct > own.correct).length
    const level = creators.filter((s) => s.correct === own.correct).length
    const average = creators.reduce((n, s) => n + s.correct, 0) / creators.length
    const best = Math.max(...creators.map((s) => s.correct))
    const leaders = creators.filter((s) => s.correct === best).map((s) => s.who)
    out.push(`Against ${creators.length} creators: ${better} did better, ${level} the same, ${creators.length - better - level} worse. Their average was ${one(average)}; best was ${leaders.join(', ')} with ${best}.`)
  }

  const missed = model.picks.filter((p) => p.grade === 'wrong')
  if (missed.length) {
    out.push(`Missed: ${missed.map((p) => `${p.team} ${ZONE_WORDS[p.zone]} (${pct(p.chance)} chance)`).join('; ')}.`)
    const longShots = missed.filter((p) => p.chance < 0.5).length
    if (longShots && missed.length > 1) out.push(`Misses under 50% to begin with: ${longShots} of ${missed.length}. A Pick'em forces calls the model isn't sure of.`)
  }
  return out
}

export function stageSummary(
  stage: { serieId: string; tournamentId: string; league: string | null; serie: string | null; name: string },
  games: StageGame[], unpriced: number, section: PickemSection | null,
): StageSummary | null {
  if (!games.length) return null
  const s = tally(games)
  return {
    serieId: stage.serieId, tournamentId: stage.tournamentId, league: stage.league, serie: stage.serie, stage: stage.name,
    n: s.n, hits: s.hits, expected: s.expectedHits, logLoss: s.logLoss, unpriced,
    verdict: verdictOf(s), why: whyOf(games), pickem: pickemOf(section),
  }
}
