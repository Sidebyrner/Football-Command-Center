/**
 * Terms of use — a static page at /terms. Plain language, no payment terms
 * yet (they come with a paid tier). Keep in step with CreditsPage and
 * PrivacyPage.
 */
import { Link } from 'react-router-dom'
import { useTheme } from '@ui/theme'
import './privacy.css'

export function TermsPage() {
  const { resolved } = useTheme()
  return (
    <div className="fcc privacy" data-theme={resolved}>
      <main className="privacy-body">
        <p className="t-meta"><Link to="/">← Back to the app</Link></p>
        <h1 className="t-display">Terms of use</h1>
        <p className="t-body muted">Last updated 29 November 2026.</p>

        <h2 className="t-section">What this is</h2>
        <p className="t-body">Fantasy Command Center is an analysis tool for season-long fantasy football. It reads your league and public football data and shows recommendations with their sources. It is for entertainment and information only.</p>

        <h2 className="t-section">No guarantees</h2>
        <p className="t-body">Projections and recommendations are estimates. Data can be late, incomplete or wrong, and a source can change or stop without notice. The app is provided as is, without warranty of any kind. Decisions about your lineup, waivers and trades are yours.</p>

        <h2 className="t-section">Not for betting</h2>
        <p className="t-body">Nothing in the app is betting advice. Don’t use it to place wagers.</p>

        <h2 className="t-section">Not affiliated</h2>
        <p className="t-body">Fantasy Command Center is independent. It is not affiliated with or endorsed by Sleeper, the NFL, its clubs or players, or any data source listed on the <Link to="/credits">Credits</Link> page. Names and marks belong to their owners and are used only to identify them.</p>

        <h2 className="t-section">Your league data</h2>
        <p className="t-body">The app only reads your league; it never signs in to your fantasy platform or changes anything there. What it keeps and sends is set out in <Link to="/privacy">Privacy</Link>.</p>

        <h2 className="t-section">Fair use of the app</h2>
        <p className="t-body">Don’t use the app to overload the services it reads from, or to scrape and republish its data.</p>

        <h2 className="t-section">Changes</h2>
        <p className="t-body">These terms may change as the app does; the date above shows the latest version. Questions go through the feedback form in <Link to="/settings#beta">Settings</Link>.</p>
      </main>
    </div>
  )
}
