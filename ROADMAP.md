# CSOdds roadmap

CS2 match-prediction site. Living document: update **Status** and tick items off
as work lands, so any session (human or Claude) can pick up where we left off.

_Last updated: 2026-12-07_

## Status

- **Branch:** `prediction-site` (pushed, CI green). Not merged to `main` yet.
- **Live features:** Matches tab (Tier 1 / Other, List / Calendar, tier-1 events
  incl. TBD matches), History tab (final scores, pre-match pick bar, green/red
  for correct/wrong), Accuracy tab, organizer corner tabs (BLAST/ESL/PGL/…),
  playoff stage badges, all times in Melbourne time, match detail pages,
  live matches (map score + live odds, 60s poll), bracket pages with an
  animated replay of the latest results, **Reports tab** (one report per
  Melbourne day: record vs expected, rule-based "why" per upset, model and
  creator Pick'em busts/hits, a model summary when a stage finishes).
- **Model:** `elo-v5` (live since 2026-12-07: v4 + Bo3+ series odds shrunk toward
  50%; CONFIRM log-loss 0.6299, 64.8%). Previously `elo-v4` (from 2026-11-21: v3 + region strength offsets;
  CONFIRM 64.7%, log-loss 0.6323). Previously `elo-v3` (live since 2026-11-16) = v2 map-Elo + head-to-head, plus
  provisional K (a team's first 10 matches move its rating 2.5× faster).
  Backtest (last 3,674 matches, never used for tuning): **64.2%** (v2 63.0%),
  tier-1 64.1% (v2 62.0%), Brier 0.2226 (v2 0.2243). Registry: `backend/src/predict/model.ts`.
- **Next up:** nothing else queued — options: predictor v4 ideas (see step 1, e.g. forfeits in H2H), a map
  data source (Later), merging `prediction-site` → `main` via PR.
  **Watching (no change yet):** tier-2 ("Other") went 16/40 (40%) over 17–23 Nov
  vs ~65% avg confidence. Mostly two clusters: Stake Ranked Ep 6 (4/13 —
  Luminosity, 25 games, kept beating higher-rated teams) and ESEA Advanced BO1s
  around Falcons Force (1/7). Excluding those: 11/20. Last 100 Other: 57%.
  70–80% picks hit 8/16 (possible tier-2 overconfidence). Judge on the Major
  (tier-1) before touching the model. Minor: two 0–0 results were graded correct
  in `predictions` (likely forfeits) — check settle skips forfeits.
  **Also:** check live mode and the finish animation against a
  real live match (PGL Major starts Tue 24 Nov, 3 pm AEDT) — so far both have
  only been tested with a simulated live row; same day, check the Swiss grid
  replay with real results.

## Up next (in order)

### 1. Predictor v3 — more parameters  ✅ done (2026-11-16)
- [x] Backtest harness: `bun src/predict/backtest.ts` (walk-forward, warm-up 50% /
      tune 25% / confirm 25%, log-loss + Brier + accuracy, tier-1 slice). History
      cache: `bun --env-file=.env src/predict/history.ts` → `backend/data/history.json`.
- [x] Configurable model (`ModelConfig` in `elo.ts`; `V2_CONFIG` pinned by a regression test).
- [x] Tried: tier-weighted K, provisional K, inactivity shrink, LAN rating,
      rating scale, base K, H2H weight. **Kept only provisional K** (×2.5 for the
      first 10 matches). Inactivity shrink made things worse; LAN rating helped
      tier-1 only in one window (inconsistent); H2H 0.4 hurt tier-1.
      Add a parameter only if it cuts TUNE log-loss by ≥ 0.001.
- [x] Accuracy page: backtest model comparison + live results per model version.
- **Map-aware model is blocked:** PandaScore's free tier has no map names
  (`games[].map` is null everywhere; `/csgo/*` detail is 403). See Later.
- Ideas for v4 (need the backtest to prove them): LAN rating with more LAN
  data, region strength offsets (`tournament.region` vs `opponent.location`),
  series-score margin, **excluding forfeits from head-to-head** (`recordH2H`
  counts them — ~9% of matches are forfeits; ratings already skip them).

### 2. Match detail page  ✅ done (2026-11-16)
- [x] `/match/:id` from any Matches / History card (overlay `CardLink`; calendar
      day list cards too): hero, "why this prediction" (ratings → one map →
      best-of → head-to-head → final, built by `logic.explainPrediction` so it
      always equals the live model), rating trend chart, recent form, head-to-head.
- [x] `match_log` table: every match the backfill replays (incl. forfeits,
      flagged) with post-match ratings; light refresh appends new results.
- Per-map win rates dropped — no map data on the free tier.
- Note: head-to-head can *lower* a favourite who leads the record (the blend
  pulls toward the shrunk H2H rate); the page says "pulls toward X%" for that reason.

### 3. Live matches  ✅ done (2026-11-16)
- [x] `pollLive` every 60s (`/csgo/matches/running`): predicted matches in
      progress get `status='live'`, map score, per-map status, live odds; the
      30m refresh never overwrites a live row. A match that leaves the running
      feed is settled straight away (one early attempt; the 30m settle backs it up).
- [x] Live odds = series probability from the current map score, starting from
      the exact pre-match number (`impliedMapProb` → `seriesProbGivenScore` in
      `logic.ts`). E.g. 57% favourite who takes map 1 of a BO3 → 79%.
- [x] UI: LIVE badge, map score + map pips, live % with "was X%", live cards
      first, 30s auto-refresh (paused in hidden tabs), calendar chip, match page.
- Free tier has no round scores, so odds move between maps only.
- ⚠ Only tested with a simulated live row (scratchpad `simlive.ts`) — verify
  against a real live match.

### 4. Correct-prediction moment  ✅ done (2026-11-16)
- [x] A live match that ends while Matches is open moves to "Just finished":
      the card flips (CSS 3D) from the last live view to the result — green
      burst + ring + "Model called it" if right, red tint + shake + "Upset" if
      not. Stays 10 min or until dismissed. Same flip on the match page.
      Reduced-motion users get the result without animation.
- [x] History: "This week" record and current run (`streaks.ts`, tested;
      respects the tier filter). Note: until live predictions accumulate these
      include replay picks.
- E2E check script (scratchpad `celebrate.ts`): drives Chrome via DevTools,
      settles a simulated live match mid-session, screenshots the flip.

### 5. Upcoming-match polish  ✅ done (2026-11-16)
- [x] Featured card at the top of the list view: the next grand final if one is
      scheduled (gold ring), else the next match — the only place with a
      countdown (a countdown everywhere was tried and reverted; the user
      prefers Melbourne times on cards).
- [x] ~~Upset watch~~ — removed 2026-11-21 at the user's request.
- [x] Dark-mode team logos (`logic.teamLogo` prefers `dark_mode_image_url`;
      63 of ~220 teams have one, incl. Spirit, NIP, FaZe, 100 Thieves).
- Gotcha: `Featured.tsx` + `featured.ts` clash on Windows (case-insensitive) —
  logic module is `spotlight.ts`.

### 6. Bracket visualiser  ✅ done (2026-11-16)
- [x] `event_stages` table: every stage (PandaScore tournament) of running,
      upcoming and last-14-day tier-1 events with all matches + `previous_matches`
      links (`refreshBrackets` in the 30m refresh; finished stages aren't
      re-fetched; a match that ends in `pollLive` re-fetches its stage at once).
- [x] API: `/events/:serieId/bracket` (stages + model % per match),
      `/brackets` (event list), `/match/:id` returns `bracket` for the link.
- [x] `/event/:serieId?stage=` page (`Bracket.tsx`): stage tabs; bracket stages
      laid out from the link graph (`bracketGraph.ts`, tested): upper / lower rows,
      grand final, 3rd-place match, seeded slots, Champion / Advances slots, SVG
      connectors (green once filled), ✓ called / ✗ upset per match, model % on
      unplayed ones. Stages without a bracket (Major Swiss) show a record grid
      (0–0 → 3–x), plus the matches still to play.
- [x] Replay on open: first visit (and the Replay button) = the whole stage
      from round 1, a round at a time (`batchMoves`: all QF scores land, then
      all QF winners fly together, …); later visits = only results since your
      last visit to that stage (localStorage). Score lands → winner chip
      flies (WAAPI clone) to its next slot / Champion, loser drops to the lower
      bracket or fades. Skip / Replay buttons; new results while open animate
      too; reduced motion shows the final state. Phone: bracket scrolls inside
      its own box and follows the flying chip.
- Links: event cards (Matches), "View bracket" on match pages, "Brackets" chips on History.
- Verified (headless Chrome, scratchpad `brshot.ts`): BLAST Rivals playoffs,
  IEM Beijing double-elim groups + playoffs, PGL Major Stage 1 (Swiss, not started).
  ⚠ Check a Swiss stage with results once the Major starts (24 Nov).

### Later / parked
- **Map-aware model** (per-map team ratings, re-price on veto). Needs a map data
  source: (a) Liquipedia MediaWiki API — free, match pages list maps, but needs
  parsing + polite rate limits; or (b) PandaScore paid tier (games include maps).
  `captureMaps` in ingest is in place but has captured 0 maps on the free tier.
- Player-level stats & roster changes — would help the model a lot, but needs
  PandaScore's paid tier.
- Remove the legacy Aura app (old routes/pages; its `initTables` still runs on
  backend start) and then enforce lint in CI (~540 of the ~550 lint errors are
  legacy code).
- Proper DB migrations instead of runtime `CREATE/ALTER` in `ingest.ts`.

## Done

- 2026-12-07 — **Daily reports show the model's Pick'em and sum up finished
  stages.** The model is graded next to the creators (`modelPickem.ts`; same code
  and locked `stage_odds` as the bracket page, which is why `swissOdds` /
  `swissPools` / `pickemRules` / `playoffOdds` now live in `backend/src/predict/`
  and the frontend re-exports them). The day a stage's last match ends, its report
  gets a rule-based summary (`stageSummary.ts`, tested): record vs expected and
  luck, Bo1 vs series, over/under-rated teams, where a shortfall sat, live picks
  far from today's replay, and the Pick'em result vs creators. No model bracket
  picks for group mini-brackets (no grand final). Stored reports were topped up
  with only the new parts (backup: `backend/data/daily_reports.backup-2026-12-07.json`).
  Note: a *deleted* final row older than the newest one is not rebuilt by
  `daysToBuild`; call `buildDay` for it. ⚠ Playoff version seen in tests only.

- 2026-12-07 — Tried and **rejected**: rating uncertainty on top of v5. None
  cut TUNE log-loss by the 0.001 bar (best −0.0003): less confidence for new
  teams, less for idle teams, a Glicko-style rating deviation (new + idle), and
  K × 1.5 for 6 matches after a 60-day break (CONFIRM −0.0010, but TUNE only
  −0.0002, so noise). Matches with a team under 5 matches are already about
  right: shrinking or stretching them both made log-loss worse. Only ~5% of
  matches have a team idle over 30 days, so there is little to gain there.
  Script: scratchpad `uncertainty.ts` (not kept in the repo).

- 2026-12-07 — **Playoff bracket is a simulator** like the Swiss one: click a team
  in the bracket (or its logo in the panel) and it moves on, with odds for the
  simulated pairing; real results override; Pick'em freezes at the first match.
  State in `usePlayoffSim.ts` (`csodds.playoffsim.<stage>` / `playoffpick.<stage>`).

- 2026-12-07 — **Predictor v5 (`elo-v5`) = v4 + `series.shrink` 0.75** (Bo3+
  series log-odds × 0.75, before head-to-head; `elo.temperSeries`). Compounding
  map odds as if maps were independent overrated favourites; Bo1 was fine.
  History cache to 15 Nov: TUNE log-loss −0.0045, CONFIRM 0.6323 → 0.6299, tier-1
  0.6449 → 0.6412. Bo5 has too few matches to tune separately. Shipped before the
  Major playoffs locked. **Rename warning** now fires for any tier-1 team with
  under 10 matches (`logic.thinHistory`), not only zero: BB Team had 3. It only
  prints in the backend window.

- 2026-12-07 — **Playoff Pick'em panel** above single-elimination brackets
  (`PlayoffPicks.tsx`; `playoffPickem.ts` + `playoffOdds.ts`, tested): your picks
  (click logos, saved in the browser, frozen at the first match), then a line each
  for you / model / pundits, rounds colour coded. `stage_odds` now covers bracket
  stages too, with a Bo5 number. **Pundit playoff picks go in `PLAYOFF_PICKS`**
  (`creatorPicks.ts`, empty until the user uploads them; text format in
  `pickems/README.md`). Daily reports grade them too (`playoffSection`; bracket
  logic shared with the page in `backend/src/predict/playoffBracket.ts`). Checked
  with a simulated day only. **If picks arrive after a playoff day has locked,
  delete that `daily_reports` row so it rebuilds** (newest day only, see above).
- 2026-12-07 — **Major Swiss review** (96 matches, replay picks with renames
  fixed): 59/96 vs 59.7 expected, log-loss 0.672. Live picks 49/77 vs 49.3, but
  log-loss 0.728, mostly Stage 3's rename mispricings. Tested on top of v4 and
  **not adopted**: forfeits out of H2H, LAN rating, tier-weighted K, rating
  scale, base K, H2H weight, region K, provisional K, inactivity. `backtest.ts`
  now applies team renames like the backfill does.

- 2026-12-05 — **"Unmatched: BetBoom Team, 1WIN"** on Stage 3 pundit picks:
  PandaScore renamed both mid-stage (BB Team, new id 139564; THE ONE). Picks now
  match any name a team has gone by (`teamIdByName` / `SAME_TEAM` in
  `creatorPicks.ts`); added alias BetBoom Team → BB Team (it had been rated on 3
  games) + full backfill; rebuilt the 4 Dec report. The locked Stage 3 odds
  (`stage_odds` 22475) were last rebuilt before that alias, so they still
  underrate BB Team.

- 2026-12-03 — **Fixed: 1WIN priced as a new 1500 team in Stage 3.** PandaScore
  listed it under the old pre-rename id again, and only the history replay
  applied `teamAliases`. Now `modelProb` / `explainPrediction` price under the
  current id (keeping the listed id on the result), and the rating, h2h, match
  page and report lookups use it too. The locked Stage 3 Pick'em odds were
  rebuilt (row deleted + full backfill, replayed to the stage's start). Not
  rewritten: the finished Aurora vs 1WIN live pick (98%, lost).

- 2026-12-02 — **Stage 3 creator Pick'ems** added (9: AustinCS, Banks, Hawka,
  kingT, Mauisnake, teddcs, Thorin, dusT, fl0m). 0–3 picks filled in 3 Dec.

- 2026-11-28 — **Stage 2 creator Pick'ems** added (9: the Stage 1 group minus
  teddcs, plus AustinCS and Launders). Checked Stage 1 (33/33) and Stage 2
  results against PandaScore, and the locked Stage 2 model odds against the
  replay picks. The "stale site" was the backend having been off: startup runs
  the full backfill before the brackets refresh, so pages show old data for
  several minutes. Fixed: a TBD match that started between refreshes now shows
  its teams (`logic.placeholderTeams`, no pre-match odds → History uses the
  replay pick), TBD rows no longer keep an old model version, finished Swiss
  stages say "Stage complete".

- 2026-11-27 — **Model Pick'em odds locked** (bug: picks were priced from current
  ratings, so a stage's own results changed them mid-stage). `stage_odds` table
  holds each Swiss stage's pairwise odds (`backend/src/predict/stageOdds.ts`,
  tested): re-snapshotted every refresh until the stage starts, then frozen with
  its model version. A started stage without a snapshot is rebuilt by the
  backfill replaying history up to its start; until then no model picks are
  shown. API: `stageOdds[tournamentId]` replaces `odds`. To re-lock a stage,
  delete its row and run a backfill.
  Stage 1 uses elo-v4 odds as of its start (the user's choice over the 21 Nov
  first run). The "Model & pundit predictions" button no longer depends on model
  odds (it had hidden the creators too).

