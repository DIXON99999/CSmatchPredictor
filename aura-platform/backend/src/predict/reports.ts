// Daily reports: build from the DB and store one per Melbourne day in
// `daily_reports`. Days still open (today, or a day whose results may not all
// be in yet) are rebuilt whenever new data lands; once final they never change.
// Called after every scheduler refresh and when the Reports page asks.
// Pure logic: dailyReport.ts.
import { pool } from '../db/index.js'
import { grade, melbourneDay } from './reportStats.js'
import { OUTSIDE_PICKS, PLAYOFF_PICKS } from './creatorPicks.js'
import { canonicalId } from './teamAliases.js'
import { stageEndedAt } from './stageSummary.js'
import {
  buildDailyReport, daysToBuild, dayStart, dayEnd, isDayFinal, needsFacts, teamFacts, headToHead,
  type DailyReport, type LogRow, type MatchFacts, type ReportRow, type StageInput,
} from './dailyReport.js'

let tableReady: Promise<unknown> | null = null
const ensureTable = () => (tableReady ??= pool.query(`
  CREATE TABLE IF NOT EXISTS daily_reports (
    day TEXT PRIMARY KEY,
    final BOOLEAN NOT NULL DEFAULT FALSE,
    report JSONB NOT NULL,
    generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`))

async function ingestState(): Promise<{ settle: Date | null; backfill: Date | null }> {
  const rows = (await pool.query(`SELECT key, at FROM ingest_state`).catch(() => ({ rows: [] as any[] }))).rows
  const at = (k: string) => { const r = rows.find((x) => x.key === k); return r ? new Date(r.at) : null }
  return { settle: at('settle'), backfill: at('backfill') }
}

/** Build one day's report from what the DB holds now. */
export async function buildDay(day: string, now: Date, state: { settle: Date | null; backfill: Date | null }): Promise<DailyReport> {
  const start = dayStart(day), end = dayEnd(day)

  // stages that could hold this day's matches (context lines, Pick'ems, summaries)
  const stages: StageInput[] = (await pool.query(
    `SELECT s.tournament_id, s.serie_id, s.league, s.serie, s.name, s.has_bracket, s.matches, o.odds, o.model_version
     FROM event_stages s LEFT JOIN stage_odds o USING (tournament_id)
     WHERE s.begin_at IS NULL OR (s.begin_at < $2 AND s.begin_at > $1::timestamptz - INTERVAL '45 days')`,
    [start, end],
  ).catch(() => ({ rows: [] as any[] }))).rows.map((s) => ({
    serieId: String(s.serie_id), tournamentId: String(s.tournament_id), league: s.league, serie: s.serie,
    name: s.name, hasBracket: !!s.has_bracket, matches: s.matches || [],
    ...(s.odds && { odds: { odds: s.odds, model: s.model_version } }),
  }))
  // a stage that finished today is summed up over all its matches, not just today's
  const summed = new Set(stages
    .filter((s) => { const at = stageEndedAt(s); return at != null && at >= start.getTime() && at < end.getTime() })
    .flatMap((s) => s.matches.map((m) => String(m.id))))

  const rows: ReportRow[] = (await pool.query(
    `SELECT r.match_id, r.name, r.finished_at, r.league, r.serie, r.tier, r.bo, r.forfeit,
            r.team_a_id, r.team_a_name, r.team_a_logo, r.team_b_id, r.team_b_name, r.team_b_logo,
            r.score_a, r.score_b, r.winner_id, r.replay_prob_a,
            p.prob_a, p.team_a_id AS p_team_a_id, p.model_version
     FROM results r LEFT JOIN predictions p ON p.match_id = r.match_id
     WHERE (r.finished_at >= $1 AND r.finished_at < $2) OR r.match_id = ANY($3::bigint[])`,
    [start, end, [...summed]],
  )).rows

  // pre-match facts for the matches that get a write-up
  const need = rows.filter((r) => needsFacts(r) || summed.has(String(r.match_id)))
  // match_log and team_ratings are stored under current ids (teamAliases.ts)
  const current = (id: unknown) => String(canonicalId(Number(id)))
  const teamIds = [...new Set(need.flatMap((r) => [current(r.team_a_id), current(r.team_b_id)]))]
  const facts = new Map<string, MatchFacts>()
  if (teamIds.length) {
    const log: LogRow[] = (await pool.query(
      `SELECT match_id, played_at, team_a_id, team_b_id, winner_id, elo_a_after, elo_b_after, forfeit
       FROM match_log
       WHERE (team_a_id = ANY($1::bigint[]) OR team_b_id = ANY($1::bigint[]))
         AND played_at < $2 AND played_at > $2::timestamptz - INTERVAL '400 days'`,
      [teamIds, end],
    ).catch(() => ({ rows: [] as LogRow[] }))).rows
    const regions = new Map<string, string | null>((await pool.query(
      `SELECT team_id, region FROM team_ratings WHERE team_id = ANY($1::bigint[])`, [teamIds],
    )).rows.map((r) => [String(r.team_id), r.region ?? null]))
    for (const r of need) {
      const own = log.find((l) => String(l.match_id) === String(r.match_id))
      // match_log has the scheduled start; fall back to the finish time
      const before = new Date(own?.played_at ?? r.finished_at!).getTime()
      facts.set(String(r.match_id), {
        a: teamFacts(log, current(r.team_a_id), r.match_id, before),
        b: teamFacts(log, current(r.team_b_id), r.match_id, before),
        h2h: headToHead(log, current(r.team_a_id), current(r.team_b_id), r.match_id, before),
        regionA: regions.get(current(r.team_a_id)) ?? null,
        regionB: regions.get(current(r.team_b_id)) ?? null,
      })
    }
  }

  const unpriced = rows.filter((r) => r.winner_id != null && !grade(r)).length
  return buildDailyReport({
    day, final: isDayFinal(day, now, state.settle, state.backfill, unpriced), generatedAt: now,
    rows, facts, stages, picks: OUTSIDE_PICKS, playoffPicks: PLAYOFF_PICKS,
  })
}

