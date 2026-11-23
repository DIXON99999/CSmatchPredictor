# CSOdds (CS2 match predictions)

**Start every session by reading `ROADMAP.md`** — it has the current status,
the ordered next steps, and known gotchas. Update its Status / checkboxes /
Done list whenever a piece of work lands.

## Layout
- `aura-platform/` — Vite + React 19 + Tailwind frontend (`src/predict/` is the
  live site; `src/pages/`, `src/components/` are the legacy Aura app).
- `aura-platform/backend/` — Bun + Hono API on :3001, Postgres.
  Prediction code: `src/predict/` (`elo.ts` model, `logic.ts` pure decisions,
  `ingest.ts` PandaScore → DB, `scheduler.ts`), routes in `src/routes/predictions.ts`.
- `aura-platform/ml/` — Python model experiments.

## Run
- Backend: `cd aura-platform/backend && bun --watch src/index.ts`
  (needs `.env`: `DATABASE_URL`, `PANDASCORE_TOKEN`; scheduler refreshes every 30m).
- Frontend: `cd aura-platform && npx vite` → http://localhost:5173
- Full rebuild of ratings/history: `cd aura-platform/backend && bun --env-file=.env src/predict/ingest.ts`

## Model work
- Model versions + backtest scores: `backend/src/predict/model.ts` (`CURRENT_MODEL` is what ingest uses).
- Backtest: `bun --env-file=.env src/predict/history.ts` once (caches ~20k matches to
  `backend/data/`, gitignored), then `bun src/predict/backtest.ts`. Only ship a change
  that improves CONFIRM-window log-loss; tune on the TUNE window only.

## Checking results ("how are we doing?")
- `cd aura-platform/backend && bun --env-file=.env src/predict/report.ts` — run this
  first. It grades any matches missed while the backend was off, then prints the
  record (tier 1 / Other, last 7 days + last 100), by league, by confidence bucket,
  live picks per model version, and the biggest upsets. Flags: `--no-settle`,
  `--days N`, `--last N`. Grading logic: `reportStats.ts` (tested).
- It counts the way the site's History tab does: the live pre-match pick when one
  exists, else the walk-forward replay pick from the backfill (`results.replay_prob_a`).
  "This week" = last 7 Melbourne calendar days. Tier 1 = tournament tier S or A.
- The local DB goes stale when the backend isn't running (it runs part-time).
- The user's rule: don't retune the model off tier-2 slumps (small, clustered samples);
  judge on tier 1.

## Check before committing
- `cd aura-platform && npm run check` (typecheck frontend + tests + backend, then `bun test`).
- CI (`.github/workflows/ci.yml`) runs the same plus `vite build` on every push.
- Put new decision logic in pure modules (`logic.ts`, `stage.ts`, `time.ts`) with tests.
