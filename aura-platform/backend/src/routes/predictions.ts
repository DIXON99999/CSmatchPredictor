import { Hono } from 'hono'
import { pool } from '../db/index.js'
import { orientProbA, explainPrediction, formString, pairKey, modelProb, type H2HMap } from '../predict/logic.js'
import { canonicalId, withCanonicalIds } from '../predict/teamAliases.js'
import { CURRENT_MODEL, MODELS } from '../predict/model.js'
import { START, type Rating, type Ratings } from '../predict/elo.js'
import { pairOdds, servedOdds, stageTeamIds, type ServedOdds, type StoredOdds } from '../predict/stageOdds.js'
import type { PSMatch } from '../predict/pandascore.js'
import { refreshReports, listReports } from '../predict/reports.js'

const app = new Hono()

// team_ratings row → model Rating (region + offset snapshot included, for elo-v4)
const RATING_COLS = 'team_id, name, map_elo, form_elo, games, region, region_off'
const ratingOf = (row: any): Rating => ({
  elo: row.map_elo, formElo: row.form_elo ?? row.map_elo, games: row.games, name: row.name,
  region: row.region ?? undefined, regionOff: row.region_off ?? undefined,
})

// Tier 1 = PandaScore tournament tier S or A (keep in sync with ingest.ts).
function tierClause(tier: string | undefined, col = 'tier'): string {
  const isTier1 = `LOWER(COALESCE(${col}, '')) IN ('s', 'a')`
  if (tier === 'tier1') return `AND ${isTier1}`
  if (tier === 'other') return `AND NOT ${isTier1}`
  return ''
}

// Upcoming matches with model predictions (served from DB, never the live API).
// ?tier=tier1|other filters by tournament tier.
app.get('/upcoming', async (c) => {
  const rows = (await pool.query(
    `SELECT match_id, name, scheduled_at, league, serie, bo, tier,
            team_a_id, team_a_name, team_a_elo, team_a_games, team_a_logo,
            team_b_id, team_b_name, team_b_elo, team_b_games, team_b_logo,
            prob_a, model_version, stream_url, maps, status,
            live_score_a, live_score_b, live_maps, live_prob_a, live_updated_at
     FROM predictions
     WHERE ((status = 'upcoming' AND scheduled_at > NOW() - INTERVAL '3 hours')
            -- live rows the poller has touched recently (a stuck row ages out)
            OR (status = 'live' AND live_updated_at > NOW() - INTERVAL '6 hours'))
       ${tierClause(c.req.query('tier'))}
     ORDER BY (status = 'live') DESC, scheduled_at ASC
     LIMIT 100`
  )).rows
  return c.json(rows.map((r) => ({
    matchId: String(r.match_id),
    name: r.name,
    scheduledAt: r.scheduled_at,
    league: r.league,
    serie: r.serie || null,
    bo: r.bo,
    tier: r.tier || null,
    streamUrl: r.stream_url,
    model: r.model_version,
    maps: r.maps || null,
    // team is null while still to be determined; prob is null until both are known
    teamA: teamOf(r, 'a'),
    teamB: teamOf(r, 'b'),
    // pre-match prediction (what the model said before the start)
    probA: r.prob_a ?? null,
    probB: r.prob_a == null ? null : 1 - r.prob_a,
    live: liveOf(r),
  })))
})

/** Live block for a predictions row, or null when the match isn't live. */
function liveOf(r: any) {
  if (r?.status !== 'live') return null
  return {
    scoreA: r.live_score_a ?? 0,
    scoreB: r.live_score_b ?? 0,
    maps: r.live_maps || [],
    probA: r.live_prob_a ?? null,
    updatedAt: r.live_updated_at,
  }
}

function teamOf(r: any, side: 'a' | 'b') {
  const id = r[`team_${side}_id`]
  if (id == null) return null
  const elo = r[`team_${side}_elo`]
  return {
    id: String(id), name: r[`team_${side}_name`], logo: r[`team_${side}_logo`] || null,
    elo: elo == null ? null : Math.round(elo), games: r[`team_${side}_games`] ?? 0,
  }
}

// Running + upcoming tier-1 events (one per serie), soonest first.
app.get('/events', async (c) => {
  const rows = (await pool.query(
    `SELECT * FROM tier1_events WHERE end_at IS NULL OR end_at > NOW() - INTERVAL '1 day'
     ORDER BY live DESC, begin_at ASC NULLS LAST LIMIT 12`
  ).catch(() => ({ rows: [] as any[] }))).rows // table appears after the first refresh
  return c.json(rows.map((r) => ({
    id: String(r.serie_id),
    league: r.league, serie: r.serie, tier: r.tier, region: r.region, prizepool: r.prizepool,
    beginAt: r.begin_at, endAt: r.end_at, live: r.live,
    stages: r.stages || [], teams: r.teams || [],
  })))
})