- 2026-11-24 — **Daily reports** (`/reports` tab). One report per Melbourne
  day, stored in `daily_reports` (`backend/src/predict/reports.ts`, pure logic
  in `dailyReport.ts`, 17 tests). Tier-1 matches each get a write-up (Swiss
  context like "Round 3 · 0–2 vs 1–1 · elimination match"; upsets get
  rule-based reasons from pre-match `match_log` data: Bo1, coin flip,
  provisional rating, form, 10-match rating trend, idle days, H2H, cross-region,
  margin, rating change). Tier 2 = record + top 5 upsets. Creator Pick'ems
  (moved to `backend/src/predict/creatorPicks.ts`; the frontend re-exports it)
  are graded per day: busted / landed picks, standings, passed / failed (5
  correct). Rebuilt after every refresh/backfill and on page load; a day
  locks (`final`) once it's over, a settle ran ≥30 min after midnight, and
  (if any match is unpriced) a backfill ran after midnight. First run builds
  the last 14 days. Add creator picks → open days pick them up; final days
  don't change (delete the row to rebuild one).

- 2026-11-23 — **Results report**: `bun --env-file=.env src/predict/report.ts`
  (backend) settles missed matches, then prints records by tier / league /
  confidence / model version + biggest upsets, graded like the History tab.
  Pure logic in `reportStats.ts` (tested). First run: tier 1 last 100 = 57/88
  (64.8%, in line with its confidence); Other last 7 days = 16/40.

