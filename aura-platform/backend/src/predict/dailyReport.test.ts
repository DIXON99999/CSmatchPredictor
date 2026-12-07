import { describe, expect, test } from 'bun:test'
import {
  dayStart, dayEnd, addDays, isDayFinal, daysToBuild, teamFacts, headToHead, upsetReasons, callNote,
  matchContext, pickGrade, pickemSection, playoffSection, buildDailyReport, needsFacts, poss, SETTLE_GRACE_MS,
  type LogRow, type MatchFacts, type ReportRow, type StageInput, type TeamFacts,
} from './dailyReport'
import { grade } from './reportStats'
import type { StageMatch } from './logic'
import type { OutsidePick } from './creatorPicks'

describe('days (Melbourne)', () => {
  test('day start is Melbourne midnight, DST-aware', () => {
    expect(dayStart('2026-11-24').toISOString()).toBe('2026-11-23T13:00:00.000Z') // AEDT, UTC+11
    expect(dayStart('2026-06-15').toISOString()).toBe('2026-06-14T14:00:00.000Z') // AEST, UTC+10
    expect(dayEnd('2026-11-24').toISOString()).toBe('2026-11-24T13:00:00.000Z')
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01')
  })

  test('final only after the day ends and a settle ran past the grace period', () => {
    const end = dayEnd('2026-11-24').getTime()
    const at = (ms: number) => new Date(end + ms)
    expect(isDayFinal('2026-11-24', at(-1000), at(-500), at(-500), 0)).toBe(false) // still today
    expect(isDayFinal('2026-11-24', at(3600_000), at(60_000), null, 0)).toBe(false) // settle too soon after midnight
    expect(isDayFinal('2026-11-24', at(3600_000), at(SETTLE_GRACE_MS + 1), null, 0)).toBe(true)
    // an unpriced match waits for a backfill after midnight (it adds replay picks)
    expect(isDayFinal('2026-11-24', at(3600_000), at(SETTLE_GRACE_MS + 1), at(-1), 1)).toBe(false)
    expect(isDayFinal('2026-11-24', at(3600_000), at(SETTLE_GRACE_MS + 1), at(1), 1)).toBe(true)
  })

  test('days to build: last 14 on first run, then from the newest final day on', () => {
    const first = daysToBuild('2026-11-24', [])
    expect(first.length).toBe(14)
    expect(first[0]).toBe('2026-11-11')
    expect(first.at(-1)).toBe('2026-11-24')
    // opened two days later: yesterday (open) and the gap get built, finals skipped
    expect(daysToBuild('2026-11-26', [
      { day: '2026-11-23', final: true }, { day: '2026-11-24', final: false },
    ])).toEqual(['2026-11-24', '2026-11-25', '2026-11-26'])
    expect(daysToBuild('2026-11-24', [{ day: '2026-11-24', final: true }])).toEqual([])
  })
})

const log = (id: number, day: number, a: number, b: number, winner: number, eloA: number | null, eloB: number | null, forfeit = false): LogRow => ({
  match_id: String(id), played_at: new Date(Date.UTC(2026, 10, day)).toISOString(),
  team_a_id: String(a), team_b_id: String(b), winner_id: String(winner), elo_a_after: eloA, elo_b_after: eloB, forfeit,
})

describe('pre-match facts', () => {
  const rows = [
    log(1, 1, 10, 20, 10, 1510, 1490),
    log(2, 3, 10, 30, 30, 1500, 1520),
    log(3, 5, 20, 10, 10, 1495, 1515, false),
    log(4, 6, 10, 20, 20, null, null, true), // forfeit: no form, no rating, but counts in H2H
    log(9, 20, 10, 20, 20, 1490, 1510),       // the match itself
  ]
  const before = Date.UTC(2026, 10, 20)

  test('form, rating before/after, idle days — the match itself excluded', () => {
    const f = teamFacts(rows, 10, 9, before)
    expect(f.games).toBe(3)
    expect(f.form).toBe('WLW')
    expect(f.eloBefore).toBe(1515)
    expect(f.eloAfter).toBe(1490)
    expect(f.idleDays).toBe(14)
    expect(f.trend10).toBeNull() // fewer than 5 rated matches
  })

  test('head-to-head counts forfeits, ignores the match itself', () => {
    expect(headToHead(rows, 10, 20, 9, before)).toEqual({ aWins: 2, bWins: 1 })
  })
})