// Model accuracy over settled predictions — the public trust page.
app.get('/accuracy', async (c) => {
  const overall = (await pool.query(
    `SELECT COUNT(*)::int AS n,
            SUM(CASE WHEN correct THEN 1 ELSE 0 END)::int AS hits
     FROM predictions WHERE status = 'finished' AND correct IS NOT NULL`
  )).rows[0]
  // calibration: predicted-confidence bucket vs realised hit-rate
  const buckets = (await pool.query(
    `SELECT width_bucket(GREATEST(prob_a, 1 - prob_a), 0.5, 1.0, 5) AS b,
            COUNT(*)::int AS n,
            AVG(GREATEST(prob_a, 1 - prob_a)) AS predicted,
            AVG(CASE WHEN correct THEN 1.0 ELSE 0.0 END) AS actual
     FROM predictions WHERE status = 'finished' AND correct IS NOT NULL
     GROUP BY b ORDER BY b`
  )).rows
  // live results per model version (Brier = mean squared error of P(team A))
  const byModel = (await pool.query(
    `SELECT model_version, COUNT(*)::int AS n,
            SUM(CASE WHEN correct THEN 1 ELSE 0 END)::int AS hits,
            AVG(POWER(prob_a - CASE WHEN winner_id = team_a_id THEN 1 ELSE 0 END, 2)) AS brier
     FROM predictions WHERE status = 'finished' AND correct IS NOT NULL
     GROUP BY model_version ORDER BY MIN(created_at)`
  )).rows
  return c.json({
    total: overall.n,
    correct: overall.hits,
    accuracy: overall.n ? overall.hits / overall.n : null,
    calibration: buckets.map((r) => ({
      n: r.n, predicted: Number(r.predicted), actual: Number(r.actual),
    })),
    byModel: byModel.map((r) => ({
      version: r.model_version, n: r.n, accuracy: r.n ? r.hits / r.n : null, brier: Number(r.brier),
    })),
    // walk-forward backtest scores for each model version (see predict/model.ts)
    currentModel: CURRENT_MODEL.version,
    backtests: MODELS.map((m) => ({ version: m.version, summary: m.summary, ...m.backtest })),
  })
})

// Finished matches with final score, plus what the model said beforehand when
// it priced the match. ?tier=tier1|other, ?limit (max 200).
app.get('/history', async (c) => {
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 100, 1), 200)
  const rows = (await pool.query(
    `SELECT r.*, p.prob_a, p.team_a_id AS p_team_a_id
     FROM results r
     LEFT JOIN predictions p ON p.match_id = r.match_id
     WHERE TRUE ${tierClause(c.req.query('tier'), 'r.tier')}
     ORDER BY r.finished_at DESC NULLS LAST
     LIMIT $1`,
    [limit]
  )).rows
  return c.json(rows.map((r) => {
    // Prefer the live pre-match prediction (oriented to this row's team A);
    // fall back to the walk-forward replay pick computed during backfill.
    const live = orientProbA(r.prob_a, r.p_team_a_id, r.team_a_id)
    const probA: number | null = live ?? r.replay_prob_a ?? null
    const pickSource = live != null ? 'live' : r.replay_prob_a != null ? 'replay' : null
    const winnerA = String(r.winner_id) === String(r.team_a_id)
    return {
      matchId: String(r.match_id),
      name: r.name,
      finishedAt: r.finished_at,
      league: r.league,
      serie: r.serie,
      tier: r.tier || null,
      bo: r.bo,
      forfeit: r.forfeit,
      teamA: { id: String(r.team_a_id), name: r.team_a_name, logo: r.team_a_logo || null, score: r.score_a },
      teamB: { id: String(r.team_b_id), name: r.team_b_name, logo: r.team_b_logo || null, score: r.score_b },
      winnerId: String(r.winner_id),
      probA,
      pickSource,
      correct: probA == null ? null : (probA >= 0.5) === winnerA,
    }
  }))
})

// Daily reports (one per Melbourne day, newest first). Opening the page brings
// any open day up to date first, so yesterday is completed the next morning.
app.get('/reports', async (c) => {
  await refreshReports().catch((e) => console.error('[reports] refresh failed:', e))
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 30, 1), 120)
  return c.json(await listReports(limit))
})

