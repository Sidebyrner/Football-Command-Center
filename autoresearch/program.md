# Autoresearch program: Command Center weekly projections

You are improving `autoresearch/model.ts`: one pure function that projects a QB, RB, WR or TE's fantasy points for one week from what was known that morning (`PregameView` in `view.ts`). Pattern from karpathy/autoresearch: change one file, score it with a grader you can't edit, keep or revert, repeat.

## Setup (done once, by a human-approved session)
- Branch `autoresearch/<date>` off `main`. Never push to `main`.
- `npm run ar:fetch` caches the nflverse/ffopportunity history (2020–2026) and builds pregame views through the app's own walk-forward backtest (`src/backtest/asOfWeek.ts`).
- `npx vitest run autoresearch` must pass:
  - **parity**: `model.baseline.ts` equals the shipping projector on every recorded Sleeper player-week.
  - **lookahead**: views and projections for week W ignore week W and later.
  - **grader** math.
- `npm run ar:lock` writes `holdout.lock`: the holdout weeks and checksums of every locked file and the cached data.

## Data splits
- **Train:** 2021–2024. You may look at these to understand errors.
- **Dev:** 2025. Keep/revert is decided here.
- **Holdout:** completed 2026 weeks. You never see or score these. Only `npm run ar:holdout` touches them, once, after the loop stops.

## What gets graded
- Default scoring is half PPR (Sleeper standard + 0.5 per catch).
- **Eligible player-weeks:** in each week, the top N players at each position by that week's offensive snaps, among players who played. N: QB 32, RB 60, WR 84, TE 36. That's roughly every startable player in a 12-team league, plus the next tier.
- A player who didn't play is never graded, and never as 0.
- A `null` projection is "no projection". It's left out of the error and counts against coverage, so you can't win by projecting fewer players.
- **Primary metric:** dev MAE per eligible player-week (lower is better).
- **Also reported:**
  - MAE by position and by season, and bias
  - coverage
  - Spearman rank correlation within position-week
  - **after-a-big-game MAE**: the week after a game in the top 10% of that position's eligible weeks that season. This is the known problem: one big game swings next week too far.
  - train MAE

## The loop
1. Read `results.tsv` and the current `model.ts`.
2. Pick one idea and make one **small** change to `model.ts` only.
3. Run `npm run ar:grade -- --note="<one line: what changed>"`. The grader compares your `model.ts` against the incumbent (the `model.ts` committed at HEAD) and appends a line to `results.tsv` itself.
4. **If it prints `VERDICT: KEEP`**, commit: `git add autoresearch/model.ts && git commit -m "autoresearch: <note>"`. KEEP means all of these hold:
   - dev MAE down ≥ 0.5%
   - paired week-block bootstrap win rate ≥ 90%
   - dev coverage doesn't drop
   - train MAE not worse by more than 0.25%
   - dev Spearman not down by more than 0.005

   **Otherwise** revert: `git checkout autoresearch/model.ts`.
5. Repeat without asking.
6. **Stop** after 40 attempts or 10 non-improving attempts in a row.
7. Then (outside the loop) score the winner once on the holdout and write the report.

**If the grader prints:**
- **`STOP`** (lock mismatch, lookahead, or a forbidden import): stop the loop and report. Never "fix" the grader.
- **`CRASH`**: revert `model.ts`, log the attempt as a crash note, and move on.

## Hard rules
- Edit **only** `autoresearch/model.ts`. Never touch:
  - the grader, views, tests or data
  - `holdout.lock`
  - `model.baseline.ts`
  - app code
- `model.ts` may import only types from `./view`. No I/O, no randomness, no clocks. It must stay deterministic and pure.
- Keep it explainable: named constants at the top and small functions. No black boxes, fitted tables per player, or lookup by player id, name or season.
- If two versions are within 0.2% on dev, prefer the simpler one. Removing code that doesn't help is a valid attempt.
- No new dependencies, paid APIs or keys. Never commit secrets.

## Idea menu (a starting point, not a script)
- **Recency:** an exponentially weighted mean with a tunable half-life instead of a flat mean.
- **One big game:** clip from game 1 instead of game 3; a narrower band; shrink the top week toward the median and the position baseline.
- **Regression:** per-position regression games; more weight on last season early in the year (`priorSeasonPointsPerGame`, `lastSeasonGames`).
- **Usage over points:** snap share, target share, carries and xFP trend more steadily than points. Blend more toward xFP, or build the usage factor from snaps/targets.
- **Vegas:** implied team total weight, spread for game script (RBs on favorites, passers on underdogs).
- **Opponent:** shrink the defense-vs-position factor toward 1 early in the season.
- **Injuries:** Questionable multiplier; a role bump when a same-position teammate with real xFP is Out.