const result = (o: Partial<ReportRow> = {}): ReportRow => ({
  match_id: 1, name: 'Round 1: A vs B', finished_at: '2026-11-24T05:00:00Z', league: 'PGL Major', serie: 'Singapore 2026',
  tier: 's', bo: 1, forfeit: false, team_a_id: 10, team_a_name: 'Heroic', team_a_logo: null,
  team_b_id: 20, team_b_name: 'Imperial', team_b_logo: null, score_a: 0, score_b: 1, winner_id: 20,
  replay_prob_a: null, prob_a: 0.65, p_team_a_id: 10, model_version: 'elo-v4', ...o,
})
const tf = (o: Partial<TeamFacts> = {}): TeamFacts => ({ games: 50, eloBefore: 1600, eloAfter: 1600, form: 'WLWLW', trend10: 0, idleDays: 3, ...o })
const facts = (o: Partial<MatchFacts> = {}): MatchFacts => ({
  a: tf({ eloBefore: 1600, eloAfter: 1585 }), b: tf({ eloBefore: 1520, eloAfter: 1535 }),
  h2h: { aWins: 0, bWins: 0 }, regionA: 'EU', regionB: 'EU', ...o,
})

describe('why notes', () => {
  test('Bo1 upset with cold favourite, hot underdog, cross-region, rating move', () => {
    const g = grade(result())!
    const why = upsetReasons(g, facts({
      a: tf({ form: 'LLWLW', trend10: -70, eloBefore: 1600, eloAfter: 1585 }),
      b: tf({ form: 'WWWLW', eloBefore: 1520, eloAfter: 1535 }),
      regionB: 'SA',
    }))
    expect(why[0]).toContain('Best-of-one')
    expect(why.some((w) => w.includes('Imperial came in on form: won 4 of their last 5'))).toBe(true)
    expect(why.some((w) => w.includes('Heroic came in cold: lost 3 of their last 5'))).toBe(true)
    expect(why.some((w) => w.includes("Heroic's rating had dropped 70"))).toBe(true)
    expect(why.some((w) => w.includes('Cross-region match (EU vs SA)'))).toBe(true)
    expect(why.at(-1)).toBe('Ratings after: Imperial +15, Heroic −15.')
  })

  test('provisional underdog, head-to-head lead, Bo3 sweep', () => {
    const g = grade(result({ bo: 3, score_a: 0, score_b: 2 }))!
    const why = upsetReasons(g, facts({ b: tf({ games: 6 }), h2h: { aWins: 1, bWins: 3 } }))
    expect(why.some((w) => w.startsWith("Imperial's rating was still provisional (6 matches"))).toBe(true)
    expect(why.some((w) => w === 'Imperial led the head-to-head 3–1.')).toBe(true)
    expect(why.some((w) => w.includes('won 2–0: a clear result'))).toBe(true)
  })

  test('nothing pointed this way; coin flip; forfeit', () => {
    expect(upsetReasons(grade(result({ bo: 3, score_a: 1, score_b: 2 }))!, facts())[0]).toContain('Nothing in the pre-match data')
    expect(upsetReasons(grade(result({ prob_a: 0.54 }))!, facts())[0]).toContain('coin flip')
    expect(upsetReasons(grade(result({ forfeit: true }))!, facts())).toEqual([expect.stringContaining('Forfeit')])
  })

  test('correct-call notes', () => {
    expect(callNote(grade(result({ winner_id: 10, score_a: 1, score_b: 0 }))!)).toBe('Called it at 65%.')
    expect(callNote(grade(result({ prob_a: 0.75, bo: 3, winner_id: 10, score_a: 2, score_b: 1 }))!)).toContain('Closer than the odds suggested: 2–1')
    expect(callNote(grade(result({ prob_a: 0.55, winner_id: 10 }))!)).toContain('Coin flip that landed')
  })

  test('possessives', () => {
    expect(poss('FaZe')).toBe("FaZe's")
    expect(poss('100 Thieves')).toBe("100 Thieves'")
  })
})