// ── Match detail ─────────────────────────────────────────────────────────────
const RECENT = 10
const TREND = 30

const currentId = (teamId: string) => String(canonicalId(Number(teamId)))

/** A match_log row seen from `teamId`'s side. */
function fromSide(row: any, teamId: string) {
  const isA = String(row.team_a_id) === teamId
  return {
    matchId: String(row.match_id),
    playedAt: row.played_at,
    opponent: {
      id: String(isA ? row.team_b_id : row.team_a_id),
      name: isA ? row.team_b_name : row.team_a_name,
      logo: (isA ? row.team_b_logo : row.team_a_logo) || null,
    },
    won: String(row.winner_id) === teamId,
    score: [isA ? row.score_a : row.score_b, isA ? row.score_b : row.score_a] as [number | null, number | null],
    event: [row.league, row.serie].filter(Boolean).join(' · ') || null,
    forfeit: !!row.forfeit,
    eloAfter: isA ? row.elo_a_after : row.elo_b_after,
  }
}

async function teamDetail(rawId: string, fallback: { name: string | null; logo: string | null }, excludeMatch: number) {
  const teamId = currentId(rawId) // ratings and match_log are stored under it
  const rating = (await pool.query(`SELECT name, map_elo, games, logo FROM team_ratings WHERE team_id=$1`, [teamId])).rows[0]
  const rank = rating && rating.games >= 20
    ? (await pool.query(`SELECT COUNT(*)::int + 1 AS rank FROM team_ratings WHERE games >= 20 AND map_elo > $1`, [rating.map_elo])).rows[0].rank
    : null
  const log = (await pool.query(
    `SELECT * FROM match_log WHERE (team_a_id=$1 OR team_b_id=$1) AND match_id <> $2
     ORDER BY played_at DESC LIMIT $3`,
    [teamId, excludeMatch, TREND]
  )).rows.map((row) => fromSide(row, teamId))
  const recent = log.slice(0, RECENT)
  return {
    id: rawId,
    // the match's own name first: a renamed team's rating row can still carry the old name
    name: fallback.name ?? rating?.name,
    logo: fallback.logo ?? rating?.logo ?? null,
    elo: rating ? Math.round(rating.map_elo) : null,
    games: rating?.games ?? 0,
    rank,
    form: formString(recent.map((x) => ({ winnerId: x.won ? teamId : x.opponent.id })), teamId),
    recent: recent.map(({ eloAfter: _e, ...x }) => x),
    // oldest → newest, rating after each match (forfeits don't move ratings)
    eloTrend: log.filter((x) => x.eloAfter != null && !x.forfeit).reverse().map((x) => ({ t: x.playedAt, elo: Math.round(x.eloAfter) })),
  }
}

