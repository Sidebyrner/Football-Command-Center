/**
 * Where the numbers come from, and under what licence — a static page at
 * /credits beside /privacy. Keep it in step with scripts/preprocess-nflverse.mjs
 * (the sources list at its top), config/dataSources and NOTICE.
 */
import { Link } from 'react-router-dom'
import { useTheme } from '@ui/theme'
import { dataSources } from '../../config/dataSources'
import './privacy.css'

export function CreditsPage() {
  const { resolved } = useTheme()
  const licensed = dataSources.licensedInsights
  return (
    <div className="fcc privacy" data-theme={resolved}>
      <main className="privacy-body">
        <p className="t-meta"><Link to="/">← Back to the app</Link></p>
        <h1 className="t-display">Credits and data sources</h1>
        <p className="t-body muted">Every number in Fantasy Command Center names its source on screen. This page lists those sources and the terms they come under. Fantasy Command Center is an independent project, not affiliated with or endorsed by Sleeper, the NFL, its teams or players, or any source below.</p>

        <h2 className="t-section">Your league</h2>
        <ul className="t-body">
          <li><b>Sleeper</b> — your league, rosters, matchups, transactions, drafts, the player list and trending adds and drops, read from <a href="https://docs.sleeper.com/" target="_blank" rel="noreferrer">Sleeper’s public API</a>. Read only: the app never signs in or changes anything in your league. Trending data courtesy of Sleeper.</li>
          {licensed && <li><b>Rotowire via Sleeper</b> — weekly projections and player news, labelled as such wherever they appear.</li>}
        </ul>

        <h2 className="t-section">Stats, usage and schedules</h2>
        <ul className="t-body">
          <li><b><a href="https://github.com/nflverse/nflverse-data" target="_blank" rel="noreferrer">nflverse</a></b> — weekly player and team stats, play-by-play, snap counts, injury reports and depth charts, under the <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a> licence. The weekly stat lines the app scores your league with are built from these.</li>
          <li><b><a href="https://github.com/ffverse/ffopportunity" target="_blank" rel="noreferrer">ffopportunity</a></b> (ffverse) — expected fantasy points (xFP). The models and data are licensed under <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA 4.0</a>; the xFP figures the app shows and derives from them are shared under the same licence.</li>
          <li><b><a href="https://github.com/dynastyprocess/data" target="_blank" rel="noreferrer">DynastyProcess</a></b> — the player ID crosswalk that joins Sleeper’s players to nflverse’s, published under GPL-3.0.</li>
          <li><b><a href="https://github.com/nflverse/nfldata" target="_blank" rel="noreferrer">nfldata</a></b> (Lee Sharpe, nflverse) — schedules, final scores and recorded closing spreads and totals.</li>
          {dataSources.restrictedData && <li><b>Pro Football Reference</b> advanced stats and <b>ESPN</b> QBR, through nflverse, in the player and team grades.</li>}
          {dataSources.restrictedData && <li><b>FantasyPros</b> expert consensus rankings, through DynastyProcess, in the draft tools.</li>}
        </ul>

        <h2 className="t-section">Everything else</h2>
        <ul className="t-body">
          <li>The Command Center projection, the stream models, grades and every other figure are the app’s own, computed in your browser from the sources above. The formulas are written out where each number appears.</li>
          <li>Typefaces from <b>Google Fonts</b>.</li>
          <li>Team names and abbreviations identify NFL clubs; they are used for reference only.</li>
        </ul>

        <p className="t-body muted">See also <Link to="/privacy">Privacy</Link> and <Link to="/terms">Terms</Link>.</p>
      </main>
    </div>
  )
}