// ── Swiss stage fixtures ──
let nextId = 100
const T = (id: number, name: string) => ({ id, name, logo: null })
const HERO = T(1, 'Heroic'), IMP = T(2, 'Imperial'), FAZE = T(3, 'FaZe'), NIP = T(4, 'NIP'), M80 = T(5, 'M80'), LVG = T(6, 'Lynn Vision')
function sm(round: number, a: typeof HERO, b: typeof HERO, winner: typeof HERO | null, endAt: string | null): StageMatch {
  return {
    id: nextId++, name: `Round ${round}: ${a.name} vs ${b.name}`, status: winner ? 'finished' : 'not_started',
    scheduledAt: endAt, endAt, bo: 1, winnerId: winner?.id ?? null, forfeit: false, prev: [],
    teams: [a, b], scores: {},
  }
}
const D1 = '2026-11-24T05:00:00Z', D2 = '2026-11-25T05:00:00Z', D3 = '2026-11-26T05:00:00Z'

describe('Swiss context', () => {
  test('records from earlier rounds and the stakes', () => {
    const ms = [
      sm(1, HERO, IMP, IMP, D1), sm(1, FAZE, NIP, FAZE, D1),
      sm(2, HERO, NIP, NIP, D2), sm(2, IMP, FAZE, IMP, D2),
      sm(3, HERO, FAZE, null, D3),
    ]
    expect(matchContext('Stage 1', false, ms, ms[4], HERO.id)).toBe('Stage 1 · Round 3 · 0–2 vs 1–1 · elimination match')
    expect(matchContext('Stage 1', false, ms, ms[3], IMP.id)).toBe('Stage 1 · Round 2 · 1–0 vs 1–0')
    expect(matchContext('Playoffs', true, ms, { ...ms[0], name: 'Grand Final: A vs B' }, HERO.id)).toBe('Playoffs · Grand Final')
  })
})

