# Autoresearch report: Command Center weekly projections (2026-12-07)

Every number below comes from a grader run:
- dev/train: `autoresearch/runs/20261207T204135.json`, the run that kept the final change
- holdout: `autoresearch/holdout_result.json`

Scoring is half PPR. Graded players are each week's top QB 32 / RB 60 / WR 84 / TE 36 by offensive snaps. Players who didn't play aren't graded.

## Result

| | Baseline (shipping today) | Winner | Change |
|---|---|---|---|
| **Dev 2025 MAE** | 4.9724 | **4.8203** | −3.06% |
| Dev after-a-big-game MAE (n=358) | 6.108 | 5.853 | −4.17% |
| Dev Spearman (within position-week) | 0.4478 | 0.4592 | +0.0114 |
| Dev coverage | 100% (3815/3815) | 100% (3815/3815) | — |
| Train 2021–24 MAE | 5.0301 | 4.9017 | −2.55% |
| Train after-a-big-game MAE (n=1395) | 6.402 | 6.135 | −4.17% |

Dev MAE by position:

| | QB | RB | WR | TE |
|---|---|---|---|---|
| Baseline | 6.770 | 5.035 | 4.692 | 3.928 |
| Winner | 6.365 | 4.891 | 4.611 | 3.821 |

Train MAE by season:

| | 2021 | 2022 | 2023 | 2024 |
|---|---|---|---|---|
| Baseline | 5.2423 | 5.0238 | 4.8913 | 4.9628 |
| Winner | 5.0965 | 4.8662 | 4.7801 | 4.8641 |

## Holdout (2026 weeks 1–13, scored once, after the loop stopped)

| Weeks | n | Baseline MAE | Winner MAE | Change | After-a-big-game MAE (baseline → winner) | Bootstrap win rate |
|---|---|---|---|---|---|---|
| All 1–13 | 2752 | 5.0326 | **4.8810** | −3.01% | 6.914 → 6.550 (n=241) | 100% |
| 2–11 (used to tune today's settings) | 2116 | 4.9816 | 4.8216 | −3.21% | 6.889 → 6.567 (n=208) | 100% |
| 1, 12, 13 (never used by anyone) | 636 | 5.2023 | 5.0787 | −2.38% | 6.712 → 6.212 (n=35) | 100% |

Holdout MAE by position, all weeks:

| | QB | RB | WR | TE |
|---|---|---|---|---|
| Baseline | 6.771 | 4.966 | 4.846 | 4.049 |
| Winner | 6.537 | 4.828 | 4.718 | 3.891 |

**The winner is better than the baseline on the holdout.** It's better in every slice and at every position, and the gain (−3.01%) is about the same size as on dev (−3.06%). That doesn't look like overfitting.

Two caveats:
- The never-used weeks are a small sample.
- Weeks 2–11 were used to tune today's shipping settings. That bias favors the baseline, so the winner's lead there is, if anything, understated.

## What changed (4 kept of 32 attempts)
1. **xFP blend 0.25 → 0.5:** pull the pace halfway toward expected points, because usage is steadier than points. (dev −0.61%)
2. **Blended prior, kept all season:** the prior is 50% last season's points per game and 50% his expected-points level, instead of last season only until week 3 and xFP after. (dev −0.56%)
3. **Dropped the recent-vs-season usage multiplier.** It was mostly noise. Simpler, and dev −0.78%.
4. **Implied team total weight 1 → 0.6:** the game-environment factor was double-counting offense quality the pace already carries. (dev −1.15%)

## What didn't work
- **Narrower clipping, clipping from the second game, clipping early games around the prior, a clipped last-season mean:** in-season one-big-game damping barely moved anything (≤ 0.11%). The one-big-game error fell anyway, through the stronger xFP blend and the better prior. Those two do the damping.
- **Recency weighting (half-life 4 games):** worse (−0.15%). Recent games add noise.
- **RB game script from the spread:** worse (−0.53%). It double-counts the implied total.
- **QB-specific regression, shorter usage window, more regression (12 games), a bigger xFP blend (0.65–0.7):** flat or worse.
- **Implied total weight 0.3:** +0.47% but ranking accuracy started to slip. Kept at 0.6.

## Near-misses: real but under the 0.5% bar
Each of these had a bootstrap win rate ≥ 98%. I didn't keep any of them, because the bar is the bar:
- **Role bump** (QB/RB get 25% of an Out/Doubtful same-position teammate's xFP): tried 4 times, +0.33–0.49% each time.
- **Matchup weight 0.5 → 0.25:** +0.22–0.35%.
- **Ramping the matchup factor in over the first 8 weeks:** +0.22%.

These are worth a follow-up loop with a longer dev set.

## Caveats
- **Selection.** Grading only players who got heavy snaps that week means every model looks about 0.6 pts low (bias ≈ −0.6). I didn't let the loop "fix" that with a flat boost or a bigger replacement-line prior. Either would over-project fringe players in the real app, where nobody knows in advance who will play.
- **Questionable / Out multipliers** can't be judged here for the same reason: players who sat aren't graded. They're unchanged.
- **Kickers and team defenses** aren't in this research. The proposed app change leaves their math exactly as it is.
- **40+ yard bonuses.** The nflverse history can't derive them, so the train/dev numbers are half PPR. The nflverse lines scored within 0.1 pt of Sleeper's on 99.36% of matched 2025 player-weeks (`__tests__/parity.spec.ts`).

The scoreboard is `autoresearch/results.tsv`: 33 rows (the baseline plus 32 attempts), 4 kept.
