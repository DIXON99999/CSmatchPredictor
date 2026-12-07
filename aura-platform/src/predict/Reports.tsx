import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  getReports, eventName,
  type DailyReport, type ReportMatch, type ReportRecord, type PickemSection, type PickZone, type CreatorStanding,
} from './api'
import { TeamLogo, Spinner, ErrorNote, CardLink } from './ui'
import { relativeDay, weekdayDate, clock } from './time'
import { usePoll } from './usePoll'

// Daily reports: one per Melbourne day, built by the backend (dailyReport.ts).
// Today's report keeps updating; a day locks once all its results are in.

/** A moment inside the Melbourne day (midday-ish), for the date helpers. */
const dayIso = (day: string) => `${day}T02:00:00Z`
const pct = (x: number) => `${Math.round(x * 100)}%`
const ZONE: Record<PickZone, string> = { '30': '3–0', adv: 'ADV', '03': '0–3', qf: 'QF', sf: 'SF', champ: '🏆' }

/** One chip per creator: a knockout can bust several of their picks at once. */
const byCreator = (xs: { who: string; zone: PickZone }[]) =>
  [...new Set(xs.map((x) => x.who))].map((who) => ({ who, zones: xs.filter((x) => x.who === who).map((x) => ZONE[x.zone]).join(' · ') }))
const CHAMPION_TONE = { correct: 'text-emerald-300', wrong: 'text-rose-400 line-through', pending: 'text-neutral-200' }

function recordTone(r: ReportRecord): string {
  if (!r.n) return 'text-neutral-500'
  const d = r.hits - r.expected
  return d >= 1 ? 'text-emerald-400' : d <= -1 ? 'text-rose-400' : 'text-neutral-300'
}

