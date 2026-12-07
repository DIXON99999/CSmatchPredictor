// Playoff Pick'em panel, the bracket-stage twin of the Swiss one: your picks
// (click a logo here or a team in the bracket; usePlayoffSim), and on
// demand a line each for you, the model and the pundits. Rounds are colour
// coded: quarterfinals blue, semifinals violet, champion gold.
import { useMemo, useState, type ReactNode } from 'react'
import type { BracketStage, StageOdds } from './api'
import type { BTeam } from './bracketGraph'
import { predictPlayoffs } from './playoffOdds'
import {
  bracketPickCount, bracketTeams, entrants, gradeRound, picksFromNames, playoffLists, scoreBracket, sharedPicks,
  type BracketPicks,
} from './playoffPickem'
import { lockTime, type Grade } from './pickemRules'
import { PLAYOFF_PICKS, teamIdByName } from './pickemPredictions'
import { TeamLogo } from './ui'
import { dayAndClock } from './time'
import type { PlayoffSim } from './usePlayoffSim'

const pct = (x: number) => (x > 0 && x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`)

interface Tone { label: string; reach: string; text: string; box: string; chosen: string }
/** Counted back from the final: champion, semifinals, quarterfinals. */
const TONES: Tone[] = [
  { label: '🏆 Champion', reach: 'Title', text: 'text-[#ffc93c]', box: 'bg-[#ffc93c]/10 ring-[#ffc93c]/40', chosen: 'ring-2 ring-[#ffc93c] bg-[#ffc93c]/20' },
  { label: 'Semis', reach: 'Final', text: 'text-violet-300', box: 'bg-violet-500/10 ring-violet-400/30', chosen: 'ring-2 ring-violet-400 bg-violet-500/20' },
  { label: 'Quarters', reach: 'Semis', text: 'text-sky-300', box: 'bg-sky-500/10 ring-sky-400/30', chosen: 'ring-2 ring-sky-400 bg-sky-500/20' },
]
const toneOf = (r: number, rounds: number) => TONES[Math.min(rounds - 1 - r, TONES.length - 1)]

const GRADE_RING: Record<Grade, string> = {
  correct: 'ring-2 ring-emerald-400 bg-emerald-500/20',
  wrong: 'ring-2 ring-rose-400 bg-rose-500/15 opacity-60',
  pending: 'ring-1 ring-white/20 bg-neutral-800',
}

function Circle({ team, ring, size = 28 }: { team: BTeam | null; ring: string; size?: number }) {
  if (!team) return <span className="grid shrink-0 place-items-center rounded-full border border-dashed border-white/20 text-xs text-neutral-600" style={{ width: size, height: size }}>?</span>
  return (
    <span className={`grid shrink-0 place-items-center rounded-full transition ${ring}`} style={{ width: size, height: size }}>
      <TeamLogo name={team.name} logo={team.logo} size={Math.round(size * 0.62)} />
    </span>
  )
}

export default function PlayoffPicks({ stage, play, pickOdds, serieId }: {
  stage: BracketStage; play: PlayoffSim; pickOdds?: StageOdds; serieId: string
}) {
  const { rounds, pickem: picks, locked, pick, reset } = play
  const n = rounds.length
  const teams = bracketTeams(rounds)
  const teamById = new Map(teams.map((t) => [t.id, t]))
  const locks = lockTime(stage.matches)
  const total = rounds.flat().length
  const count = bracketPickCount(picks)
  const canReset = rounds.some((round, r) => round.some((m, i) => m.status !== 'finished' && play.sim[r][i] != null))

  const [compare, setCompare] = useState(false)
  const model = useMemo(() => (pickOdds ? predictPlayoffs(stage.matches, pickOdds.odds) : null), [stage.matches, pickOdds])
  const modelPicks: BracketPicks | null = model && rounds.map((_, r) => model.picks.filter((p) => p.round === r).map((p) => p.pick.id))

  const outside = PLAYOFF_PICKS
    .filter((o) => o.serie === serieId && o.stage.toLowerCase() === stage.name.toLowerCase())
    .map((o) => ({
      who: o.who, source: o.source,
      ...picksFromNames(rounds, playoffLists(o, n), (name) => teamIdByName(teams, name)),
    }))

  const started = rounds.flat().some((m) => m.status === 'finished')
  const tally = scoreBracket(rounds, picks)

  /** One round of somebody's picks, in its round colour. */
  const group = (from: BracketPicks, r: number) => (
    <span className={`inline-flex gap-1 rounded-full p-1 ring-1 ${toneOf(r, n).box}`}>
      {from[r].map((id, i) => {
        const t = id != null ? teamById.get(id) ?? null : null
        const g = t ? gradeRound(rounds, r, t.id) : 'pending'
        return (
          <span key={i} title={t ? `${t.name}${g !== 'pending' ? ` · ${g}` : ''}` : 'No pick'}>
            <Circle team={t} ring={GRADE_RING[g]} />
          </span>
        )
      })}
    </span>
  )

  const heading = (r: number) => (
    <div className={`mb-1 text-[10px] font-bold uppercase tracking-wider ${toneOf(r, n).text}`}>{toneOf(r, n).label}</div>
  )

  /** Your line while picking: every match as a pair of logos. */
  const picker = () => (
    <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
      {rounds.map((round, r) => (
        <div key={r}>
          <div className={`mb-1 text-[10px] font-bold uppercase tracking-wider ${toneOf(r, n).text}`}>{r === n - 1 ? 'Final → champion' : toneOf(r, n).label}</div>
          <div className="flex gap-1.5">
            {round.map((m, i) => (
              <span key={m.id} className={`inline-flex gap-1 rounded-full p-1 ring-1 ${toneOf(r, n).box}`}>
                {entrants(rounds, picks, r, i).map((t, side) => {
                  if (!t) return <Circle key={side} team={null} ring="" size={30} />
                  const chosen = picks[r][i] === t.id
                  return (
                    <button key={t.id} type="button" onClick={() => pick(r, i, t.id)} aria-pressed={chosen} title={t.name}
                      aria-label={chosen ? `${t.name} picked. Click to undo` : `Pick ${t.name}`}
                      className={`rounded-full ${picks[r][i] != null && !chosen ? 'opacity-35 grayscale hover:opacity-80' : ''}`}>
                      <Circle team={t} size={30} ring={chosen ? toneOf(r, n).chosen : 'bg-neutral-800 ring-1 ring-white/15 hover:ring-white/50'} />
                    </button>
                  )
                })}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  )

  const row = (key: string, who: ReactNode, p: BracketPicks, note?: ReactNode, isModel = false) => {
    const sc = scoreBracket(rounds, p)
    return (
      <tr key={key} className="border-t border-white/5 align-middle">
        <td className="py-1.5 pr-3">
          <div className="text-[12px] font-semibold text-white">{who}</div>
          {note && <div className="text-[10px] text-neutral-500">{note}</div>}
        </td>
        {rounds.map((_, r) => <td key={r} className="py-1.5 pr-3">{group(p, r)}</td>)}
        <td className="whitespace-nowrap py-1.5 text-right text-[11px] tabular-nums">
          {started
            ? <><span className="text-emerald-300">{sc.correct} ✓</span> <span className="text-rose-300">{sc.wrong} ✗</span></>
            : !isModel && modelPicks ? <span className="text-neutral-400">{sharedPicks(p, modelPicks)}/{total} as model</span>
            : <span className="text-neutral-600">—</span>}
        </td>
      </tr>
    )
  }

  return (
    <div className="mb-5 rounded-2xl bg-white/[0.03] p-3 ring-1 ring-white/10">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">Your Pick'em · {count}/{total}</h3>
        <span className="flex items-center gap-3">
          <span className="text-[10px] text-neutral-600" aria-live="polite">
            {locked
              ? count ? <><span className="text-emerald-300">{tally.correct} correct</span> · <span className="text-rose-300">{tally.wrong} wrong</span> · frozen</> : 'Locked: the playoffs have started'
              : <>Click a logo or a team in the bracket{locks ? <> · locks {dayAndClock(locks).replace(/^In /, 'in ')}</> : null}</>}
          </span>
          {canReset && (
            <button type="button" onClick={reset}
              className="rounded-lg bg-white/5 px-3 py-1.5 text-xs font-medium text-neutral-300 hover:bg-white/10 hover:text-white">
              Reset simulation
            </button>
          )}
          {(model || outside.length > 0) && (
            <button type="button" onClick={() => setCompare((v) => !v)} aria-expanded={compare}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                compare ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40' : 'bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
              }`}>
              {compare ? 'Hide predictions' : 'Model & pundit predictions'}
            </button>
          )}
        </span>
      </div>

      {!locked ? picker() : (
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          {rounds.map((_, r) => <div key={r}>{heading(r)}{group(picks, r)}</div>)}
        </div>
      )}

      {compare && (
        <div className="mt-4 border-t border-white/10 pt-3">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left">
              <thead>
                <tr className="text-[10px] font-bold uppercase tracking-wider">
                  <th className="pb-1 text-neutral-500">Who</th>
                  {rounds.map((_, r) => <th key={r} className={`pb-1 pr-3 ${toneOf(r, n).text}`}>{toneOf(r, n).label}</th>)}
                  <th className="pb-1 text-right text-neutral-500">{started ? 'Score' : 'vs model'}</th>
                </tr>
              </thead>
              <tbody>
                {row('you', 'You', picks, count < total ? `${count}/${total} picked` : undefined)}
                {modelPicks && row('model', <>Model<span className="font-normal text-neutral-500"> · {pickOdds!.model}</span></>, modelPicks,
                  pickOdds!.locked ? 'locked to pre-playoff ratings' : 'locks when the playoffs start', true)}
                {outside.map((o, i) => row(`o${i}`, o.who, o.picks,
                  <>{o.source}{o.rejected.length ? <span className="text-amber-400"> · unmatched: {o.rejected.join(', ')}</span> : null}</>))}
              </tbody>
            </table>
          </div>
          {outside.length === 0 && <p className="mt-2 text-[11px] text-neutral-600">No pundit predictions added for the playoffs yet.</p>}
          {model && (
            <details className="mt-3">
              <summary className="cursor-pointer text-[11px] font-semibold text-neutral-400 hover:text-white">Model's chances per team</summary>
              <table className="mt-2 w-full max-w-md text-[12px] tabular-nums">
                <thead>
                  <tr className="text-[10px] uppercase tracking-wider text-neutral-500">
                    <th className="pb-1 text-left font-bold">Chance to reach</th>
                    {rounds.map((_, r) => <th key={r} className={`w-16 pb-1 text-right font-bold ${toneOf(r, n).text}`}>{toneOf(r, n).reach}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {model.teams.map((t) => (
                    <tr key={t.team.id} className="border-t border-white/5">
                      <td className="py-1"><span className="flex items-center gap-2"><TeamLogo name={t.team.name} logo={t.team.logo} size={18} />{t.team.name}</span></td>
                      {t.reach.map((x, i) => <td key={i} className="py-1 text-right text-neutral-300">{pct(x)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </div>
      )}
    </div>
  )
}
