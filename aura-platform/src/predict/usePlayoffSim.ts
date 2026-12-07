// Your playoff simulation, shared by the Pick'em panel and the bracket: click
// the team you think wins and it moves on. Same rules as the Swiss simulator:
// real results always override, the Pick'em is whatever the simulation says
// until the first match starts, then it freezes while you can keep simulating.
import { useMemo, useState } from 'react'
import type { BracketStage } from './api'
import type { StageMatch } from './bracketGraph'
import { playoffRounds } from './playoffOdds'
import { choose, emptyBracketPicks, sanitizeBracketPicks, simulate, type BracketPicks } from './playoffPickem'
import { isLocked } from './pickemRules'

const pickKey = (id: string) => `csodds.playoffpick.${id}`
const simKey = (id: string) => `csodds.playoffsim.${id}`
function load(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return null }
}
function save(key: string, v: unknown) {
  try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* private mode */ }
}

export interface PlayoffSim {
  rounds: StageMatch[][]
  /** the bracket as simulated: real winners, then yours */
  sim: BracketPicks
  /** your Pick'em */
  pickem: BracketPicks
  locked: boolean
  pick: (round: number, match: number, team: number) => void
  reset: () => void
}

/** Null when the stage isn't a single-elimination bracket. */
export function usePlayoffSim(stage: BracketStage): PlayoffSim | null {
  const rounds = useMemo(() => playoffRounds(stage.matches) as StageMatch[][] | null, [stage.matches])
  const [chosen, setChosen] = useState<unknown>(() => load(simKey(stage.tournamentId)) ?? load(pickKey(stage.tournamentId)))
  if (!rounds) return null
  const locked = isLocked(stage.matches)
  const sim = simulate(rounds, chosen)
  const keep = (next: BracketPicks) => {
    save(simKey(stage.tournamentId), next)
    if (!locked) save(pickKey(stage.tournamentId), next)
  }
  const update = (change: (now: BracketPicks) => BracketPicks) => setChosen((prev: unknown) => {
    const next = change(simulate(rounds, prev))
    keep(next)
    return next
  })
  return {
    rounds, sim, locked,
    pickem: locked ? sanitizeBracketPicks(load(pickKey(stage.tournamentId)), rounds) : sim,
    pick: (r, i, team) => update((now) => choose(now, r, i, team)),
    reset: () => update(() => emptyBracketPicks(rounds)),
  }
}
