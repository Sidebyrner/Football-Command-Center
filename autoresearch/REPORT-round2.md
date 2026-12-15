# Autoresearch round 2: Command Center weekly projections (2026-12-07)

This round starts from round one's winner (dev MAE 4.8203) on `autoresearch/2026-12-07`. It follows `program.md` unchanged: only `model.ts` was edited, nothing locked was touched, and the 2026 holdout was **not** scored again.

Every number below comes from a grader run:
- the keep: `autoresearch/runs/20261207T211931.json`
- every attempt: the rows of `results.tsv` from `20261207T211922` on

## Result: 1 kept of 11 attempts

| | Round-one winner | Round-two winner | Change |
|---|---|---|---|
| **Dev 2025 MAE** | 4.8203 | **4.7942** | −0.54% |
| Bootstrap win rate (paired week blocks) | | 99.7% | |
| Dev after-a-big-game MAE (n=358) | 5.853 | 5.802 | −0.87% |
| Dev Spearman (within position-week) | 0.4592 | 0.4624 | +0.0032 |
| Dev coverage | 100% (3815/3815) | 100% (3815/3815) | — |
| Dev bias | −0.634 | −0.531 | |
| Train 2021–24 MAE | 4.9017 | 4.8704 | −0.64% |
| vs. shipping baseline (dev 4.9724) | −3.06% | −3.58% | |

Dev MAE by position:

| | QB | RB | WR | TE |
|---|---|---|---|---|
| Round-one winner | 6.365 | 4.891 | 4.611 | 3.821 |
| Round-two winner | 6.278 | 4.854 | 4.608 | 3.812 |

Train MAE by season (round one → round two): 2021 5.0965 → 5.0571, 2022 4.8662 → 4.8327, 2023 4.7801 → 4.7517, 2024 4.8641 → 4.8402. Every train season improved.

## What was kept
**QB/RB role bump plus a lighter matchup factor** (one attempt, two of round one's near-misses together):
- A QB or RB gets 25% of the expected points (his league's scale) of a same-position teammate listed Out or Doubtful. WR and TE get nothing.
- The defense-vs-position weight goes from 0.5 to 0.25.

Alone, each was under the bar in round one (+0.33% and +0.22% on this same model). Together they clear it: +0.54%, 99.7%. Most of the gain is at QB (6.365 → 6.278).

## What didn't work (all on top of the keep)
| Attempt | Dev change | Win rate |
|---|---|---|
| Matchup weight back to 0.5, ramped in over weeks 1–8 | +0.01% | 53.9% (and train worse by 0.28%) |
| Matchup weight 0.25, ramped in over weeks 1–8 | +0.07% | 97.1% |
| Matchup weight 0 (off) | −0.12% | 19.9% |
| Role bump RB share 0.25 → 0.4 | −0.09% | 15.0% |
| Role bump QB share 0.25 → 0.4 | −0.12% | 1.9% |
| Role bump for WR/TE at 0.1 | −0.02% | 35.9% |
| Implied team total weight 0.6 → 0.45 | +0.22% | 100% |
| Implied team total weight 0.6 → 0.3 | +0.30% | 98.3% |
| xFP level joins the prior from 1 usage week (was 3) | −0.33% | 2.6% |
| Team total 0.3 + matchup ramp | +0.35% | 98.7% |

So 25% is the right role-bump share, and once the matchup weight is 0.25 the ramp adds almost nothing. The loop stopped on the rule: 10 non-improving attempts in a row after the keep.

**Near-miss to remember:** a lower implied team total weight (0.3–0.45) keeps winning with a ≥98% bootstrap but stays under 0.5%. Dev Spearman doesn't drop at 0.45 (0.4592) or with the ramp (0.4592), but falls to 0.4576 at 0.3 alone. The gain is mostly QB.

## Caveats
- **Holdout not used.** 2026 weeks 1–13 were spent in round one and `holdout.ts` refuses to re-score them. Once 2026 weeks 14+ are complete, they could validate this change. Until then, its only evidence is dev 2025 and train 2021–24.
- **Some of the gain is level, not ranking.** The role bump only adds points, and the graded set has a selection bias (top snap-getters, bias ≈ −0.6). Dev bias went from −0.634 to −0.531. Spearman also improved (+0.0032), so it isn't only the level. But in the app, a backup who gets the bump and then doesn't get the snaps isn't graded here.
- **Data cache.** A fresh `npm run ar:fetch` today produced data whose checksum no longer matches `holdout.lock` (the raw nflverse files differ, back to 2020), and the grader stopped. I didn't re-lock anything. I graded against the cache in the main checkout, whose checksum matches the lock exactly (`e3a78bb0…`). That is the same data round one used, which is why the baseline reproduced 4.8203 exactly.