- 2026-11-21 — **Startup catch-up** so the backend can run part-time (opened
  once a day): `ingest_state` table records the last settle/backfill; on start
  the scheduler runs a full backfill first if the last one is >12h old, and the
  refresh pages back through results until it covers everything since the last
  settle (`logic.settleKeepPaging` / `backfillDue`, tested). Live scores still
  need it running. Free 24/7 hosting not set up yet (best fit: Oracle Always
  Free VM running backend + Postgres + built frontend).
- 2026-11-21 — Tried and **rejected**: competition-level offsets ("top" = half
  of last 20 matches at tier S/A vs "low"). Prompted by pundits rating PVISION
  higher (83% of its matches are S/A; the Stage 1 teams rated above it built
  their ratings at B/C/D). `tierCheck.ts`: top-event teams under-rated vs lower-
  tier teams by +13 pts on TUNE, +4 (n.s.) on CONFIRM. But level offsets made
  log-loss worse on TUNE (0.6402 → 0.6406 at best) and CONFIRM (0.6323 → 0.6361,
  tier-1 0.6449 → 0.6593). Kept in `ModelConfig.level`, off.

- 2026-11-21 — **Predictor v4 (`elo-v4`) = v3 + region strength offsets.**
  Non-European teams were overrated vs European ones (held-out: model ~43%,
  actual ~31%; NA −20 pts, SA −13). Each team belongs to the region it plays
  in most (tournament region, WEU+EEU = EU); one offset per region, learned
  only from cross-region maps (k = 2, tuned on TUNE). CONFIRM: log-loss
  0.6349 → 0.6323, Brier 0.2226 → 0.2214, acc 64.2% → 64.7%; tier-1 log-loss
  0.6454 → 0.6449. Cross-region gap −11.4 → −1.8 pts. Stored as
  `team_ratings.region` / `region_off` (snapshot at backfill); match page
  "Ratings" step says "incl. region strength". Analysis: `regionCheck.ts`,
  tuning: `regionTune.ts`. Asia now slightly under-rated (+9, n=43, noise).

