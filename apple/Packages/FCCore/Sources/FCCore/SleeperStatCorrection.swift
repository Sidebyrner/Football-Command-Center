import Foundation

/// Corrects Rotowire's projected stat lines (via Sleeper) before they are
/// scored.
///
/// Rotowire projects some stats far from what players record: first downs at
/// about 2.4× and 40+ yard catches at about 4×. In a league that pays for
/// those, the projection runs high by several points a player. Each projected
/// stat is multiplied by what players actually recorded ÷ what was projected.
///
/// The table was learned on 2026 weeks 2–7 (played player-weeks with a
/// projection, stats with 50+ projected) and frozen. On all of 2025 it cut the
/// miss on rostered players from 11.0 to 8.7 points a week in the reference
/// league, and changed nothing in standard PPR (`npm run backtest:validate` in
/// the web package, whose `SLEEPER_STAT_CORRECTION` is the same table).
/// Regenerate only from a fresh validation.
public enum SleeperStatCorrection {
    /// Actual ÷ projected, per Sleeper stat key; a stat not listed is left alone.
    public static let ratios: [String: Double] = [
        "ff": 1.0947,
        "fgm": 1.0235,
        "fgm_20_29": 1.2222,
        "fgm_30_39": 1.1524,
        "fgm_40_49": 1.1392,
        "fum": 1.3301,
        "fum_lost": 1.415,
        "fum_rec": 0.8178,
        "int": 0.9862,
        "pass_cmp_40p": 1.3403,
        "pass_fd": 0.4293,
        "pass_inc": 1.0518,
        "pass_int": 0.9853,
        "pass_sack": 0.8864,
        "pass_td": 1.0723,
        "pass_yd": 1.0356,
        "pts_allow_21_27": 0.5392,
        "rec_30_39": 0.2628,
        "rec_40p": 0.2601,
        "rec_fd": 0.4272,
        "rec_td": 0.9722,
        "rec_yd": 1.0277,
        "rush_fd": 0.4649,
        "rush_td": 0.9476,
        "rush_yd": 0.9317,
        "sack": 0.9188,
        "tkl_loss": 1.024,
        "xpm": 0.879,
    ]

    /// A projected stat line with each stat multiplied by its correction.
    public static func correct(_ stats: [String: Double]) -> [String: Double] {
        stats.reduce(into: [:]) { out, pair in out[pair.key] = pair.value * (ratios[pair.key] ?? 1) }
    }
}
