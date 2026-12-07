// Single-elimination brackets and Pick'ems on them (pure, no imports: the
// bracket page uses this too, via src/predict/playoffOdds.ts / playoffPickem.ts,
// and the daily reports grade creators with it).
// picks[r][i] is the team picked to win match i of round r.

export interface BracketMatch {
  id: number
  status: string
  winnerId: number | null
  prev: { type: 'winner' | 'loser'; matchId: number }[]
  teams: { id: number }[]
}
export type BracketPicks = (number | null)[][]
export type Grade = 'correct' | 'wrong' | 'pending'

export interface BracketNode<M> { m: M; round: number; kids: BracketNode<M>[] }

/** The winners' tree ending in the final, or null when the stage isn't a plain
 *  single-elimination bracket (a 3rd-place match is left out). */
export function bracketTree<M extends BracketMatch>(matches: M[]): BracketNode<M> | null {
  const byId = new Map(matches.map((m) => [m.id, m]))
  const feeds = new Set(matches.flatMap((m) => m.prev.map((p) => p.matchId)))
  const finals = matches.filter((m) => !feeds.has(m.id) && m.prev.length > 0 && m.prev.every((p) => p.type === 'winner'))
  if (finals.length !== 1) return null
  const used = new Set<number>()
  const build = (m: M): BracketNode<M> | null => {
    if (used.has(m.id)) return null
    used.add(m.id)
    if (m.prev.length === 0) return m.teams.length === 2 ? { m, round: 0, kids: [] } : null
    if (m.prev.length !== 2 || m.prev.some((p) => p.type !== 'winner')) return null
    const kids: BracketNode<M>[] = []
    for (const p of m.prev) {
      const child = byId.get(p.matchId)
      const node = child && build(child)
      if (!node) return null
      kids.push(node)
    }
    return kids[0].round === kids[1].round ? { m, round: kids[0].round + 1, kids } : null
  }
  return build(finals[0])
}

/** The bracket's matches round by round, each round in drawn order (match i of
 *  a round is fed by matches 2i and 2i + 1 of the one before). Null when the
 *  stage isn't a single-elimination bracket. */
export function playoffRounds<M extends BracketMatch>(matches: M[]): M[][] | null {
  const root = bracketTree(matches)
  if (!root) return null
  const out: M[][] = Array.from({ length: root.round + 1 }, () => [])
  const walk = (n: BracketNode<M>) => { n.kids.forEach(walk); out[n.round].push(n.m) }
  walk(root)
  return out
}

export const emptyBracketPicks = (rounds: BracketMatch[][]): BracketPicks => rounds.map((r) => r.map(() => null))

/** A posted Pick'em's names as one list per round of an `n`-round bracket. */
export function playoffLists(p: { qf: string[]; sf: string[]; champion: string }, n: number): string[][] {
  const lists = [p.qf, p.sf, [p.champion]]
  return n >= 3 ? [...Array.from({ length: n - 3 }, () => [] as string[]), ...lists] : lists.slice(-n)
}

/** Someone's list of winners per round (any order) → picks lined up with the
 *  bracket. `rejected` = names that aren't in it, or a second pick for the same
 *  match. */
export function picksFromNames(
  rounds: BracketMatch[][], names: string[][], idOf: (name: string) => number | undefined,
): { picks: BracketPicks; rejected: string[] } {
  const picks = emptyBracketPicks(rounds)
  const rejected: string[] = []
  const first = new Map(rounds[0].flatMap((m, i) => m.teams.map((t) => [t.id, i] as const)))
  names.slice(0, rounds.length).forEach((list, r) => {
    for (const name of list) {
      const id = idOf(name)
      const at = id == null ? undefined : first.get(id)
      const slot = at == null ? undefined : at >> r
      if (id == null || slot == null || picks[r][slot] != null) rejected.push(name)
      else picks[r][slot] = id
    }
  })
  return { picks, rejected }
}

/** Did the team win its round-r match? Wrong as soon as it's knocked out. */
export function gradeRound(rounds: BracketMatch[][], r: number, team: number): Grade {
  for (let round = 0; round <= r; round++) {
    const m = rounds[round].find((x) => x.status === 'finished' && x.winnerId != null && x.teams.some((t) => t.id === team))
    if (!m) continue
    if (m.winnerId !== team) return 'wrong'
    if (round === r) return 'correct'
  }
  return 'pending'
}
