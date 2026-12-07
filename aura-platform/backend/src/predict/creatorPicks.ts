// Other people's Pick'ems, shown next to yours and the model's on the Swiss
// bracket page and graded in the daily reports (dailyReport.ts). The frontend
// re-exports this file (src/predict/pickemPredictions.ts). Transcribed by hand from what they posted (screenshot, tweet,
// article). Team names are matched to the stage's teams ignoring case, so
// write them as the site shows them ("Natus Vincere" or "NaVi" both need to
// match the PandaScore name — check the bracket page if unsure).
export interface OutsidePick {
  /** who made it, e.g. "HLTV: Professeur" */
  who: string
  /** where it came from (link or short note) */
  source?: string
  /** PandaScore serie id of the event (the number in /event/<id>) */
  serie: string
  /** stage name as shown in the stage tabs, e.g. "Stage 1" */
  stage: string
  '30': string[]
  adv: string[]
  '03': string[]
}

/** A playoff Pick'em: who they have winning each round, in any order. */
export interface PlayoffOutsidePick {
  who: string
  source?: string
  serie: string
  /** stage name as shown in the stage tabs, e.g. "Playoffs" */
  stage: string
  /** quarterfinal winners (4) */
  qf: string[]
  /** semifinal winners (2) */
  sf: string[]
  champion: string
}

export const PLAYOFF_PICKS: PlayoffOutsidePick[] = []

// PandaScore renames teams mid-event (betting-sponsor rules), sometimes back and
// forth, so a pick written under one name must still find the team. Add a group
// when the bracket page shows "unmatched".
const SAME_TEAM: string[][] = [
  ['BetBoom Team', 'BB Team'],
  ['1WIN', 'THE ONE'],
  ['PVISION', 'PARIVISION'],
  ['GOSH', 'BC.Game Esports'],
]

/** The id of the stage team a pick names, under any name it has gone by. */
export function teamIdByName(teams: Iterable<{ id: number; name: string }>, name: string): number | undefined {
  const norm = (s: string) => s.trim().toLowerCase()
  const wanted = norm(name)
  const names = SAME_TEAM.map((g) => g.map(norm)).find((g) => g.includes(wanted)) ?? [wanted]
  const list = [...teams]
  return (list.find((t) => norm(t.name) === wanted) ?? list.find((t) => names.includes(norm(t.name))))?.id
}

// PGL Major Singapore 2026 (serie 11176), Stage 1 — from in-game Pick'em
// screenshots (pickems/ folder, 21 Nov 2026). Sticker logos: the purple swoosh
// is 9z and the green shield is Imperial (identified by elimination from the
// 16-team pool shown on the same screens).
const MAJOR = '11176'
const ingame = 'In-game Pick\'em screenshot, 21 Nov'
const ingame2 = 'In-game Pick\'em screenshot, added 28 Nov'
const ingame3 = 'In-game Pick\'em screenshot, added 2 Dec'