describe('Pick\'em', () => {
  test('grading rules', () => {
    expect(pickGrade('30', { w: 2, l: 0 })).toBe('pending')
    expect(pickGrade('30', { w: 0, l: 1 })).toBe('wrong')
    expect(pickGrade('adv', { w: 3, l: 0 })).toBe('wrong')
    expect(pickGrade('adv', { w: 3, l: 2 })).toBe('correct')
    expect(pickGrade('03', { w: 0, l: 3 })).toBe('correct')
  })

  const picks = (who: string, p30: string[], adv: string[], p03: string[]): OutsidePick =>
    ({ who, serie: '11176', stage: 'Stage 1', '30': p30, adv, '03': p03 })
  const stage = (matches: StageMatch[]): StageInput => ({
    serieId: '11176', tournamentId: '22378', league: 'PGL Major', serie: 'Singapore 2026', name: 'Stage 1', hasBracket: false, matches,
  })
  const day = (d: string) => [dayStart(d).getTime(), dayEnd(d).getTime()] as const

  test('a day\'s results bust and land picks; earlier days don\'t count again', () => {
    const ms = [
      sm(1, HERO, IMP, IMP, D1), sm(1, FAZE, NIP, FAZE, D1),
      sm(2, HERO, M80, M80, D2), sm(2, IMP, FAZE, IMP, D2),
    ]
    const ps = [
      picks('fl0m', ['Heroic', 'FaZe'], ['NIP', 'Imperial', 'M80', 'Lynn Vision', 'X', 'Y'], ['Ghost', 'Other']),
      picks('Hawka', ['Imperial', 'M80'], [], ['Heroic']),
    ]
    const s1 = pickemSection(stage(ms), ps, ...day('2026-11-24'))!
    expect(s1.lines).toContain('Heroic lost to Imperial: busts the 3–0 pick of fl0m.')
    const heroic = s1.changes.find((c) => c.team === 'Heroic')!
    expect(heroic.busted).toEqual([{ who: 'fl0m', zone: '30' }])
    expect(heroic.results).toEqual(['lost to Imperial'])
    // Hawka's 0–3 Heroic pick is still alive after one loss
    expect(heroic.hit).toEqual([])
    const fl0m = s1.standings.find((s) => s.who === 'fl0m')!
    expect(fl0m.unknown).toEqual(['Lynn Vision', 'X', 'Y', 'Ghost', 'Other']) // not in this mini-stage
    expect(fl0m.todayWrong).toBe(1)

    const s2 = pickemSection(stage(ms), ps, ...day('2026-11-25'))!
    // day 2: FaZe's first loss busts fl0m's 3–0; Heroic's day-1 bust isn't repeated
    expect(s2.changes.find((c) => c.team === 'FaZe')!.busted).toEqual([{ who: 'fl0m', zone: '30' }])
    expect(s2.changes.find((c) => c.team === 'Heroic')?.busted ?? []).toEqual([])
    expect(s2.standings.find((s) => s.who === 'fl0m')!.wrong).toBe(2)
  })

  test('fates, landed picks and Pick\'em failed', () => {
    // Heroic loses three in a row (0–3); NIP wins three (3–0)
    const ms = [
      sm(1, HERO, IMP, IMP, D1), sm(1, NIP, FAZE, NIP, D1),
      sm(2, HERO, M80, M80, D1), sm(2, NIP, IMP, NIP, D1),
      sm(3, HERO, LVG, LVG, D2), sm(3, NIP, M80, NIP, D2),
    ]
    const ps = [
      picks('kingT', ['Heroic', 'FaZe'], ['NIP', 'Imperial', 'M80', 'Lynn Vision', 'Heroic', 'FaZe'], ['NIP', 'M80']),
      picks('dusT', ['NIP'], [], ['Heroic']),
    ]
    const s = pickemSection(stage(ms), ps, ...day('2026-11-25'))!
    const heroic = s.changes.find((c) => c.team === 'Heroic')!
    expect(heroic.fate).toBe('went 0–3')
    expect(heroic.hit).toEqual([{ who: 'dusT', zone: '03' }])
    expect(heroic.busted).toEqual([{ who: 'kingT', zone: 'adv' }])
    expect(s.changes.find((c) => c.team === 'NIP')!.fate).toBe('went 3–0')
    expect(s.lines).toContain('Heroic went 0–3: lands the 0–3 pick of dusT.')
    expect(s.lines).toContain('NIP went 3–0: busts the advance pick of kingT.')
    // kingT: 3–0 Heroic, 3–0 FaZe, 0–3 NIP, 0–3 M80 wrong + NIP/Heroic advance wrong = 6 wrong → can't reach 5
    const k = s.standings.find((x) => x.who === 'kingT')!
    expect(k.status).toBe('out')
    expect(k.statusNew).toBe(true)
    expect(s.lines.some((l) => l.startsWith('kingT can no longer reach 5 correct'))).toBe(true)
  })

  test('no section without picks for the stage or without results that day', () => {
    const ms = [sm(1, HERO, IMP, IMP, D1)]
    expect(pickemSection(stage(ms), [], ...day('2026-11-24'))).toBeNull()
    expect(pickemSection(stage(ms), [picks('a', [], [], [])], ...day('2026-11-25'))).toBeNull()
  })
})

describe('buildDailyReport', () => {
  test('tier-1 write-ups, tier-2 upsets only, records and headline', () => {
    const rows: ReportRow[] = [
      result({ match_id: 1 }), // Heroic 65% loses (tier 1)
      result({ match_id: 2, team_a_name: 'NIP', team_b_name: 'M80', winner_id: 10, score_a: 1, score_b: 0, prob_a: 0.6 }),
      result({ match_id: 3, tier: 'c', team_a_name: 'X', team_b_name: 'Y', prob_a: 0.8 }),           // tier-2 upset
      result({ match_id: 4, tier: 'c', team_a_name: 'P', team_b_name: 'Q', prob_a: 0.7, forfeit: true }), // forfeit: not listed
      result({ match_id: 5, tier: 'c', prob_a: null, replay_prob_a: null }),                         // unpriced
      result({ match_id: 6, finished_at: '2026-11-24T14:00:00Z' }),                                   // next Melbourne day
    ]
    const r = buildDailyReport({
      day: '2026-11-24', final: false, generatedAt: new Date('2026-11-24T06:00:00Z'),
      rows, facts: new Map([['1', facts()]]), stages: [], picks: [],
    })
    expect(r.matches.map((m) => m.matchId)).toEqual(['1', '2'])
    expect(r.matches[0].summary).toBe('Upset: the model had Heroic at 65%.')
    expect(r.matches[0].reasons.length).toBeGreaterThan(0)
    expect(r.matches[1].reasons).toEqual([])
    expect(r.otherUpsets.map((m) => m.matchId)).toEqual(['3'])
    expect(r.tier1).toMatchObject({ n: 2, hits: 1, unpriced: 0 })
    expect(r.other).toMatchObject({ n: 2, hits: 0, unpriced: 1 })
    expect(r.headline[0]).toStartWith('Tier 1: 1/2 correct (50%)')
    expect(r.headline.some((h) => h.startsWith('Biggest upset: Y beat X, whom the model had at 80% (tier 2)'))).toBe(true)
  })

  test('needsFacts: tier 1 always, tier 2 only for non-forfeit misses', () => {
    expect(needsFacts(result())).toBe(true)
    expect(needsFacts(result({ tier: 'c', winner_id: 10 }))).toBe(false)
    expect(needsFacts(result({ tier: 'c' }))).toBe(true)
    expect(needsFacts(result({ tier: 'c', forfeit: true }))).toBe(false)
  })
})