app.get('/match/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isSafeInteger(id)) return c.json({ error: 'not found' }, 404)
  const [p, res, log] = await Promise.all([
    pool.query(`SELECT * FROM predictions WHERE match_id=$1`, [id]),
    pool.query(`SELECT * FROM results WHERE match_id=$1`, [id]),
    pool.query(`SELECT * FROM match_log WHERE match_id=$1`, [id]).catch(() => ({ rows: [] as any[] })),
  ]).then((rs) => rs.map((r) => r.rows[0]))
  if (!p && !res && !log) return c.json({ error: 'not found' }, 404)

  // header team order: the prediction's if there is one, else the result's
  const src = p ?? res ?? log
  const aId = src.team_a_id != null ? String(src.team_a_id) : null
  const bId = src.team_b_id != null ? String(src.team_b_id) : null
  const done = res ?? log
  const finished = !!done || p?.status === 'finished'
  // scores from the finished row, re-oriented to the header order
  let score: [number | null, number | null] | null = null
  if (done) {
    const same = String(done.team_a_id) === aId
    score = same ? [done.score_a, done.score_b] : [done.score_b, done.score_a]
  } else if (p?.status === 'finished' && p.score_a != null) {
    // settled seconds ago, before results/match_log caught up — the prediction row has the score
    score = [p.score_a, p.score_b]
  }
  const live = orientProbA(p?.prob_a, p?.team_a_id, aId)
  const replay = res ? orientProbA(res.replay_prob_a, res.team_a_id, aId) : null
  const probA = live ?? replay
  const winnerId = done?.winner_id != null ? String(done.winner_id) : p?.winner_id != null ? String(p.winner_id) : null

  const [teamA, teamB] = await Promise.all([
    aId ? teamDetail(aId, { name: src.team_a_name, logo: src.team_a_logo }, id) : null,
    bId ? teamDetail(bId, { name: src.team_b_name, logo: src.team_b_logo }, id) : null,
  ])

  // head-to-head from the match log (all meetings, newest first)
  let h2h = null
  if (aId && bId) {
    const [curA, curB] = [currentId(aId), currentId(bId)]
    const rows = (await pool.query(
      `SELECT * FROM match_log WHERE ((team_a_id=$1 AND team_b_id=$2) OR (team_a_id=$2 AND team_b_id=$1)) AND match_id <> $3
       ORDER BY played_at DESC`,
      [curA, curB, id]
    )).rows.map((row) => fromSide(row, curA))
    h2h = {
      aWins: rows.filter((x) => x.won).length,
      bWins: rows.filter((x) => !x.won).length,
      meetings: rows.slice(0, RECENT).map(({ eloAfter: _e, opponent: _o, ...x }) => x),
    }
  }

  // "why this prediction" — only for matches still to be played, from current ratings
  let explain = null
  if (!finished && aId && bId) {
    const r: Ratings = new Map()
    for (const row of (await pool.query(`SELECT ${RATING_COLS} FROM team_ratings WHERE team_id = ANY($1::bigint[])`, [withCanonicalIds([Number(aId), Number(bId)])])).rows)
      r.set(Number(row.team_id), ratingOf(row))
    const h: H2HMap = new Map()
    const key = pairKey(canonicalId(Number(aId)), canonicalId(Number(bId)))
    const hr = (await pool.query(`SELECT lo_id, hi_id, lo_wins, hi_wins FROM h2h WHERE pair_key=$1`, [key])).rows[0]
    if (hr) h.set(key, { loId: Number(hr.lo_id), hiId: Number(hr.hi_id), loWins: hr.lo_wins, hiWins: hr.hi_wins })
    const stub = {
      id, name: src.name, status: 'not_started', winner_id: null, begin_at: null,
      scheduled_at: p?.scheduled_at ? new Date(p.scheduled_at).toISOString() : null,
      number_of_games: p?.bo ?? 1,
      opponents: [
        { type: 'Team', opponent: { id: Number(aId), name: src.team_a_name } },
        { type: 'Team', opponent: { id: Number(bId), name: src.team_b_name } },
      ],
    } as PSMatch
    explain = explainPrediction(r, h, stub, CURRENT_MODEL.config)
  }

  return c.json({
    matchId: String(id),
    name: src.name,
    league: src.league ?? null,
    serie: src.serie ?? null,
    tier: src.tier ?? null,
    bo: p?.bo ?? done?.bo ?? null,
    scheduledAt: p?.scheduled_at ?? res?.finished_at ?? log?.played_at ?? null,
    status: finished ? 'finished' : p?.status === 'live' ? 'live' : 'upcoming',
    live: finished ? null : liveOf(p),
    streamUrl: p?.stream_url ?? null,
    score,
    winnerId,
    forfeit: !!res?.forfeit,
    probA,
    pickSource: live != null ? 'live' : replay != null ? 'replay' : null,
    model: p?.model_version ?? (replay != null ? CURRENT_MODEL.version : null),
    correct: probA == null || !winnerId || !aId ? null : (probA >= 0.5) === (winnerId === aId),
    teamA, teamB, h2h, explain,
    startElo: START,
    bracket: await bracketOf(id),
  })
})

/** The event + stage a match belongs to, if its bracket is stored. */
async function bracketOf(matchId: number): Promise<{ serieId: string; tournamentId: string } | null> {
  const r = (await pool.query(
    `SELECT serie_id, tournament_id FROM event_stages
     WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(matches) m WHERE (m->>'id')::bigint = $1) LIMIT 1`,
    [matchId]
  ).catch(() => ({ rows: [] as any[] }))).rows[0]
  return r ? { serieId: String(r.serie_id), tournamentId: String(r.tournament_id) } : null
}

const stageOut = (r: any) => ({
  tournamentId: String(r.tournament_id), name: r.name, hasBracket: r.has_bracket,
  beginAt: r.begin_at, endAt: r.end_at, teams: r.teams || [], matches: r.matches || [],
})

