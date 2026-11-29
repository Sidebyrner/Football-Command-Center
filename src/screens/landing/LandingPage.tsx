/**
 * The public site's front door at `/`, for a visitor with no league set up
 * (config/dataSources `publicSite`). It says what the app does, opens the demo
 * league, and collects the waitlist the season-pass test reads: email, how
 * many Sleeper leagues, whether one is IDP, and whether $24.99 a season is
 * worth it. A returning visitor goes straight to the app.
 */
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useTheme } from '@ui/theme'
import { enterDemo } from '@ui/app/createServices'
import { looksLikeEmail, submitBetaForm } from '@ui/app/betaForms'
import { track } from '@ui/app/analytics'
import './landing.css'

const POINTS = [
  {
    title: 'Your scoring, exactly',
    body: 'Every linebacker, lineman and defensive back is projected in your league’s own IDP rules — solo and assisted tackles, sacks, TFLs, passes defended — not a generic ranking.',
  },
  {
    title: 'A range, not one number',
    body: 'Each defender gets a floor, a projection and a ceiling, from his snap share, his role and the offense he faces. Chase the ceiling or protect a lead.',
  },
  {
    title: 'Every number shows its source',
    body: 'Stats come from nflverse’s public play-by-play, scored in your league’s settings. Missing data shows as missing, never as zero.',
  },
]

type Status = { kind: 'idle' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'error'; message: string }

export function LandingPage() {
  const { resolved } = useTheme()
  useEffect(() => { track('pageview') }, [])

  const openDemo = () => {
    track('demo_open')
    enterDemo()
    location.assign(`${import.meta.env.BASE_URL}board?demo`)
  }

  return (
    <div className="fcc landing" data-theme={resolved}>
      <main className="landing-body">
        <header className="landing-hero">
          <p className="t-meta landing-eyebrow">Fantasy Command Center · for Sleeper leagues</p>
          <h1 className="t-display">IDP streaming for your Sleeper league, scored your way</h1>
          <p className="t-body landing-lede">Pick up the right defender every week. Fantasy Command Center reads your league, projects every available IDP in your exact scoring, and shows where each number comes from.</p>
          <div className="landing-actions">
            <button type="button" className="button primary" onClick={openDemo}>Try the demo league</button>
            <Link to="/settings" className="button">Connect your league</Link>
          </div>
          <p className="t-meta muted">Free while in beta. Read-only: it never signs in to Sleeper or changes your league.</p>
        </header>

        <section className="landing-points" aria-label="What it does">
          {POINTS.map((p) => (
            <article key={p.title} className="landing-point">
              <h2 className="t-section">{p.title}</h2>
              <p className="t-body">{p.body}</p>
            </article>
          ))}
        </section>

        <Waitlist />

        <footer className="landing-footer t-meta">
          <Link to="/privacy">Privacy</Link>
          <Link to="/credits">Credits and data sources</Link>
          <Link to="/terms">Terms</Link>
        </footer>
      </main>
    </div>
  )
}

function Waitlist() {
  const [email, setEmail] = useState('')
  const [leagues, setLeagues] = useState('1')
  const [idp, setIdp] = useState('yes')
  const [wouldPay, setWouldPay] = useState('')
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [emailError, setEmailError] = useState<string>()

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!looksLikeEmail(email)) { setEmailError('Enter an email address like name@example.com.'); return }
    setEmailError(undefined)
    setStatus({ kind: 'sending' })
    try {
      await submitBetaForm('waitlist', { email: email.trim(), leagues, idp, would_pay: wouldPay || 'no answer' })
      track('waitlist_submit', { leagues, idp, would_pay: wouldPay || 'no answer' })
      setStatus({ kind: 'sent' })
    } catch (error) {
      setStatus({ kind: 'error', message: (error as Error).message })
    }
  }

  if (status.kind === 'sent') {
    return (
      <section className="landing-waitlist card" aria-live="polite">
        <h2 className="t-section">You’re on the list</h2>
        <p className="t-body">You’ll get one email when the 2027 season pass opens. Meanwhile the app is free to use.</p>
      </section>
    )
  }

  return (
    <section className="landing-waitlist card" aria-labelledby="waitlist-title">
      <h2 id="waitlist-title" className="t-section">Join the waitlist for the 2027 season</h2>
      <p className="t-body muted">Four quick answers. They decide what gets built next.</p>
      <form className="landing-form" onSubmit={submit} noValidate>
        <label className="landing-field">
          <span className="t-meta">Email</span>
          <input id="waitlist-email" type="email" autoComplete="email" placeholder="name@example.com" value={email}
            onChange={(e) => { setEmail(e.target.value); setEmailError(undefined) }} aria-invalid={emailError ? true : undefined} aria-describedby={emailError ? 'waitlist-email-error' : undefined} />
          {emailError && <span id="waitlist-email-error" className="t-meta landing-error">{emailError}</span>}
        </label>
        <label className="landing-field">
          <span className="t-meta">Sleeper leagues you play in</span>
          <select id="waitlist-leagues" value={leagues} onChange={(e) => setLeagues(e.target.value)}>
            <option value="1">1</option>
            <option value="2-3">2–3</option>
            <option value="4+">4 or more</option>
          </select>
        </label>
        <fieldset className="landing-field">
          <legend className="t-meta">Is one of them an IDP league?</legend>
          <div className="landing-choices">
            {([['yes', 'Yes'], ['no', 'No']] as const).map(([v, label]) => (
              <label key={v}><input type="radio" name="idp" value={v} checked={idp === v} onChange={() => setIdp(v)} /> {label}</label>
            ))}
          </div>
        </fieldset>
        <fieldset className="landing-field">
          <legend className="t-meta">Would $24.99 for the whole season be worth it?</legend>
          <div className="landing-choices">
            {([['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No']] as const).map(([v, label]) => (
              <label key={v}><input type="radio" name="would_pay" value={v} checked={wouldPay === v} onChange={() => setWouldPay(v)} /> {label}</label>
            ))}
          </div>
        </fieldset>
        <button type="submit" className="button primary" disabled={status.kind === 'sending'}>{status.kind === 'sending' ? 'Joining…' : 'Join the waitlist'}</button>
        {status.kind === 'error' && <p className="t-meta landing-error" role="alert">{status.message}</p>}
        <p className="t-meta muted">Used only to tell you when the season pass opens. <Link to="/privacy">Privacy</Link></p>
      </form>
    </section>
  )
}