- 2026-11-21 — Renamed teams keep their history: PandaScore re-created
  PARIVISION → PVISION, BC.Game → GOSH, 1WIN → THE ONE under new ids (betting-
  sponsor rules at the Singapore Major), so the model rated them as new 1500
  teams. `teamAliases.ts` maps old → new id; backfill rewrites old matches
  (`canonicalMatch`) for ratings, H2H and match_log (settling keeps raw ids so
  old predictions grade unchanged). Ingest now warns about tier-1 teams with
  no history — add them to `TEAM_ALIASES`. Needs a full backfill to apply.

- 2026-11-21 — "Model's prediction" button on the Swiss Pick'em: plays the
  stage 2,000× (`swissOdds.simulateChances`, seeded RNG, from the pre-stage
  state so later results never leak in; Bo1 normally, Bo3 for 2-win/2-loss
  matches) with the model's odds for every pairing — new `odds` matrix on
  `/events/:id/bracket` (`pairOdds`, same `modelProb` as everywhere). Picks =
  exact max of expected correct (`picksFromChances`, all 3–0 × 0–3 pairs).
  Comparison table: You / Model / other people (`pickemPredictions.ts`,
  hand-transcribed, names matched to stage teams, unmatched flagged), "N/10
  same as model" before results, ✓/✗ after; per-team chances table.
  E2E: scratchpad `compare-e2e.ts`. 204 tests.

