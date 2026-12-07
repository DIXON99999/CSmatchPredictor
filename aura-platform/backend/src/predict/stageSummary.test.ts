import { describe, test, expect } from 'bun:test'
import { buildDailyReport, type ReportRow, type StageInput } from './dailyReport.js'
import { modelPickem } from './modelPickem.js'
import { stageComplete, teamSurprises } from './stageSummary.js'
import { grade } from './reportStats.js'
import type { PairOdds } from './stageOdds.js'
import type { StageMatch } from './stageTypes.js'

const NAMES: Record<number, string> = { 1: 'Alpha', 2: 'Bravo', 3: 'Charlie', 4: 'Delta' }
const team = (id: number) => ({ id, name: NAMES[id] ?? `T${id}`, logo: null })

const match = (id: number, name: string, a: number, b: number, winner: number | null, prev: StageMatch['prev'] = []): StageMatch => ({
  id, name, status: winner ? 'finished' : 'not_started', winnerId: winner, forfeit: false,
  scheduledAt: '2026-12-10T05:00:00Z', endAt: winner ? '2026-12-10T08:00:00Z' : null, bo: 3,
  prev, teams: [team(a), team(b)], scores: {},
})
const win = (matchId: number) => ({ type: 'winner' as const, matchId })

/** lower id is the favourite, at 70% */
const oddsFor = (ids: number[]): PairOdds => Object.fromEntries(ids.map((a) => [a, Object.fromEntries(
  ids.filter((b) => b !== a).map((b) => { const p = a < b ? 0.7 : 0.3; return [b, [p, p, p]] }),
)]))

/** semis 1v4 and 2v3, then the final; Delta upsets Alpha and loses the final */
const knockout = (finalName = 'Grand final'): StageInput => ({
  serieId: '1', tournamentId: '10', league: 'Major', serie: '2026', name: 'Playoffs', hasBracket: true,
  matches: [
    match(1, 'Semifinal 1', 1, 4, 4),
    match(2, 'Semifinal 2', 2, 3, 2),
    match(3, finalName, 4, 2, 2, [win(1), win(2)]),
  ],
  odds: { odds: oddsFor([1, 2, 3, 4]), model: 'elo-test' },
})

const row = (m: StageMatch): ReportRow => ({
  match_id: m.id, name: m.name, finished_at: m.endAt, league: 'Major', serie: '2026', tier: 's', bo: 3, forfeit: false,
  team_a_id: m.teams[0].id, team_a_name: m.teams[0].name, team_a_logo: null,
  team_b_id: m.teams[1].id, team_b_name: m.teams[1].name, team_b_logo: null,
  score_a: 2, score_b: 1, winner_id: m.winnerId, replay_prob_a: m.teams[0].id < m.teams[1].id ? 0.7 : 0.3,
  prob_a: null, p_team_a_id: null, model_version: null,
})

const report = (stage: StageInput, day = '2026-12-10') => buildDailyReport({
  day, final: false, generatedAt: new Date('2026-12-11T00:00:00Z'),
  rows: stage.matches.map(row), facts: new Map(), stages: [stage], picks: [],
})

describe('model Pick\'em', () => {
  test('picks the favourites through a knockout bracket', () => {
    expect(modelPickem(knockout())?.playoff).toMatchObject({ who: 'Model', sf: ['Alpha', 'Bravo'], champion: 'Alpha' })
  })
  test('none for a group mini-bracket or a stage without odds', () => {
    expect(modelPickem(knockout('Winners Match: Delta vs Bravo'))).toBeNull()
    expect(modelPickem({ ...knockout(), odds: undefined })).toBeNull()
  })
  test('is listed and graded in the report without any creator picks', () => {
    const [section] = report(knockout()).pickems
    expect(section.standings).toMatchObject([{ who: 'Model', isModel: true, correct: 1, wrong: 2, pending: 0 }])
    expect(section.model?.picks.map((p) => [p.team, p.zone, p.grade])).toEqual([
      ['Alpha', 'sf', 'wrong'], ['Bravo', 'sf', 'correct'], ['Alpha', 'champ', 'wrong'],
    ])
  })
  test('its busts are not counted as creator busts', () => {
    expect(report(knockout()).headline.join(' ')).not.toContain('creator pick')
  })
})

describe('stage summary', () => {
  test('sums up the stage on the day its last match ends', () => {
    const [s] = report(knockout()).stageSummaries!
    // Alpha lost at 70%, Bravo won at 70%, Bravo (70%) beat Delta
    expect(s).toMatchObject({ stage: 'Playoffs', n: 3, hits: 2, unpriced: 0 })
    expect(s.pickem[0]).toContain('1/3')
    expect(s.why.join(' ')).toContain('Delta beat Alpha (70%)')
  })
  test('nothing while a match is still to play', () => {
    const stage = knockout()
    stage.matches[2] = match(3, 'Grand final', 4, 2, null, [win(1), win(2)])
    expect(report(stage).stageSummaries).toEqual([])
  })
  test('a Swiss stage is not complete just because the drawn rounds are', () => {
    expect(stageComplete({ hasBracket: false, matches: [match(1, 'Round 1: Alpha vs Bravo', 1, 2, 1)] })).toBe(false)
  })
  test('flags a live pick far from the replay', () => {
    const stage = knockout()
    const rows = stage.matches.map(row)
    rows[0] = { ...rows[0], prob_a: 0.98, p_team_a_id: 1 }
    const r = buildDailyReport({
      day: '2026-12-10', final: false, generatedAt: new Date(), rows, facts: new Map(), stages: [stage], picks: [],
    })
    expect(r.stageSummaries![0].why.join(' ')).toContain('98% live, 70% replayed')
  })
  test('team surprises are wins against expected wins', () => {
    const games = knockout().matches.map((m) => ({ g: grade(row(m))!, facts: null, teamBId: String(m.teams[1].id) }))
    const first = teamSurprises(games)[0]
    expect(first.name).toBe('Bravo') // 2 wins from 1.4 expected
    expect(first.wins - first.expected).toBeCloseTo(0.6)
  })
})
