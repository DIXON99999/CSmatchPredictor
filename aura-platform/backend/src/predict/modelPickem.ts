// The model's own Pick'em for a stage, in the shape of a creator's so the daily
// reports grade it the same way (pure). Same code and same locked odds as the
// bracket page, so the picks are the ones shown there.
import { coversTeams, stageTeamIds, type PairOdds } from './stageOdds.js'
import { simulateChances, picksFromChances } from './swissOdds.js'
import { predictPlayoffs } from './playoffOdds.js'
import { STAGE_TEAMS, ZONES, type Zone } from './pickemRules.js'
import { POOL_MATCHES, roundOf } from './swissPools.js'
import type { StageMatch } from './stageTypes.js'
import type { OutsidePick, PlayoffOutsidePick } from './creatorPicks.js'

export const MODEL_NAME = 'Model'
/** As many simulated stages as the bracket page plays. */
const RUNS = 2000

export interface ModelStage {
  serieId: string
  name: string
  hasBracket: boolean
  matches: StageMatch[]
  /** the stage's locked pre-start odds (stage_odds), if there are any */
  odds?: { odds: PairOdds; model: string }
}

export interface ModelPickem {
  /** model version behind the odds */
  version: string
  /** picks it expected to get right, before the stage */
  expected: number
  swiss?: OutsidePick
  playoff?: PlayoffOutsidePick
  /** its own pre-stage chance of a pick coming true, by `chanceKey` */
  chance: Map<string, number>
}

/** `zone` is a Swiss zone, or the round index of a playoff bracket. */
export const chanceKey = (zone: Zone | number, teamId: number) => `${zone}:${teamId}`

/** Null when the stage has no Pick'em (not a 16-team Swiss or a knockout
 *  bracket) or no odds for its teams. */
export function modelPickem(stage: ModelStage): ModelPickem | null {
  const { odds, matches } = stage
  const ids = stageTeamIds(matches)
  if (!odds || !coversTeams(odds.odds, ids)) return null
  const names = new Map(matches.flatMap((m) => m.teams.map((t) => [t.id, t.name] as const)))
  const base = { who: MODEL_NAME, serie: stage.serieId, stage: stage.name }
  const chance = new Map<string, number>()

  if (stage.hasBracket) {
    // a group's mini-bracket ends in a "Winners match": nobody picks a champion there
    if (!matches.some((m) => /^\s*(grand\s+)?final\b/i.test(m.name))) return null
    const p = predictPlayoffs(matches, odds.odds)
    if (!p) return null
    for (const x of p.picks) chance.set(chanceKey(x.round, x.pick.id), x.chance)
    // counted from the final, so shorter brackets just have fewer lists
    const fromEnd = (k: number) => p.picks.filter((x) => x.round === p.rounds - 1 - k).map((x) => x.pick.name)
    return {
      version: odds.model, expected: p.expectedCorrect, chance,
      playoff: { ...base, qf: fromEnd(2), sf: fromEnd(1), champion: fromEnd(0)[0] },
    }
  }

  const drawn = matches.filter((m) => roundOf(m.name) === 1 && m.teams.length === 2)
  if (ids.length !== STAGE_TEAMS || drawn.length !== POOL_MATCHES['0-0']) return null
  const ch = simulateChances(matches, odds.odds, RUNS)
  const picks = picksFromChances(ch)
  let expected = 0
  const swiss: OutsidePick = { ...base, '30': [], adv: [], '03': [] }
  for (const zone of ZONES) {
    for (const id of picks[zone]) {
      if (id == null) continue
      const c = ch.get(id)!
      const p = zone === '30' ? c.p30 : zone === '03' ? c.p03 : c.pAdv
      chance.set(chanceKey(zone, id), p)
      expected += p
      swiss[zone].push(names.get(id)!)
    }
  }
  return { version: odds.model, expected, swiss, chance }
}
