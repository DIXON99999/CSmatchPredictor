// A stage's teams and matches as stored in `event_stages` and served to the
// bracket page (pure, types only: the frontend's re-exported modules use it).
export interface BTeam { id: number; name: string; logo: string | null }
export interface StageMatch {
  id: number; name: string; status: string
  scheduledAt: string | null; endAt: string | null; bo: number | null
  winnerId: number | null; forfeit: boolean
  /** which earlier matches feed this one (bracket stages only) */
  prev: { type: 'winner' | 'loser'; matchId: number }[]
  teams: BTeam[]
  /** maps won, keyed by team id */
  scores: Record<string, number>
}