- 2026-11-21 — Swiss bracket is now a **simulator**: click the team you think
  wins each unplayed match (again to undo); once a round is fully decided the
  next one is paired (`swissPools.swissState`: per record pool, top Buchholz vs
  bottom, seed tie-break, backtracking so no rematches — an approximation of
  Valve's draw; dashed "sim" rows). Real results / real draws always override.
  The Pick'em = the sim's 3–0, 3–1+3–2, 0–3 finishers, saved while the stage
  hasn't started and frozen after (you can keep simulating; picks don't change).
  Drag-and-drop removed. localStorage `csodds.swisssim.<stage>` +
  `csodds.pickem.<stage>`. Also: page-wide ← Back (App.tsx; history back, or
  home when opened directly), whole event card opens the event, match page
  shows the centred time block (violet `TimeChip` removed). E2E: scratchpad
  `sim-e2e.ts`. 196 tests.

- 2026-11-21 — Swiss stages are now a real Swiss bracket with Pick'em built in
  (`SwissBracket.tsx`; pools from `swissPools.ts`, rules in `pickemRules.ts`).
  Columns Round 1–5 + Result: 0–0 → 1–0/0–1 → 2–0/1–1/0–2 → 3–0, 2–1, 1–2, 0–3
  → 3–1, 2–2, 1–3 → 3–2, 2–3. Teams are logo circles with names under; pools
  fill as rounds are drawn / results land (pop-in animation). Pick'em: drag a
  logo (mouse/touch, edge auto-scroll) or tap then tap a slot into 3–0 (2),
  3–1 (3), 3–2 (3), 0–3 (2) — the 6 advance picks are split across 3–1/3–2
  but grade as "advance" (official rules). Picked teams get a 3–0 / ADV / 0–3
  badge everywhere in the bracket. localStorage per stage; locks at first
  match; then ✓/✗ + record per pick, plus an "Actual" row in each box.
  Replaced the old Swiss record grid + its replay (`swissLayout` removed).
  Gotcha: team logos are <img> — native image drag cancelled pointer drags
  (`onDragStart` preventDefault). E2E: scratchpad `swiss-e2e.ts` (real data +
  API response rewritten to simulate mid-stage and finished stages).
  ⚠ Check with real Stage 1 results from 24 Nov. 190 tests.

