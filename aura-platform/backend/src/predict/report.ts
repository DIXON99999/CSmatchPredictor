// Results report: "how is the model doing?" in one command.
//   bun --env-file=.env src/predict/report.ts            (settles missed matches first)
//   bun --env-file=.env src/predict/report.ts --no-settle --days 14 --last 200
// Grades like the History tab (live pick, else walk-forward replay pick).
import pg from 'pg'
import { catchUpSettle, closeIngestPool } from './ingest.js'
import {
  grade, summarize, groupBy, lastDays, latest, biggestUpsets, confidenceBucket, melbourneDay,
  CONFIDENCE_BUCKETS, type Graded, type ResultRow, type Summary,
} from './reportStats.js'

const arg = (name: string, def: number) => {
  const i = process.argv.indexOf(name)
  const v = i >= 0 ? Number(process.argv[i + 1]) : NaN
  return Number.isFinite(v) && v > 0 ? v : def
}
const DAYS = arg('--days', 7)
const LAST = arg('--last', 100)
const settle = !process.argv.includes('--no-settle')

const pct = (x: number) => (Number.isNaN(x) ? '—' : `${(x * 100).toFixed(1)}%`)
const line = (s: Summary) => ({
  record: `${s.hits}/${s.n}`,
  hit: pct(s.hitRate),
  expected: s.n ? `${s.expectedHits.toFixed(1)} (${pct(s.avgConfidence)})` : '—',
  z: s.n ? s.z.toFixed(1) : '—',
  logloss: s.n ? s.logLoss.toFixed(3) : '—',
})
const head = (t: string) => console.log(`\n── ${t} ${'─'.repeat(Math.max(0, 70 - t.length))}`)
const tierName = (g: Graded) => (g.tier1 ? 'Tier 1' : 'Other')

async function main() {
  if (settle) {
    try {
      const n = await catchUpSettle()
      console.log(`[report] settled ${n} prediction(s) that finished since the last settle`)
    } catch (e) {
      console.warn('[report] settle failed (showing stored data):', (e as Error).message)
    }
  }
  await closeIngestPool()

  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  const rows: ResultRow[] = (await pool.query(
    `SELECT r.match_id, r.finished_at, r.league, r.serie, r.tier, r.bo, r.forfeit,
            r.team_a_id, r.team_a_name, r.team_b_name, r.score_a, r.score_b, r.winner_id, r.replay_prob_a,
            p.prob_a, p.team_a_id AS p_team_a_id, p.model_version
     FROM results r LEFT JOIN predictions p ON p.match_id = r.match_id
     WHERE r.finished_at > NOW() - INTERVAL '120 days'`
  )).rows
  const state = (await pool.query(`SELECT key, at FROM ingest_state`).catch(() => ({ rows: [] }))).rows
  const upcoming = (await pool.query(
    `SELECT count(*)::int n FROM predictions WHERE status='upcoming'`)).rows[0].n
  await pool.end()

  const graded = rows.map(grade).filter((g): g is Graded => g != null)
  const newest = latest(graded, 1)[0]
  console.log(`Data: newest result ${newest ? newest.finishedAt : '—'}` +
    state.map((s: { key: string; at: Date }) => ` · last ${s.key} ${new Date(s.at).toISOString()}`).join('') +
    ` · ${upcoming} upcoming predictions`)
  console.log(`"expected" = hits the model's own confidence implies; z < −2 is worse than ` +
    `chance would explain if matches were independent (they aren't — same teams repeat).`)

  const recent = lastDays(graded, DAYS)
  const tiers = groupBy(graded, tierName)

  head(`Record — last ${DAYS} Melbourne days and last ${LAST} matches`)
  const table: Record<string, ReturnType<typeof line>> = {}
  for (const t of ['Tier 1', 'Other'] as const) {
    const all = tiers.get(t) ?? []
    const r = lastDays(all, DAYS)
    table[`${t} · ${DAYS}d`] = line(summarize(r))
    table[`${t} · ${DAYS}d live only`] = line(summarize(r.filter((g) => g.source === 'live')))
    table[`${t} · last ${LAST}`] = line(summarize(latest(all, LAST)))
  }
  console.table(table)

  head(`By league — last ${DAYS} days`)
  const leagues = [...groupBy(recent, (g) => `${tierName(g)} · ${g.row.league ?? '?'}`)]
    .sort((a, b) => b[1].length - a[1].length)
  console.table(Object.fromEntries(leagues.map(([k, xs]) => [k, line(summarize(xs))])))

  head(`By confidence — last ${LAST} per tier (forfeits excluded)`)
  const conf: Record<string, Record<string, string>> = {}
  for (const t of ['Tier 1', 'Other'] as const) {
    const xs = latest(tiers.get(t) ?? [], LAST).filter((g) => !g.row.forfeit)
    const by = groupBy(xs, (g) => confidenceBucket(g.confidence))
    conf[t] = Object.fromEntries(CONFIDENCE_BUCKETS.map((b) => {
      const s = summarize(by.get(b) ?? [])
      return [b, s.n ? `${s.hits}/${s.n} ${pct(s.hitRate)}` : '—']
    }))
  }
  console.table(conf)

  head(`Live picks by model version (all stored)`)
  const live = graded.filter((g) => g.source === 'live')
  const byModel = groupBy(live, (g) => `${g.row.model_version ?? '?'} · ${tierName(g)}`)
  console.table(Object.fromEntries([...byModel].sort().map(([k, xs]) => [k, line(summarize(xs))])))

  head(`Biggest upsets — last ${DAYS} days`)
  for (const g of biggestUpsets(recent, 10)) {
    const r = g.row
    const fav = g.probA >= 0.5 ? r.team_a_name : r.team_b_name
    console.log(`${melbourneDay(g.finishedAt)}  ${tierName(g).padEnd(6)} ${(g.confidence * 100).toFixed(0)}% ${fav}` +
      `  —  ${r.team_a_name} ${r.score_a}-${r.score_b} ${r.team_b_name}` +
      `  [${r.league ?? ''}${r.bo ? `, BO${r.bo}` : ''}${r.forfeit ? ', forfeit' : ''}, ${g.source}]`)
  }

  const ff = recent.filter((g) => g.row.forfeit).length
  if (ff) console.log(`\nNote: ${ff} forfeit(s) in the last ${DAYS} days are counted in the records above (as the site does).`)
}

main().then(() => process.exit(0)).catch((e) => { console.error('Fatal:', e); process.exit(1) })
