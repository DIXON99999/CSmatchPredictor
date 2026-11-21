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

export const OUTSIDE_PICKS: OutsidePick[] = []