export const OUTSIDE_PICKS: OutsidePick[] = [
  { who: 'Hawka', source: ingame, serie: MAJOR, stage: 'Stage 1',
    '30': ['PVISION', '100 Thieves'],
    adv: ['NIP', 'Heroic', 'Liquid', 'FaZe', 'M80', 'GOSH'],
    '03': ['Chinggis Warriors', 'Imperial'] },
  { who: 'Mauisnake', source: ingame, serie: MAJOR, stage: 'Stage 1',
    '30': ['PVISION', 'Heroic'],
    adv: ['NIP', '100 Thieves', 'Liquid', 'FaZe', '9z', 'M80'],
    '03': ['Chinggis Warriors', 'Imperial'] },
  { who: 'Banks', source: ingame, serie: MAJOR, stage: 'Stage 1',
    '30': ['PVISION', 'Heroic'],
    adv: ['NIP', 'Eternal Fire', '100 Thieves', 'GOSH', '9z', 'Liquid'],
    '03': ['Chinggis Warriors', 'Imperial'] },
  { who: 'dusT', source: ingame, serie: MAJOR, stage: 'Stage 1',
    '30': ['PVISION', 'FaZe'],
    adv: ['100 Thieves', 'Eternal Fire', 'NIP', 'Heroic', 'GOSH', 'Liquid'],
    '03': ['Chinggis Warriors', 'Lynn Vision'] },
  { who: 'fl0m', source: ingame, serie: MAJOR, stage: 'Stage 1',
    '30': ['PVISION', 'NIP'],
    adv: ['Liquid', '9z', 'FaZe', 'Heroic', '100 Thieves', 'GOSH'],
    '03': ['Chinggis Warriors', 'Lynn Vision'] },
  { who: 'kingT', source: ingame, serie: MAJOR, stage: 'Stage 1',
    '30': ['Heroic', 'PVISION'],
    adv: ['NIP', 'FaZe', 'M80', '9z', 'Liquid', '100 Thieves'],
    '03': ['Imperial', 'DENDELE CS'] },
  { who: 'teddcs', source: ingame, serie: MAJOR, stage: 'Stage 1',
    '30': ['PVISION', 'M80'],
    adv: ['Heroic', 'NIP', 'FaZe', 'Liquid', 'GOSH', 'Eternal Fire'],
    '03': ['Chinggis Warriors', 'Lynn Vision'] },
  // Thorin: added 24 Nov. The red/blue "W" sticker is Wildcard (checked against its logo).
  { who: 'Thorin', source: "In-game Pick'em screenshot, 24 Nov", serie: MAJOR, stage: 'Stage 1',
    '30': ['PVISION', 'NIP'],
    adv: ['GOSH', 'Liquid', 'Heroic', 'FaZe', 'M80', '9z'],
    '03': ['Chinggis Warriors', 'Wildcard'] },
  // Stage 2 (pickems/Stage 2). The white script sticker in Hawka's and
  // Mauisnake's advance box is 100 Thieves.
  { who: 'Hawka', source: ingame2, serie: MAJOR, stage: 'Stage 2',
    '30': ['Natus Vincere', 'FUT Esports'],
    adv: ['TheMongolz', 'NIP', 'PVISION', 'Nemiga', 'Liquid', '100 Thieves'],
    '03': ['Imperial', 'Lynn Vision'] },
  { who: 'Mauisnake', source: ingame2, serie: MAJOR, stage: 'Stage 2',
    '30': ['FUT Esports', 'Natus Vincere'],
    adv: ['NIP', 'Liquid', 'TheMongolz', 'G2', 'Nemiga', '100 Thieves'],
    '03': ['Imperial', 'FlyQuest'] },
  { who: 'Banks', source: ingame2, serie: MAJOR, stage: 'Stage 2',
    '30': ['Natus Vincere', 'TheMongolz'],
    adv: ['FUT Esports', 'THE ONE', 'Liquid', 'G2', 'Nemiga', 'NIP'],
    '03': ['FlyQuest', 'PVISION'] },
  { who: 'dusT', source: ingame2, serie: MAJOR, stage: 'Stage 2',
    '30': ['FUT Esports', 'Natus Vincere'],
    adv: ['TheMongolz', 'Liquid', 'NIP', 'PVISION', 'Nemiga', 'G2'],
    '03': ['Imperial', 'Lynn Vision'] },
  { who: 'fl0m', source: ingame2, serie: MAJOR, stage: 'Stage 2',
    '30': ['FUT Esports', 'Natus Vincere'],
    adv: ['TheMongolz', 'Liquid', 'PVISION', 'Nemiga', 'THE ONE', 'NIP'],
    '03': ['Imperial', 'Lynn Vision'] },
  { who: 'kingT', source: ingame2, serie: MAJOR, stage: 'Stage 2',
    '30': ['Natus Vincere', 'FUT Esports'],
    adv: ['G2', 'Nemiga', 'TheMongolz', 'NIP', 'THE ONE', 'Liquid'],
    '03': ['Imperial', 'Lynn Vision'] },
  { who: 'Thorin', source: ingame2, serie: MAJOR, stage: 'Stage 2',
    '30': ['FUT Esports', 'Natus Vincere'],
    adv: ['NIP', 'Liquid', 'TheMongolz', 'MIBR', 'THE ONE', 'G2'],
    '03': ['Lynn Vision', 'Imperial'] },
  { who: 'AustinCS', source: ingame2, serie: MAJOR, stage: 'Stage 2',
    '30': ['FUT Esports', 'Natus Vincere'],
    adv: ['Nemiga', 'TheMongolz', 'PVISION', 'Liquid', 'THE ONE', 'G2'],
    '03': ['Lynn Vision', 'Imperial'] },
  { who: 'Launders', source: ingame2, serie: MAJOR, stage: 'Stage 2',
    '30': ['THE ONE', 'Natus Vincere'],
    adv: ['Liquid', 'PVISION', 'TheMongolz', 'FUT Esports', 'NIP', 'Nemiga'],
    '03': ['G2', 'Astralis'] },
  // Stage 3 (pickems/Stage 3). The white "1" sticker in Mauisnake's
  // 0–3 box is THE ONE, which this stage lists as 1WIN.
  { who: 'AustinCS', source: ingame3, serie: MAJOR, stage: 'Stage 3',
    '30': ['MOUZ', 'FURIA'],
    adv: ['Vitality', 'Aurora Gaming', 'Team Falcons', 'Spirit', 'Natus Vincere', '100 Thieves'],
    '03': ['Astralis', 'Legacy'] },
  { who: 'Banks', source: ingame3, serie: MAJOR, stage: 'Stage 3',
    '30': ['Spirit', 'Vitality'],
    adv: ['FURIA', 'MOUZ', 'Team Falcons', 'FUT Esports', 'G2', 'Aurora Gaming'],
    '03': ['100 Thieves', 'Legacy'] },
  { who: 'Hawka', source: ingame3, serie: MAJOR, stage: 'Stage 3',
    '30': ['MOUZ', 'FURIA'],
    adv: ['Vitality', 'Spirit', 'Team Falcons', 'BetBoom Team', 'FUT Esports', 'G2'],
    '03': ['Legacy', 'Astralis'] },
  { who: 'kingT', source: ingame3, serie: MAJOR, stage: 'Stage 3',
    '30': ['MOUZ', 'Vitality'],
    adv: ['Team Falcons', 'FURIA', 'FUT Esports', 'BetBoom Team', 'Aurora Gaming', 'Spirit'],
    '03': ['G2', 'Astralis'] },
  { who: 'Mauisnake', source: ingame3, serie: MAJOR, stage: 'Stage 3',
    '30': ['Vitality', 'Spirit'],
    adv: ['MOUZ', 'FURIA', 'FUT Esports', 'BetBoom Team', 'Team Falcons', 'Natus Vincere'],
    '03': ['Legacy', '1WIN'] },
  { who: 'teddcs', source: ingame3, serie: MAJOR, stage: 'Stage 3',
    '30': ['MOUZ', 'Vitality'],
    adv: ['Spirit', 'Team Falcons', 'BetBoom Team', 'FUT Esports', 'FURIA', 'G2'],
    '03': ['Legacy', '100 Thieves'] },
  { who: 'Thorin', source: ingame3, serie: MAJOR, stage: 'Stage 3',
    '30': ['Vitality', 'FURIA'],
    adv: ['MOUZ', 'Spirit', 'Team Falcons', 'FUT Esports', 'BetBoom Team', 'Natus Vincere'],
    '03': ['Legacy', '100 Thieves'] },
  { who: 'dusT', source: ingame3, serie: MAJOR, stage: 'Stage 3',
    '30': ['Vitality', 'Spirit'],
    adv: ['MOUZ', 'FURIA', 'FUT Esports', 'Team Falcons', 'Natus Vincere', 'Aurora Gaming'],
    '03': ['1WIN', 'Legacy'] },
  { who: 'fl0m', source: ingame3, serie: MAJOR, stage: 'Stage 3',
    '30': ['FURIA', 'Team Falcons'],
    adv: ['Spirit', 'MOUZ', 'BetBoom Team', 'Vitality', 'FUT Esports', 'Aurora Gaming'],
    '03': ['Astralis', 'Legacy'] },
]
