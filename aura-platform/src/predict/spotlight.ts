// Which matches to spotlight at the top of the Matches page.
import { stageOf } from './stage'

export interface Featurable {
  matchId: string
  name: string
  scheduledAt: string
  probA: number | null
  live: unknown | null
  teamA: { name: string } | null
  teamB: { name: string } | null
}

const notStarted = <T extends Featurable>(ms: T[], now: number) =>
  ms.filter((m) => !m.live && Date.parse(m.scheduledAt) > now)
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))

/** Featured: the next grand final if one is scheduled, else the next match
 *  (callers pass the list for the current tier view). */
export function pickFeatured<T extends Featurable>(ms: T[], now = Date.now()): { match: T; reason: 'grand-final' | 'next' } | null {
  const upcoming = notStarted(ms, now)
  const gf = upcoming.find((m) => stageOf(m.name)?.level === 'gf')
  if (gf) return { match: gf, reason: 'grand-final' }
  return upcoming[0] ? { match: upcoming[0], reason: 'next' } : null
}
