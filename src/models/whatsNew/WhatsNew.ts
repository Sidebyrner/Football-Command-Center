/**
 * "What's new": one announcement at a time, shown once per browser to people
 * who already use the app, and reopenable from Settings. Web only.
 *
 * `CURRENT_ANNOUNCEMENT` is the one shown. Older ones stay exported so their
 * copy (and the tests that keep it honest) isn't lost. Upcoming ones are
 * drafted in docs/release-notes.md.
 *
 * Every number in `PROJECTION_RETUNE` comes from `npm run backtest:validate`
 * (reports/validation-2025.json): settings learned on 2026 weeks 2–7, frozen,
 * scored on the whole 2025 season. Change that copy only with the report.
 */
import type { KeyValueStorage } from '../workspaces/KeyValueStorage'

export interface WhatsNewItem {
  title: string
  body: string
}

export interface Announcement {
  /** Stable id; a new announcement gets a new id so it shows again. */
  id: string
  date: string
  title: string
  intro: string
  items: WhatsNewItem[]
  footnote: string
}

export const PROJECTION_RETUNE: Announcement = {
  id: '2026-11-projection-retune',
  date: 'November 30, 2026',
  title: 'Sharper projections',
  intro: 'We replayed the 2026 season week by week, using only what was known before each kickoff, and retuned the projections on it. Then we checked the result on the whole 2025 season, which the tuning never saw.',
  items: [
    {
      title: 'Rotowire’s numbers, corrected for what players record',
      body: 'Rotowire projects some stats far from what players record: first downs about 2.4 times too often, 40+ yard catches about 4 times. Every projection is now corrected before it is scored in your settings. In a league that pays for first downs, that cut the average miss on rostered players from 11.0 to 8.7 points a week on 2025. In standard PPR it changes nothing.',
    },
    {
      title: 'A better Command Center projection',
      body: 'Our own projection now reads the betting lines’ team totals, a player’s expected points and the official injury report, and trusts a hot start less. On 2025 it ordered players better within each position (rank correlation 0.38 → 0.44), ranked team defenses far better (0.11 → 0.25), and the lineups it set scored about 4.4 more points a week.',
    },
    {
      title: 'What you’ll notice',
      body: 'If your league pays for first downs, projected totals in Matchup, Sit/Start and trades drop by a few points a player — they were too high. On the Command Center basis, a player listed Out projects 0 and one listed Questionable is 10% off.',
    },
  ],
  footnote: 'Tested on one 8-team league with first-down scoring, over 1,325 rostered player-weeks. Sleeper and ESPN still order players slightly better than our own projection; the correction is where most of the gain is.',
}

/** Planning's waiver suggestions ranked by fit with your lineup (Swift and web). */
export const LINEUP_UPGRADES: Announcement = {
  id: '2026-12-lineup-upgrades',
  date: 'December 2026',
  title: 'Waiver picks that fit your team',
  intro: 'Planning used to suggest free agents by points per game alone — so in a league that scores kickers high, the list was mostly kickers. Now every suggestion is ranked by how much it would add to your own lineup.',
  items: [
    {
      title: 'Ranked by what he adds to your lineup',
      body: 'Each free agent is tried in your best lineup, in your league’s own scoring and roster spots — FLEX, Superflex, IDP or whatever your league plays. You see how many points a week he’d add, and which starter he’d replace.',
    },
    {
      title: 'The cost is on the card',
      body: 'With a full roster every add means a drop. Each suggestion names the bench player you’d let go, and the gain already counts him.',
    },
    {
      title: 'Only real upgrades',
      body: 'A pickup has to beat one of your starters by a real margin, players on IR don’t count, and no single position can fill the list. If nobody on the wire beats your lineup, it says so instead of padding it.',
    },
    {
      title: 'Built on the retuned projections',
      body: 'Suggestions use the Command Center rest-of-season projection, retuned last week on a full season of games to read the betting lines and the injury report.',
    },
  ],
  footnote: 'Find it in Market › Planning › Waivers when you have no short bye weeks. With a short week, that card still shows who covers it.',
}

export const CURRENT_ANNOUNCEMENT: Announcement = LINEUP_UPGRADES

const SEEN_KEY = 'fcc.whatsNew.seen'

/** Which announcement this browser has seen, and whether the sheet is open. */
export class WhatsNewStore {
  private open = false
  private readonly listeners = new Set<() => void>()

  constructor(private readonly storage: KeyValueStorage, readonly announcement: Announcement = CURRENT_ANNOUNCEMENT) {}

  get isOpen(): boolean { return this.open }

  hasSeen(): boolean { return this.storage.getItem(SEEN_KEY) === this.announcement.id }

  /**
   * Called once the app knows who is visiting. Someone with a league (or in
   * the demo) who hasn't seen this announcement gets it; a first-time visitor
   * starts on the new projections, so it is marked seen without showing.
   */
  arrive(existingUser: boolean): void {
    if (this.hasSeen()) return
    if (existingUser) this.show()
    else this.storage.setItem(SEEN_KEY, this.announcement.id)
  }

  show(): void { this.set(true) }

  dismiss(): void {
    this.storage.setItem(SEEN_KEY, this.announcement.id)
    this.set(false)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getSnapshot = (): boolean => this.open

  private set(open: boolean) {
    if (this.open === open) return
    this.open = open
    for (const l of this.listeners) l()
  }
}