let inFlight: Promise<number> | null = null
let lastKey = ''
let lastAt = 0
/** rebuild anyway this often, even with no new data (cheap; keeps "final" honest) */
const REBUILD_EVERY_MS = 30 * 60_000

/** Rebuild every open day up to today. Skipped when nothing has changed since
 *  the last build (same settle/backfill/stage timestamps, same day) and it ran
 *  < 30 min ago, unless `force`. Returns the number of days built. */
export function refreshReports(force = false, now = new Date()): Promise<number> {
  return (inFlight ??= (async () => {
    try {
      await ensureTable()
      const state = await ingestState()
      const stagesAt = (await pool.query(`SELECT MAX(updated_at) AS at FROM event_stages`).catch(() => ({ rows: [{ at: null }] }))).rows[0].at
      const key = `${state.settle?.toISOString()}|${state.backfill?.toISOString()}|${stagesAt ? new Date(stagesAt).toISOString() : ''}|${melbourneDay(now)}`
      if (!force && key === lastKey && now.getTime() - lastAt < REBUILD_EVERY_MS) return 0
      const stored = (await pool.query(`SELECT day, final FROM daily_reports`)).rows as { day: string; final: boolean }[]
      const days = daysToBuild(melbourneDay(now), stored)
      for (const day of days) {
        const report = await buildDay(day, now, state)
        await pool.query(
          `INSERT INTO daily_reports (day, final, report, generated_at) VALUES ($1, $2, $3, $4)
           ON CONFLICT (day) DO UPDATE SET final=EXCLUDED.final, report=EXCLUDED.report, generated_at=EXCLUDED.generated_at
           WHERE NOT daily_reports.final`,
          [day, report.final, JSON.stringify(report), now],
        )
      }
      lastKey = key
      lastAt = now.getTime()
      return days.length
    } finally {
      inFlight = null
    }
  })())
}

/** Stored reports, newest day first. */
export async function listReports(limit = 60): Promise<DailyReport[]> {
  await ensureTable()
  return (await pool.query(`SELECT report FROM daily_reports ORDER BY day DESC LIMIT $1`, [limit])).rows.map((r) => r.report)
}