- 2026-11-21 — Relative days everywhere ("In 3 days", "5 days ago") instead of
  bare weekdays, which were ambiguous past vs future (`time.relativeDay`,
  `dayHeading`, `dayDateClock`; full date in hover tooltips). 176 tests.
- 2026-11-21 — Removed the upset-watch card and visible Elo numbers on match
  cards / match page header (rank still shown; "why this prediction" and the
  rating trend chart keep their ratings). 174 tests.
- 2026-11-21 — Match + History cards restyled like the featured "Next up"
  card: logos stacked over names, time block in the middle ("IN 3 DAYS /
  3:00 pm / Tue 24 Nov · AEDT", `MatchTime` in `ui.tsx`); live cards show the
  map score there instead. Match page header keeps the violet `TimeChip`.
  ⚠ Live card layout not yet seen with a real live match.
- 2026-11-16 — Bracket visualiser: `event_stages`, bracket + Swiss layouts,
  replay animation of the latest results. 175 tests.
- 2026-11-16 — Upcoming-match polish: featured match + countdown, upset watch,
  dark-mode logos. 149 tests.
- 2026-11-16 — Correct-prediction moment (flip + burst) and History streaks. 140 tests.
- 2026-11-16 — Live matches: 60s poller, live odds from map score, LIVE UI. 134 tests.
- 2026-11-16 — Match detail page + `match_log`. Fixed: backfill applied a match
  twice when paging overlapped (now de-duplicated by id). 123 tests.
- 2026-11-16 — Predictor v3 (`elo-v3`): backtest harness, configurable model,
  provisional K; Accuracy page model comparison. 110 tests.
- 2026-11-16 — Unit tests (86, `bun test`) + GitHub Actions CI (typecheck, tests,
  build). Pure logic extracted to `backend/src/predict/logic.ts`.
- 2026-11-16 — Tier-1 events + TBD matches, calendar view, stage badges,
  Melbourne time, history cards redesign.
- 2026-11-16 — History tab with walk-forward replay picks; tier filters;
  organizer branding; fixed live predictions being deleted before settlement.
- 2026-11-13 — Pivot from Aura leaderboards to CSOdds (Elo model, ingest,
  scheduler, Upcoming / Rankings / Accuracy pages).

## Decisions & gotchas

- **Part-time backend:** matches scheduled *and* played while it's off get no
  prediction (they still land in history as results). Everything else catches up.
- **Tier 1** = PandaScore `tournament.tier` in (`s`, `a`). `serie.tier` is always null.
- **History picks** for matches before 2026-11-16 are *replays* (model re-run with
  only pre-match data), because the old refresh deleted the live predictions.
  The API returns `pickSource: 'live' | 'replay'`; the UI no longer labels it —
  add a note before going public.
- **Table names:** prediction tables are `predictions`, `team_ratings`, `h2h`,
  `results`, `tier1_events`. Don't use `events` — the legacy app owns it.
- **Renamed teams:** PandaScore sometimes re-creates a renamed team under a new
  id (no history → rated 1500). Watch for the ingest warning and add the pair to
  `backend/src/predict/teamAliases.ts`, then run a full backfill.
- **Times:** always via `src/predict/time.ts` (Australia/Melbourne, DST-aware).
- **Organizer logos** live in `public/orgs/` (from Liquipedia); themes are the
  `ORGS` list in `src/predict/ui.tsx`.
- **Windows + Vite:** HMR occasionally serves a stale module after an edit
  (blank page, "does not provide an export named …"). Restart Vite.
- Same clash for brackets: page is `Bracket.tsx`, logic is `bracketGraph.ts`.
- Scratchpad CDP scripts from Git Bash: `export MSYS_NO_PATHCONV=1` first, or
  `/event/…` arguments get rewritten into Windows paths.
- PandaScore free tier: `/csgo/matches/:id` is 403 — use `/matches/:id`.
