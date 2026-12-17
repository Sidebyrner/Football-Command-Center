/**
 * The hub's saved copy of a manager's team. The first time a web-run manager
 * opens My team they see the roster the hub copied from Sleeper and say it's
 * theirs; after that it's one quiet line saying when it was saved and when it
 * stops following Sleeper. Teams whose lineups are set in Sleeper get a link
 * straight to their league there.
 */
import { useState } from 'react'
import { ExternalLink, ShieldCheck } from 'lucide-react'
import type { BowlState, YourCopy } from '@core/toiletBowl/api'
import type { BowlPlayer } from '@core/toiletBowl/rules'
import { bowlAPI, BowlError, setTeamToken } from '../bowlClient'
import { formatKickoff } from './shared'

/** The league on sleeper.com: the manager's own team page once they're signed in there. */
export const sleeperLeagueURL = (leagueID: string) => `https://sleeper.com/leagues/${encodeURIComponent(leagueID)}/team`

/** "Open Sleeper", for a lineup that's set there. */
export function SleeperLink({ leagueID, label = 'Open Sleeper', className = 'button' }: { leagueID: string; label?: string; className?: string }) {
  return (
    <a className={`${className} hub-sleeper-link`} href={sleeperLeagueURL(leagueID)} target="_blank" rel="noopener noreferrer">
      {label} <ExternalLink size={14} aria-hidden /><span className="sr-only"> (opens Sleeper in a new tab)</span>
    </a>
  )
}

const ORDER = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DL', 'LB', 'DB']
const rank = (p: BowlPlayer) => {
  const i = ORDER.indexOf(p.positions[0] ?? '')
  return i < 0 ? ORDER.length : i
}

/** Where the copy stands, in a line. */
export function copyLine(c: YourCopy): string {
  const saved = `${c.players.length} players`
  if (c.lockedAt) return `Your team is saved here, ${saved}, as it stood at ${formatKickoff(c.lockedAt)}. Changes in Sleeper don’t touch it now.`
  if (c.locksAt) return `Your team is saved here, ${saved}. It follows your Sleeper roster until ${formatKickoff(c.locksAt)}, then it’s locked.`
  return `Your team is saved here, ${saved}, and follows your Sleeper roster.`
}

export function TeamCopyCard({ state, onChange }: { state: BowlState; onChange: () => Promise<void> }) {
  const copy = state.yourCopy
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  if (!copy || !copy.hubRun) return null
  const team = state.you !== undefined ? state.teams[state.you]?.name : undefined

  if (copy.confirmedAt) {
    return (
      <p className="t-meta muted hub-copy-line">
        <ShieldCheck size={14} aria-hidden /> {copyLine(copy)}
      </p>
    )
  }

  const confirm = async () => {
    setBusy(true)
    setError(undefined)
    try {
      await bowlAPI.confirm(copy.players.map((p) => p.id))
      await onChange()
    } catch (e) {
      // A roster that changed while they looked comes back with the new one on the next read.
      setError(e instanceof BowlError || e instanceof Error ? e.message : String(e))
      if (e instanceof BowlError && e.status === 409) await onChange()
    } finally {
      setBusy(false)
    }
  }
  const players = [...copy.players].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))

  return (
    <section className="card hub-copy" aria-labelledby="hub-copy-title">
      <h3 id="hub-copy-title" className="hub-h2">Is this your team?</h3>
      <p className="t-body hub-copy-lede">
        {team ? <><b>{team}</b>, copied from Sleeper. </> : null}
        The hub keeps this copy so you can manage your team here, whatever happens in Sleeper.
        {copy.locksAt ? ` It follows Sleeper until ${formatKickoff(copy.locksAt)}, then it’s locked.` : copy.lockedAt ? ' It’s locked as it stood at the first kickoff.' : ''}
      </p>
      {error && <p className="t-body hub-team-error" role="alert">{error}</p>}
      <div className="hub-copy-actions">
        <button type="button" className="button primary" disabled={busy} onClick={() => void confirm()}>
          {busy ? 'Saving…' : 'Yes, save this team'}
        </button>
        <button type="button" className="button" disabled={busy} onClick={() => { setTeamToken(undefined); void onChange() }}>
          This isn’t my team
        </button>
      </div>
      <p className="t-meta muted hub-copy-fine">“This isn’t my team” signs you out on this device. Ask the commissioner for your own link.</p>
      <h4 id="hub-copy-players" className="hub-bench-sub">Your {players.length} players</h4>
      <ul className="hub-copy-list" aria-labelledby="hub-copy-players">
        {players.map((p) => (
          <li key={p.id}>
            <span className="hub-copy-pos">{p.positions[0] ?? '–'}</span>
            <span className="hub-copy-name">{p.name}</span>
            <span className="hub-copy-team">{p.team ?? 'FA'}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