// Events with a stored bracket (running, upcoming and recently finished), newest first.
app.get('/brackets', async (c) => {
  const rows = (await pool.query(
    `SELECT serie_id, MAX(league) AS league, MAX(serie) AS serie, MIN(begin_at) AS begin_at, MAX(end_at) AS end_at,
            BOOL_OR(EXISTS (SELECT 1 FROM jsonb_array_elements(matches) m WHERE m->>'status' = 'running')) AS live
     FROM event_stages GROUP BY serie_id ORDER BY MIN(begin_at) DESC LIMIT 20`
  ).catch(() => ({ rows: [] as any[] }))).rows
  return c.json(rows.map((r) => ({
    serieId: String(r.serie_id), league: r.league, serie: r.serie, beginAt: r.begin_at, endAt: r.end_at, live: r.live,
  })))
})

// One event's stages with every match + bracket links, and the model's number
// for each match (pre-match pick; live odds while running), keyed by team id.
app.get('/events/:serieId/bracket', async (c) => {
  const serieId = Number(c.req.param('serieId'))
  if (!Number.isFinite(serieId)) return c.json({ error: 'bad id' }, 400)
  const rows = (await pool.query(
    `SELECT * FROM event_stages WHERE serie_id=$1 ORDER BY begin_at ASC NULLS LAST, tournament_id`, [serieId]
  ).catch(() => ({ rows: [] as any[] }))).rows
  if (!rows.length) return c.json({ error: 'not found' }, 404)
  const ids = rows.flatMap((r) => (r.matches || []).map((m: any) => m.id))
  const probs: Record<string, Record<string, number>> = {}
  const put = (mid: unknown, aId: unknown, bId: unknown, pa: number | null) => {
    if (pa == null || aId == null || bId == null || probs[String(mid)]) return
    probs[String(mid)] = { [String(aId)]: pa, [String(bId)]: 1 - pa }
  }
  for (const p of (await pool.query(
    `SELECT match_id, team_a_id, team_b_id, prob_a, live_prob_a, status FROM predictions WHERE match_id = ANY($1::bigint[])`, [ids]
  )).rows) put(p.match_id, p.team_a_id, p.team_b_id, p.status === 'live' && p.live_prob_a != null ? p.live_prob_a : p.prob_a)
  for (const r of (await pool.query(
    `SELECT match_id, team_a_id, team_b_id, replay_prob_a FROM results WHERE match_id = ANY($1::bigint[])`, [ids]
  )).rows) put(r.match_id, r.team_a_id, r.team_b_id, r.replay_prob_a)
  return c.json({
    serieId: String(serieId), league: rows[0].league, serie: rows[0].serie,
    stages: rows.map(stageOut), probs, stageOdds: await stageOddsOf(rows),
    model: CURRENT_MODEL.version,
  })
})

/** The odds behind the model's Pick'em, per stage: the snapshot frozen
 *  at the stage's start, or current odds if it hasn't started (stageOdds.ts). */
async function stageOddsOf(stages: any[]): Promise<Record<string, ServedOdds>> {
  const out: Record<string, ServedOdds> = {}
  if (!stages.length) return out
  const stored = new Map<string, StoredOdds>((await pool.query(
    `SELECT tournament_id, model_version, odds, as_of FROM stage_odds WHERE tournament_id = ANY($1::bigint[])`,
    [stages.map((s) => s.tournament_id)]
  ).catch(() => ({ rows: [] as any[] }))).rows.map((r) => [
    String(r.tournament_id), { odds: r.odds, model: r.model_version, asOf: r.as_of.toISOString() },
  ]))
  const ids = withCanonicalIds(stages.flatMap((s) => stageTeamIds(s.matches || [])))
  const r: Ratings = new Map()
  for (const row of (await pool.query(`SELECT ${RATING_COLS} FROM team_ratings WHERE team_id = ANY($1::bigint[])`, [ids])).rows)
    r.set(Number(row.team_id), ratingOf(row))
  const h: H2HMap = new Map()
  for (const row of (await pool.query(`SELECT pair_key, lo_id, hi_id, lo_wins, hi_wins FROM h2h WHERE lo_id = ANY($1::bigint[]) AND hi_id = ANY($1::bigint[])`, [ids])).rows)
    h.set(row.pair_key, { loId: Number(row.lo_id), hiId: Number(row.hi_id), loWins: row.lo_wins, hiWins: row.hi_wins })
  for (const s of stages) {
    const id = String(s.tournament_id)
    const served = servedOdds(stored.get(id), s.matches || [], () => ({
      odds: pairOdds(r, h, stageTeamIds(s.matches || []), CURRENT_MODEL.config),
      model: CURRENT_MODEL.version, asOf: new Date().toISOString(),
    }))
    if (served) out[id] = served
  }
  return out
}

export default app