describe('playoff Pick\'em', () => {
  const team = (id: number, name: string) => ({ id, name, logo: null })
  const A = team(1, 'FURIA'), B = team(2, 'Spirit'), C = team(3, 'THE ONE'), D = team(4, 'Vitality')
  const game = (id: number, teams: StageMatch['teams'], prev: number[], winner?: number, endAt?: string): StageMatch => ({
    id, name: `M${id}`, status: winner ? 'finished' : 'not_started', scheduledAt: endAt ?? null, endAt: endAt ?? null, bo: 3,
    winnerId: winner ?? null, forfeit: false, prev: prev.map((matchId) => ({ type: 'winner' as const, matchId })), teams,
    scores: winner ? Object.fromEntries(teams.map((t) => [t.id, t.id === winner ? 2 : 0])) : {},
  })
  const stage: StageInput = {
    serieId: '11176', tournamentId: '22476', league: 'PGL Major', serie: 'Singapore 2026', name: 'Playoffs', hasBracket: true,
    matches: [
      game(1, [A, B], [], 2, '2026-12-11T12:00:00Z'),
      game(2, [C, D], [], 4, '2026-12-11T10:00:00Z'),
      game(3, [B, D], [1, 2], 4, '2026-12-12T10:00:00Z'),
    ],
  }
  const picks = [
    { who: 'fl0m', serie: '11176', stage: 'Playoffs', qf: [], sf: ['FURIA', 'Vitality'], champion: 'FURIA' },
    { who: 'Hawka', serie: '11176', stage: 'Playoffs', qf: [], sf: ['Spirit', 'Nobody'], champion: 'Vitality' },
  ]
  const day = (d: string) => [dayStart(d).getTime(), dayEnd(d).getTime()] as const

  test('a knockout busts every later pick of that team on the day', () => {
    const s = playoffSection(stage, picks, ...day('2026-12-11'))!
    const furia = s.changes.find((c) => c.team === 'FURIA')!
    expect(furia.fate).toBe('out in the semifinals')
    expect(furia.busted).toEqual([{ who: 'fl0m', zone: 'sf' }, { who: 'fl0m', zone: 'champ' }])
    expect(s.lines).toContain('FURIA out in the semifinals: busts the semifinal pick of fl0m and the champion pick of fl0m.')
    expect(s.lines).toContain("fl0m's champion pick is out (FURIA).")
  })

  test('standings, champion picks and unmatched names', () => {
    const s = playoffSection(stage, picks, ...day('2026-12-12'))!
    const hawka = s.standings.find((x) => x.who === 'Hawka')!
    expect(hawka).toMatchObject({ correct: 2, wrong: 0, todayCorrect: 1, unknown: ['Nobody'] })
    expect(hawka.champion).toMatchObject({ team: 'Vitality', grade: 'correct' })
    expect(s.lines).toContain('Hawka called the champion (Vitality).')
    expect(s.standings.find((x) => x.who === 'fl0m')!.champion!.grade).toBe('wrong')
  })

  test('nothing without picks or results that day, or for a Swiss stage', () => {
    expect(playoffSection(stage, [], ...day('2026-12-11'))).toBeNull()
    expect(playoffSection(stage, picks, ...day('2026-12-14'))).toBeNull()
    expect(playoffSection({ ...stage, hasBracket: false }, picks, ...day('2026-12-11'))).toBeNull()
  })
})