function DayStrip({ reports, day, onPick }: { reports: DailyReport[]; day: string; onPick: (d: string) => void }) {
  return (
    <div className="-mx-4 mb-6 overflow-x-auto px-4 pb-1">
      <div className="flex gap-2">
        {reports.map((r) => {
          const active = r.day === day
          return (
            <button
              key={r.day}
              type="button"
              onClick={() => onPick(r.day)}
              className={`shrink-0 rounded-xl px-3.5 py-2 text-left transition-colors ${
                active ? 'bg-white/10 ring-1 ring-white/15' : 'bg-white/[0.035] hover:bg-white/[0.06]'
              }`}
            >
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                {relativeDay(dayIso(r.day))}
                {!r.final && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" title="In progress" />}
              </div>
              <div className={`whitespace-nowrap font-display text-sm font-semibold ${active ? 'text-white' : 'text-neutral-300'}`}>
                {weekdayDate(dayIso(r.day))}
              </div>
              <div className={`font-display text-xs font-semibold tabular-nums ${recordTone(r.tier1)}`}>
                {r.tier1.n ? `${r.tier1.hits}/${r.tier1.n} tier 1` : <span className="text-neutral-600">no tier 1</span>}
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function RecordTile({ label, r }: { label: string; r: ReportRecord }) {
  return (
    <div className="min-w-[9rem] flex-1 rounded-xl bg-white/[0.035] px-4 py-3">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">{label}</div>
      {r.n ? (
        <>
          <div className="font-display text-xl font-bold tabular-nums text-white">
            {r.hits}<span className="text-neutral-500">/{r.n}</span>
            <span className={`ml-2 text-sm font-semibold ${recordTone(r)}`}>{pct(r.hits / r.n)}</span>
          </div>
          <div className="text-xs text-neutral-500">
            {r.expected.toFixed(1)} expected
            {r.unpriced > 0 && <> · {r.unpriced} not priced</>}
          </div>
        </>
      ) : (
        <div className="font-display text-xl font-bold text-neutral-600">—</div>
      )}
    </div>
  )
}

function PickBar({ m }: { m: ReportMatch }) {
  if (m.probA == null) return null
  return (
    <div className="flex items-center gap-2 font-display text-[11px] font-semibold tabular-nums">
      <span className={m.probA >= 0.5 ? 'text-emerald-400' : 'text-neutral-500'}>{pct(m.probA)}</span>
      <div className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-neutral-800/80">
        <div className="bg-emerald-500/90" style={{ width: `${m.probA * 100}%` }} />
        <div className="bg-sky-500/90" style={{ width: `${(1 - m.probA) * 100}%` }} />
      </div>
      <span className={m.probA < 0.5 ? 'text-sky-400' : 'text-neutral-500'}>{pct(1 - m.probA)}</span>
    </div>
  )
}

function MatchEntry({ m }: { m: ReportMatch }) {
  const aWon = m.winnerId === m.teamA.id
  const tone = m.correct == null ? 'bg-white/[0.035]' : m.correct ? 'bg-emerald-500/[0.08]' : 'bg-rose-500/[0.10]'
  const Side = ({ t, won, right }: { t: ReportMatch['teamA']; won: boolean; right?: boolean }) => (
    <div className={`flex min-w-0 flex-1 items-center gap-2.5 ${right ? 'flex-row-reverse text-right' : ''}`}>
      <TeamLogo name={t.name} logo={t.logo} size={32} />
      <span className={`truncate font-display font-semibold ${won ? 'text-white' : 'text-neutral-500'}`}>{t.name}</span>
    </div>
  )
  return (
    <div className={`rounded-2xl ${tone}`}>
      <CardLink to={`/match/${m.matchId}`} label={`${m.teamA.name} vs ${m.teamB.name}`}>
        <div className="px-4 pt-3">
          <div className="mb-2 flex items-center justify-between gap-3 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            <span className="truncate">{m.context ?? `${eventName(m.league, m.serie)}${m.name ? ` · ${m.name.replace(/:.*$/, '')}` : ''}`}</span>
            <span className="flex shrink-0 items-center gap-2">
              {m.bo && <span>BO{m.bo}</span>}
              {m.correct != null && (
                <span className={`rounded px-1.5 py-0.5 ${m.correct ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'}`}>
                  {m.correct ? '✓ Called' : m.forfeit ? '✗ Forfeit' : '✗ Upset'}
                </span>
              )}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <Side t={m.teamA} won={aWon} />
            <div className="shrink-0 font-display text-lg font-bold tabular-nums">
              <span className={aWon ? 'text-white' : 'text-neutral-500'}>{m.teamA.score ?? '–'}</span>
              <span className="mx-1.5 text-neutral-600">:</span>
              <span className={!aWon ? 'text-white' : 'text-neutral-500'}>{m.teamB.score ?? '–'}</span>
            </div>
            <Side t={m.teamB} won={!aWon} right />
          </div>
          <div className="mt-2.5"><PickBar m={m} /></div>
        </div>
      </CardLink>
      <div className="px-4 pb-3.5 pt-2.5 text-sm">
        <p className={m.correct === false ? 'font-medium text-rose-200' : 'text-neutral-300'}>{m.summary}</p>
        {m.reasons.length > 0 && (
          <ul className="mt-1.5 space-y-1 text-[13px] leading-snug text-neutral-400">
            {m.reasons.map((r) => (
              <li key={r} className="flex gap-2"><span className="text-neutral-600">•</span><span>{r}</span></li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

const STATUS: Record<CreatorStanding['status'], { label: string; cls: string }> = {
  passed: { label: 'Passed', cls: 'bg-emerald-500/20 text-emerald-300' },
  out: { label: 'Failed', cls: 'bg-rose-500/20 text-rose-300' },
  alive: { label: 'Alive', cls: 'bg-white/10 text-neutral-300' },
}

function PickemCard({ p }: { p: PickemSection }) {
  const verdicts = p.lines.filter((l) => /passed the stage|no longer reach|champion pick is out|called the champion/.test(l))
  return (
    <div className="rounded-2xl bg-white/[0.035] p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display font-semibold text-white">
          {eventName(p.league, p.serie)} · {p.stage} <span className="text-neutral-500">Pick'em</span>
        </h3>
        <Link to={`/event/${p.serieId}?stage=${p.tournamentId}`} className="text-xs font-medium text-emerald-400 hover:text-emerald-300">
          View bracket →
        </Link>
      </div>

      {p.changes.length > 0 && (
        <div className="space-y-2.5">
          {p.changes.map((c) => (
            <div key={c.team} className="flex gap-3">
              <TeamLogo name={c.team} logo={c.logo} size={30} />
              <div className="min-w-0 flex-1">
                <div className="text-sm">
                  <span className="font-display font-semibold text-white">{c.team}</span>
                  <span className="ml-2 font-display text-xs font-semibold tabular-nums text-neutral-400">{c.record}</span>
                  {c.fate && <span className="ml-2 rounded bg-white/10 px-1.5 py-0.5 text-[11px] font-semibold text-neutral-200">{c.fate}</span>}
                  {c.results.length > 0 && <span className="ml-2 text-xs text-neutral-500">{c.results.join(', ')}</span>}
                </div>
                {(c.busted.length > 0 || c.hit.length > 0) && (
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {byCreator(c.busted).map((b) => (
                      <span key={`b${b.who}`} className="rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-medium text-rose-300">
                        ✗ {b.who} <span className="text-rose-400/70">{b.zones}</span>
                      </span>
                    ))}
                    {byCreator(c.hit).map((h) => (
                      <span key={`h${h.who}`} className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300">
                        ✓ {h.who} <span className="text-emerald-400/70">{h.zones}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {verdicts.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm text-neutral-300">
          {verdicts.map((l) => <li key={l}>{l}</li>)}
        </ul>
      )}

      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
              <th className="pb-1.5 pr-3 font-semibold">Creator</th>
              <th className="pb-1.5 pr-3 text-right font-semibold">Correct</th>
              <th className="pb-1.5 pr-3 text-right font-semibold">Wrong</th>
              <th className="pb-1.5 pr-3 text-right font-semibold">Open</th>
              <th className="pb-1.5 pr-3 text-right font-semibold">This day</th>
              <th className={`pb-1.5 font-semibold ${p.playoffs ? 'text-right' : ''}`}>{p.playoffs ? 'Champion pick' : ''}</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {p.standings.map((s) => (
              <tr key={s.who} className="border-t border-white/5">
                <td className="py-1.5 pr-3 font-medium text-neutral-200" title={s.unknown.length ? `Unmatched picks: ${s.unknown.join(', ')}` : undefined}>
                  {s.who}{s.unknown.length > 0 && <span className="ml-1 text-amber-400">*</span>}
                </td>
                <td className="py-1.5 pr-3 text-right text-emerald-300">{s.correct}</td>
                <td className="py-1.5 pr-3 text-right text-rose-300">{s.wrong}</td>
                <td className="py-1.5 pr-3 text-right text-neutral-400">{s.pending}</td>
                <td className="py-1.5 pr-3 text-right text-xs text-neutral-400">
                  {s.todayCorrect > 0 && <span className="text-emerald-400">+{s.todayCorrect}</span>}
                  {s.todayCorrect > 0 && s.todayWrong > 0 && ' '}
                  {s.todayWrong > 0 && <span className="text-rose-400">−{s.todayWrong}</span>}
                  {!s.todayCorrect && !s.todayWrong && <span className="text-neutral-600">—</span>}
                </td>
                <td className="py-1.5 text-right">
                  {!p.playoffs ? (
                    <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${STATUS[s.status].cls}`}>
                      {STATUS[s.status].label}{s.statusNew && s.status !== 'alive' ? ' today' : ''}
                    </span>
                  ) : s.champion ? (
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold">
                      <TeamLogo name={s.champion.team} logo={s.champion.logo} size={18} />
                      <span className={CHAMPION_TONE[s.champion.grade]}>{s.champion.team}</span>
                    </span>
                  ) : <span className="text-neutral-600">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-[11px] text-neutral-600">{p.playoffs ? '' : '5 correct picks pass the stage. '}Picks are from creators' posted Pick'ems.</p>
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-7">
      <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-neutral-500">{title}</h2>
      {children}
    </section>
  )
}

function ReportView({ r }: { r: DailyReport }) {
  // tier-1 matches grouped by event, in the order they finished
  const events = useMemo(() => {
    const out: { key: string; name: string; rows: ReportMatch[] }[] = []
    for (const m of r.matches) {
      const key = `${m.league}|${m.serie}`
      const g = out.find((x) => x.key === key)
      if (g) g.rows.push(m)
      else out.push({ key, name: eventName(m.league, m.serie), rows: [m] })
    }
    return out
  }, [r.matches])

  return (
    <article>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="font-display text-xl font-bold tracking-tight">
          {relativeDay(dayIso(r.day))} · {weekdayDate(dayIso(r.day))}
        </h2>
        {r.final ? (
          <span className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-neutral-300">Final</span>
        ) : (
          <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-amber-300"
            title="Keeps updating until the day is over and all its results are in">
            In progress · updated {clock(r.generatedAt)}
          </span>
        )}
      </div>

      <ul className="space-y-1.5 text-[15px] leading-relaxed text-neutral-200">
        {r.headline.map((h) => <li key={h}>{h}</li>)}
      </ul>

      <div className="mt-5 flex flex-wrap gap-3">
        <RecordTile label="Tier 1" r={r.tier1} />
        <RecordTile label="Other" r={r.other} />
      </div>

      {r.pickems.length > 0 && (
        <Section title="Pick'em impact">
          <div className="space-y-3">{r.pickems.map((p) => <PickemCard key={p.tournamentId} p={p} />)}</div>
        </Section>
      )}

      {events.map((e) => (
        <Section key={e.key} title={`Tier 1 · ${e.name}`}>
          <div className="grid gap-2.5">{e.rows.map((m) => <MatchEntry key={m.matchId} m={m} />)}</div>
        </Section>
      ))}

      {(r.other.n > 0 || r.otherUpsets.length > 0) && (
        <Section title="Other matches · biggest upsets">
          {r.otherUpsets.length ? (
            <div className="grid gap-2.5">{r.otherUpsets.map((m) => <MatchEntry key={m.matchId} m={m} />)}</div>
          ) : (
            <p className="text-sm text-neutral-500">No upsets outside tier 1.</p>
          )}
        </Section>
      )}
    </article>
  )
}

export default function Reports() {
  const [data, setData] = useState<DailyReport[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [sp, setSp] = useSearchParams()
  const load = useCallback(() => { getReports().then(setData).catch((e) => setErr(String(e))) }, [])
  useEffect(load, [load])
  // keep an open day current while the page is up (the backend rebuilds on each request)
  usePoll(!!data?.some((r) => !r.final), load, 60_000)

  if (err) return <ErrorNote msg={err} />
  if (!data) return <Spinner label="Building reports…" />

  const day = sp.get('day') ?? data[0]?.day
  const report = data.find((r) => r.day === day) ?? data[0]

  return (
    <div>
      <div className="mb-5">
        <h1 className="font-display text-2xl font-bold tracking-tight">Daily reports</h1>
        <p className="mt-1 text-sm text-neutral-500">
          How each day's results compared with the model's picks, why the upsets happened, and what they did to creators' Pick'ems.
          Days run on Melbourne time; a day locks once all its results are in.
        </p>
      </div>
      {data.length === 0 ? (
        <div className="rounded-2xl border border-white/8 bg-white/[0.025] p-8 text-center text-sm text-neutral-400">
          No reports yet. They're built automatically as results come in.
        </div>
      ) : (
        <>
          <DayStrip reports={data} day={report.day} onPick={(d) => setSp(d === data[0].day ? {} : { day: d }, { replace: true })} />
          <ReportView key={report.day} r={report} />
        </>
      )}
    </div>
  )
}
