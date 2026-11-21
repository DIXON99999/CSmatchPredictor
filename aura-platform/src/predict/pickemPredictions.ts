// Other people's Pick'ems, shown next to yours and the model's on the Swiss
// bracket. Transcribed by hand from what they posted (screenshot, tweet,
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

// PGL Major Singapore 2026 (serie 11176), Stage 1 — from in-game Pick'em
// screenshots (pickems/ folder, 21 Nov 2026). Sticker logos: the purple swoosh
// is 9z and the green shield is Imperial (identified by elimination from the
// 16-team pool shown on the same screens).
const MAJOR = '11176'
const ingame = 'In-game Pick\'em screenshot, 21 Nov'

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
]
