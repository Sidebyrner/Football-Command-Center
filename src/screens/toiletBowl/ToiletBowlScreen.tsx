/**
 * Toilet Bowl — Whack-A-Mole's losers' match, run the way the commissioner
 * posted it: the two first-round losers' starters, added up over the three
 * playoff weeks, and the lowest total is flushed. Playoff teams join the
 * Sewer Line as they're knocked out.
 *
 * The first week runs on Sleeper. After that, managers set their lineups here
 * from rosters frozen at the first kickoff, so the match goes on even if
 * Sleeper won't take their lineups. The server keeps the official copy.
 */
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Award, CheckCircle2, Lock, LogOut, Mail, ShieldCheck, Toilet, Trophy } from 'lucide-react'
import type { BowlState, BowlWeek, LineupSource } from '@core/toiletBowl/api'
import { sameTeam } from '@core/toiletBowl/cup'
import type { BowlGame } from '@core/toiletBowl/games'
import { isLocked, playerKickoff, slotAccepts, slotLabel, type BowlPlayer, type Lineup } from '@core/toiletBowl/rules'
import { AboutThisData, Callout, ScreenHero, ScreenSection, SegmentBar, StatusLabel } from '@ui/components/Screen'
import { ErrorState, InlineErrorBanner, LoadingPlaceholder } from '@ui/components/State'
import { PositionChip } from '@ui/components/Player'
import { adminToken, bowlAPI, BowlError, setAdminToken, setTeamToken, useBowlState } from './bowlClient'
import './toiletBowl.css'

const HUE = 'var(--hue-bowl)'
const pts = (v: number | undefined) => (v === undefined ? '–' : v.toFixed(2))
const errorText = (e: unknown) => (e instanceof BowlError || e instanceof Error ? e.message : String(e))

export function ToiletBowlScreen() {
  const { state, error, notice, reload } = useBowlState()
  const [weekKey, setWeekKey] = useState<string>()

  if (!state) {
    return error ? <ErrorState message={error} onRetry={() => void reload()} /> : <LoadingPlaceholder label="Loading the Toilet Bowl…" />
  }
  const week = Number(weekKey ?? state.currentWeek)
  const data = state.weekData[week]!
  const name = (r: number | undefined) => (r === undefined ? '' : state.teams[r]?.name ?? `Team ${r}`)
  const you = state.you !== undefined ? data.lineups[state.you] : undefined
  const lastWeek = state.weeks[state.weeks.length - 1]!

  return (
    <div className="bowl" style={{ '--hue-bowl': 'var(--hue-team)' } as CSSProperties}>
      <BowlHero state={state} name={name} />
      {error && <InlineErrorBanner message={error} />}
      {notice && state.you === undefined && (
        <Callout tone="caution"><p className="t-body" style={{ margin: 0 }}>{notice}</p></Callout>
      )}
      {state.isVoid && (
        <Callout tone="caution">
          <p className="t-body" style={{ margin: 0 }}>
            <strong>Multi-week offer void.</strong> Week {state.weeks[0]}’s result is the official result of the season.
          </p>
        </Callout>
      )}
      {state.punishment && (
        <Callout tone="sit">
          <p className="t-micro muted" style={{ margin: 0 }}>The flush</p>
          <p className="t-body" style={{ margin: '2px 0 0' }}>{state.punishment}</p>
        </Callout>
      )}
      <Scoreboard state={state} name={name} />

      <ScreenSection title={`Week ${week}`} icon={Toilet} hue={HUE} subtitle={weekSubtitle(state, data)}>
        <SegmentBar
          options={state.weeks.map(String)}
          value={String(week)}
          label={(w) => `Week ${w}`}
          onChange={setWeekKey}
          ariaLabel="Week"
        />
        <div className="bowl-matchup">
          {state.bowl.map((r) => <LineupCard key={r} state={state} data={data} rosterID={r} name={name(r)} />)}
        </div>
      </ScreenSection>

      {state.you !== undefined && you?.editable && !data.stampedAt && (
        <LineupEditor key={week} state={state} data={data} rosterID={state.you} onSaved={reload} />
      )}
      {you?.sleeperGame && !data.stampedAt && (
        <Callout tone="caution">
          <p className="t-body" style={{ margin: 0 }}>
            You play {you.sleeperGame} in Sleeper in week {week}. Set that lineup in Sleeper; the hub follows it.
          </p>
        </Callout>
      )}

      {data.awards && <Awards state={state} data={data} name={name} />}

      <Games state={state} data={data} name={name} />

      {/* In Bowl Week every team has a named game, so the games take the Sewer Line's place. */}
      {week > state.weeks[0]! && week !== lastWeek && <SewerLine state={state} data={data} name={name} />}
      {state.hall.length > 0 && <HallOfFlush state={state} />}

      <SignIn state={state} name={name} onChange={reload} />
      <AdminPanel state={state} name={name} onChange={reload} />

      <AboutThisData>
        <p>The commissioner’s rules: the starters of the two teams in Sleeper’s first-round losers’ game are added up over weeks {state.weeks.join(', ')}. The lowest total is flushed. If lineups can’t be set after week {state.weeks[0]}, the multi-week offer is void and week {state.weeks[0]} decides it.</p>
        <p>Week {state.weeks[0]} lineups are set in Sleeper. After that they’re set here, from the roster each team had at the first kickoff of week {state.weeks[0]}. There are no pickups. A player locks when his game kicks off.</p>
        <p>Week {state.weeks[0]} points are Sleeper’s own. From week {state.weeks[1]} the hub keeps score itself: each starter’s live stat line is scored with the league’s exact settings, the same numbers Sleeper would show, refreshed about once a minute during games. On Tuesday, once stats are final, the commissioner stamps the week. That stamp, or his correction to match the shared sheet, is what counts.</p>
        <p>The Sewer Line is for bragging rights only: playoff teams join it the week after they’re knocked out, and the lowest score each week gets called out. While a Sewer team still plays a placement game in Sleeper, the hub mirrors that lineup. In a week Sleeper gives them nothing, they set it here, from their roster as it stood at that week’s first kickoff.</p>
        <p>Week {lastWeek} is Bowl Week: every team plays a named game. The {state.leagueName} Bowl crowns the champion (🏆), the Bronze Bowl settles 3rd place (🥉), the Plunger Bowl is the round-one losers’ rematch for the Plunger Cup (🪠), and the Toilet Bowl decides who gets flushed. Badges stay next to the winners’ names until they’re won again. The Hall of Flush keeps every season’s titles.</p>
        <p>Weekly awards cover every team on the hub; in Bowl Week that’s the whole league, with a Bowl Week MVP and a Sewer Rat for the lowest team score, champions included. Bench Blunder compares the lineup started with the best one the roster allowed. Achievements (Upset, Photo Finish, Blowout, Kicker Hero) show on each game while it’s played and stick once it’s final.</p>
      </AboutThisData>
    </div>
  )
}

// MARK: - Hero and scoreboard

function BowlHero({ state, name }: { state: BowlState; name: (r?: number) => string }) {
  const s = state.standing
  const loser = s.onTheBowl
  const opener = state.weekData[state.weeks[0]!]!
  const started = hasStarted(state, opener)
  const lastWeek = s.countedWeeks[s.countedWeeks.length - 1]
  const answer = !started
    ? state.bowl.map((r) => name(r)).join(' vs ')
    : loser === undefined ? 'Dead even' : s.decided ? `${name(loser)} got flushed` : `${name(loser)} is on the bowl`
  const detail = s.decided
    ? 'It’s official. Don’t get flushed next year.'
    : !started && opener.firstKickoff
      ? `Kicks off ${formatKickoff(opener.firstKickoff)}. Lowest total after week ${lastWeek} gets flushed.`
      : `Lowest total after week ${lastWeek} gets flushed.`
  const weeks = s.countedWeeks.length > 1 ? `Weeks ${s.countedWeeks[0]}–${lastWeek}` : `Week ${s.countedWeeks[0]}`
  return (
    <ScreenHero
      overline={`Toilet Bowl · ${weeks}`}
      icon={Toilet}
      hue={HUE}
      answer={answer}
      detail={detail}
      tone={s.decided ? 'sit' : undefined}
      stats={started ? s.totals.map((t) => ({ value: pts(t.total), label: name(t.rosterID) })) : []}
    />
  )
}

const hasStarted = (state: BowlState, d: BowlWeek) => Boolean(d.stampedAt) || (d.firstKickoff !== undefined && state.now >= d.firstKickoff)

const formatKickoff = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function weekStatus(state: BowlState, d: BowlWeek): { label: string; tone: 'start' | 'caution' | undefined } {
  if (d.stampedAt) return { label: d.overrides ? 'Final*' : 'Final', tone: 'start' }
  if (hasStarted(state, d)) return { label: 'Live', tone: 'caution' }
  return { label: 'Upcoming', tone: undefined }
}

function weekSubtitle(state: BowlState, d: BowlWeek): string {
  const status = d.stampedAt && d.overrides ? 'Final, with corrections (*)' : weekStatus(state, d).label
  const where = d.hubOpen ? 'Lineups set and scored here.' : 'Lineups set in Sleeper.'
  const kick = d.firstKickoff ? ` First kickoff ${formatKickoff(d.firstKickoff)}.` : ''
  return `${status}. ${where}${kick}`
}

function Scoreboard({ state, name }: { state: BowlState; name: (r?: number) => string }) {
  const counted = new Set(state.standing.countedWeeks)
  const total = (r: number) => state.standing.totals.find((t) => t.rosterID === r)?.total
  return (
    <ScreenSection title="Scoreboard" hue={HUE} subtitle="Starters’ points by week. Lowest total is flushed.">
      <div className="card bowl-scoreboard">
        <table>
          <caption className="sr-only">Toilet Bowl scores by week</caption>
          <thead>
            <tr>
              <th scope="col" className="t-micro muted">Team</th>
              {state.weeks.map((w) => {
                const st = weekStatus(state, state.weekData[w]!)
                return (
                  <th key={w} scope="col" className="t-micro muted num">
                    Wk {w}
                    <span className={`bowl-status${st.tone ? ` bowl-status-${st.tone}` : ''}`}>{counted.has(w) ? st.label : 'Void'}</span>
                  </th>
                )
              })}
              <th scope="col" className="t-micro muted num">Total</th>
            </tr>
          </thead>
          <tbody>
            {state.bowl.map((r) => (
              <tr key={r} className={state.standing.onTheBowl === r ? 'bowl-low' : undefined}>
                <th scope="row" className="t-body">
                  {name(r)}<CupBadge state={state} rosterID={r} />
                  {state.standing.onTheBowl === r && <span className="t-meta bowl-low-tag"><Toilet size={12} aria-hidden /> On the bowl</span>}
                </th>
                {state.weeks.map((w) => {
                  const d = state.weekData[w]!
                  const v = d.overrides?.[r] ?? d.final?.[r] ?? (hasStarted(state, d) ? d.live[r] : undefined)
                  return (
                    <td key={w} className={`num t-body${counted.has(w) ? '' : ' muted bowl-struck'}`}>
                      {pts(v)}{d.overrides?.[r] !== undefined && <span className="sr-only"> (corrected)</span>}{d.overrides?.[r] !== undefined && <sup aria-hidden>*</sup>}
                    </td>
                  )
                })}
                <td className="num t-section">{hasStarted(state, state.weekData[state.weeks[0]!]!) ? pts(total(r)) : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ScreenSection>
  )
}

// MARK: - Lineups

const SOURCE_LABEL: Record<LineupSource, string> = {
  hub: 'Set here',
  sleeper: 'From Sleeper',
  carried: 'Carried over from last week',
  none: 'No lineup yet',
  sleeperGame: 'Mirrors Sleeper',
}

const sourceText = (entry: BowlWeek['lineups'][number] | undefined) =>
  !entry ? SOURCE_LABEL.none : entry.sleeperGame ? `Playing ${entry.sleeperGame} in Sleeper` : SOURCE_LABEL[entry.source]

const BADGES = [
  { key: 'champion', mark: '🏆', label: 'Reigning champion' },
  { key: 'bronze', mark: '🥉', label: 'Bronze Bowl holder' },
  { key: 'plungerCup', mark: '🪠', label: 'Plunger Cup holder' },
] as const

/** Badges next to a team's name, until each title is won again. */
function CupBadge({ state, rosterID }: { state: BowlState; rosterID: number }) {
  const team = state.teams[rosterID]
  if (!team) return null
  const held = BADGES.filter((b) => { const h = state.badges[b.key]; return h && sameTeam(h, team) })
  return held.length ? <>{held.map((b) => <span key={b.key} className="bowl-badge" role="img" aria-label={b.label} title={b.label}>{b.mark}</span>)}</> : null
}

function LineupCard({ state, data, rosterID, name }: { state: BowlState; data: BowlWeek; rosterID: number; name: string }) {
  const entry = data.lineups[rosterID]
  const roster = data.rosters[rosterID] ?? state.rosters[rosterID] ?? []
  const byID = new Map(roster.map((p) => [p.id, p]))
  const total = data.overrides?.[rosterID] ?? data.final?.[rosterID] ?? (hasStarted(state, data) ? data.live[rosterID] : undefined)
  return (
    <div className="card bowl-lineup">
      <header className="bowl-lineup-head">
        <div>
          <div className="t-section">{name}<CupBadge state={state} rosterID={rosterID} />{state.you === rosterID && <span className="t-meta muted"> · you</span>}</div>
          <div className="t-meta muted">{sourceText(entry)}</div>
        </div>
        <div className="t-title num">{pts(total)}</div>
      </header>
      <ol className="bowl-slots">
        {state.slots.map((slot, i) => {
          const id = entry?.lineup[i] ?? null
          const p = id ? byID.get(id) : undefined
          return (
            <li key={i} className="bowl-slot">
              <span className="bowl-slot-label t-micro muted">{slotLabel(slot)}</span>
              <span className="bowl-slot-name t-body">{p ? p.name : id ? id : <span className="muted">Empty</span>}</span>
              {p && <span className="t-meta muted">{p.team ?? 'FA'}</span>}
              {p && isLocked(p, data.kickoffs, state.now) && <Lock size={12} className="muted" aria-label="Locked" />}
              <span className="num t-body bowl-slot-pts">{id && hasStarted(state, data) ? pts(data.points[id] ?? 0) : ''}</span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function LineupEditor({ state, data, rosterID, onSaved }: { state: BowlState; data: BowlWeek; rosterID: number; onSaved: () => Promise<void> }) {
  const current = data.lineups[rosterID]!.lineup
  const [draft, setDraft] = useState<Lineup>(current)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  // A fresh copy from the server (after a save, or another device's) replaces the draft.
  const currentKey = current.join(',')
  useEffect(() => setDraft(current), [currentKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const roster = data.rosters[rosterID] ?? state.rosters[rosterID] ?? []
  const byID = useMemo(() => new Map(roster.map((p) => [p.id, p])), [roster])
  const now = Date.now()
  const locked = (p: BowlPlayer | undefined) => isLocked(p, data.kickoffs, now)
  const dirty = draft.some((id, i) => id !== current[i])
  const bench = roster.filter((p) => !draft.includes(p.id))

  const choose = (i: number, id: string) => {
    setMessage(undefined)
    setDraft((d) => {
      const next = [...d]
      const from = next.indexOf(id)
      // Picking a player already in another slot swaps the two, when both fit.
      if (from >= 0 && from !== i) {
        const displaced = next[i] ?? null
        const fits = !displaced || slotAccepts(state.slots[from]!, byID.get(displaced)?.positions ?? [])
        next[from] = fits ? displaced : null
      }
      next[i] = id || null
      return next
    })
  }

  const save = async () => {
    setSaving(true)
    setMessage(undefined)
    try {
      await bowlAPI.saveLineup(data.week, draft)
      setMessage({ ok: true, text: 'Lineup saved.' })
      await onSaved()
    } catch (e) {
      setMessage({ ok: false, text: errorText(e) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <ScreenSection title="Your lineup" hue={HUE} subtitle={`Week ${data.week}, from your frozen roster. A player locks at his kickoff.`}>
      <div className="card bowl-editor">
        <ol className="bowl-slots">
          {state.slots.map((slot, i) => {
            const id = draft[i] ?? null
            const p = id ? byID.get(id) : undefined
            const slotLocked = locked(p) || (current[i] ? locked(byID.get(current[i]!)) : false)
            const options = roster.filter((c) => slotAccepts(slot, c.positions))
            return (
              <li key={i} className="bowl-slot bowl-slot-edit">
                <label className="bowl-slot-label t-micro muted" htmlFor={`bowl-slot-${i}`}>{slotLabel(slot)}</label>
                {slotLocked ? (
                  <span className="bowl-slot-name t-body"><Lock size={12} aria-hidden /> {p?.name ?? 'Empty'} <span className="t-meta muted">locked</span></span>
                ) : (
                  <select id={`bowl-slot-${i}`} className="bowl-select t-body" value={id ?? ''} onChange={(e) => choose(i, e.target.value)}>
                    <option value="">Empty</option>
                    {options.map((c) => {
                      const elsewhere = draft.indexOf(c.id)
                      const off = locked(c)
                      return (
                        <option key={c.id} value={c.id} disabled={off}>
                          {c.name} · {c.team ?? 'FA'}{off ? ' · locked' : elsewhere >= 0 && elsewhere !== i ? ` · in ${slotLabel(state.slots[elsewhere]!)}` : ''}
                        </option>
                      )
                    })}
                  </select>
                )}
                {p && <PositionChip position={p.positions[0]} />}
              </li>
            )
          })}
        </ol>
        {bench.length > 0 && (
          <details className="bowl-bench">
            <summary className="t-meta muted">Bench ({bench.length})</summary>
            <ul>
              {bench.map((p) => (
                <li key={p.id} className="t-body">
                  {p.name} <span className="t-meta muted">{p.positions.join('/')} · {p.team ?? 'FA'}{kickoffNote(p, data, now)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="bowl-actions">
          <button type="button" className="button primary" disabled={!dirty || saving} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save lineup'}
          </button>
          {dirty && <button type="button" className="button" onClick={() => { setDraft(current); setMessage(undefined) }}>Undo changes</button>}
          {message && (message.ok
            ? <StatusLabel tone="start">{message.text}</StatusLabel>
            : <span className="t-body" role="alert" style={{ color: 'var(--sit)' }}>{message.text}</span>)}
        </div>
      </div>
    </ScreenSection>
  )
}

function kickoffNote(p: BowlPlayer, data: BowlWeek, now: number): string {
  const k = playerKickoff(p, data.kickoffs)
  if (k === undefined) return ' · no game'
  if (now >= k) return ' · locked'
  return ` · ${new Date(k).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`
}

// MARK: - Sewer Line

function SewerLine({ state, data, name }: { state: BowlState; data: BowlWeek; name: (r?: number) => string }) {
  const rows = data.sewer
    .map((r) => ({ r, total: data.overrides?.[r] ?? data.final?.[r] ?? data.live[r] ?? 0 }))
    .sort((a, b) => a.total - b.total)
  const started = data.firstKickoff !== undefined && state.now >= data.firstKickoff
  return (
    <ScreenSection title="Sewer Line" hue={HUE} count={rows.length} subtitle="Playoff teams that got knocked out. The lowest score this week gets called out. Bragging rights only.">
      {rows.length === 0 ? (
        <p className="t-body muted">Nobody’s been knocked out of the playoffs yet. Check back after week {data.week - 1}.</p>
      ) : (
        <>
          <div className="card bowl-sewer">
            {rows.map(({ r, total }, i) => (
              <div key={r} className="bowl-sewer-row">
                <span className="t-body">
                  {name(r)}<CupBadge state={state} rosterID={r} />{state.you === r && <span className="t-meta muted"> · you</span>}
                  <span className="t-meta muted bowl-row-note">{sourceText(data.lineups[r])}</span>
                </span>
                {i === 0 && started && rows.length > 1 && <span className="t-meta bowl-low-tag"><Toilet size={12} aria-hidden /> Lowest</span>}
                <span className="num t-body">{started ? pts(total) : '–'}</span>
              </div>
            ))}
          </div>
          <details className="bowl-bench">
            <summary className="t-meta muted">Sewer Line lineups</summary>
            <div className="bowl-matchup">
              {rows.map(({ r }) => <LineupCard key={r} state={state} data={data} rosterID={r} name={name(r)} />)}
            </div>
          </details>
        </>
      )}
    </ScreenSection>
  )
}

// MARK: - Awards, the Plunger Cup and the Hall of Flush

function Awards({ state, data, name }: { state: BowlState; data: BowlWeek; name: (r?: number) => string }) {
  const a = data.awards!
  const playerName = (r: number, id: string) => (data.rosters[r] ?? state.rosters[r] ?? []).find((p) => p.id === id)?.name ?? id
  const items = [
    a.mvp && { title: 'Bowl Week MVP', who: playerName(a.mvp.rosterID, a.mvp.playerID), detail: `${pts(a.mvp.points)} for ${name(a.mvp.rosterID)}` },
    a.top && { title: 'Top score', who: name(a.top.rosterID), detail: `${pts(a.top.total)} points` },
    a.sewerRat && { title: 'Sewer Rat', who: name(a.sewerRat.rosterID), detail: `Lowest score in the league: ${pts(a.sewerRat.total)}` },
    a.benchBlunder && { title: 'Bench Blunder', who: name(a.benchBlunder.rosterID), detail: `Left ${pts(a.benchBlunder.left)} on the bench (best lineup ${pts(a.benchBlunder.best)})` },
    a.dud && { title: 'Dud of the Week', who: playerName(a.dud.rosterID, a.dud.playerID), detail: `${pts(a.dud.points)} for ${name(a.dud.rosterID)}` },
  ].filter((x): x is { title: string; who: string; detail: string } => Boolean(x))
  if (items.length === 0) return null
  return (
    <ScreenSection title={`Week ${data.week} awards`} icon={Award} hue={HUE} subtitle={data.stampedAt ? 'Every team on the hub this week. Final.' : 'Every team on the hub this week, so far.'}>
      <div className="bowl-awards">
        {items.map((it) => (
          <div key={it.title} className="card bowl-award">
            <div className="t-micro muted">{it.title}</div>
            <div className="t-section">{it.who}</div>
            <div className="t-meta muted">{it.detail}</div>
          </div>
        ))}
      </div>
    </ScreenSection>
  )
}

function Games({ state, data, name }: { state: BowlState; data: BowlWeek; name: (r?: number) => string }) {
  const started = hasStarted(state, data)
  const isBowlWeek = data.week === state.weeks[state.weeks.length - 1]
  return (
    <ScreenSection title={isBowlWeek ? 'Bowl Week' : `Week ${data.week} games`} icon={Trophy} hue={HUE} count={data.games.length}
      subtitle={isBowlWeek ? 'Every team plays a named game.' : 'Every game this week.'}>
      <div className="bowl-matchup">
        {data.games.map((g) => <GameCard key={g.id} state={state} game={g} started={started} name={name} />)}
      </div>
      {data.byes.length > 0 && <p className="t-meta muted" style={{ margin: 0 }}>Bye: {data.byes.map((r) => name(r)).join(', ')}</p>}
    </ScreenSection>
  )
}

function GameCard({ state, game, started, name }: { state: BowlState; game: BowlGame; started: boolean; name: (r?: number) => string }) {
  const rows = game.teams.length ? game.teams : []
  return (
    <div className="card bowl-sewer">
      <div className="t-section">{game.name}</div>
      <div className="t-meta muted">
        {game.leg ? `Leg ${game.leg.index} of ${game.leg.of}, running total. ` : ''}
        {game.where === 'sleeper' ? 'Played in Sleeper.' : 'Lineups set here.'}
        {game.title && game.kind !== 'toilet' ? ` Winner: ${game.title}.` : ''}
      </div>
      {game.stakes && <div className="t-meta">{game.stakes}</div>}
      {rows.map((r) => (
        <div key={r} className="bowl-sewer-row">
          <span className="t-body">{name(r)}<CupBadge state={state} rosterID={r} />{state.seeds[r] ? <span className="t-meta muted"> · No. {state.seeds[r]}</span> : null}</span>
          {game.winner === r && <span className="t-meta bowl-win-tag"><Trophy size={12} aria-hidden /> {game.kind === 'toilet' ? 'Escaped' : 'Won'}</span>}
          {game.kind === 'toilet' && game.loser === r && <span className="t-meta bowl-low-tag"><Toilet size={12} aria-hidden /> Flushed</span>}
          <span className="num t-body">{started ? pts(game.score[r]) : '–'}</span>
        </div>
      ))}
      {game.placeholders.map((p) => <div key={p} className="bowl-sewer-row t-meta muted">{p}</div>)}
      {game.escape && started && <div className="t-meta">{name(game.escape.rosterID)} is {pts(game.escape.behindBy)} behind.</div>}
      {game.legs && game.legs.length > 0 && (
        <ol className="bowl-legs t-meta">
          {game.legs.map((l, i) => (
            <li key={l.week}>
              Leg {i + 1}, week {l.week}:{' '}
              {l.winner !== undefined ? `${name(l.winner)} by ${pts(l.margin)}`
                : l.leader !== undefined ? `${name(l.leader)} ahead by ${pts(l.margin)}, live`
                : l.final ? 'tied' : 'level, live'}
            </li>
          ))}
        </ol>
      )}
      {game.previous && <div className="t-meta muted">Week {game.previous.week}: {game.teams.map((r) => `${name(r)} ${pts(game.previous!.totals[r])}`).join(', ')}</div>}
      {game.achievements.length > 0 && (
        <div className="bowl-chips">
          {game.achievements.map((a) => <span key={a.id} className="t-meta bowl-win-tag" title={a.detail}>{a.label}{a.provisional ? ' (so far)' : ''}</span>)}
        </div>
      )}
    </div>
  )
}

function HallOfFlush({ state }: { state: BowlState }) {
  const t = (x?: { name: string; owner?: string }) => (x ? <>{x.name}{x.owner && <span className="t-meta muted"> · {x.owner}</span>}</> : <span className="muted">–</span>)
  return (
    <ScreenSection title="Hall of Flush" hue={HUE} subtitle="Every season’s titles.">
      <div className="card bowl-scoreboard">
        <table>
          <caption className="sr-only">Hall of Flush</caption>
          <thead>
            <tr>
              <th scope="col" className="t-micro muted">Season</th>
              <th scope="col" className="t-micro muted">🏆 Champion</th>
              <th scope="col" className="t-micro muted">🥉 Bronze</th>
              <th scope="col" className="t-micro muted">🪠 Plunger</th>
              <th scope="col" className="t-micro muted">Flushed</th>
              <th scope="col" className="t-micro muted">Sewer Rat</th>
            </tr>
          </thead>
          <tbody>
            {state.hall.map((e) => (
              <tr key={e.season}>
                <th scope="row" className="t-body">{e.season}</th>
                <td className="t-body">{t(e.champion)}</td>
                <td className="t-body">{t(e.bronze)}</td>
                <td className="t-body">{t(e.plungerCup)}</td>
                <td className="t-body">{t(e.flushed)}</td>
                <td className="t-body">{t(e.sewerRat)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ScreenSection>
  )
}

// MARK: - Sign-in

function SignIn({ state, name, onChange }: { state: BowlState; name: (r?: number) => string; onChange: () => Promise<void> }) {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState<{ ok: boolean; text: string; link?: string }>()

  if (state.you !== undefined) {
    return (
      <div className="bowl-signed-in t-meta muted">
        <CheckCircle2 size={14} color="var(--start)" aria-hidden /> Signed in as {name(state.you)}.
        <button type="button" className="bowl-link-button" onClick={() => { setTeamToken(undefined); void onChange() }}>
          <LogOut size={12} aria-hidden /> Sign out on this device
        </button>
      </div>
    )
  }

  const submit = async () => {
    setBusy(true)
    setReply(undefined)
    try {
      const r = await bowlAPI.claim(email)
      setReply({ ok: true, text: r.message, link: r.devLink })
    } catch (e) {
      setReply({ ok: false, text: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <ScreenSection title="Set your lineup" icon={Mail} hue={HUE} subtitle="In the bowl or the Sewer Line? Get a sign-in link by email.">
      <form className="card bowl-claim" onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <label className="t-meta muted" htmlFor="bowl-email">The email the commissioner has for you</label>
        <div className="bowl-claim-row">
          <input id="bowl-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          <button type="submit" className="button primary" disabled={busy || !email}>{busy ? 'Sending…' : 'Email me my link'}</button>
        </div>
        {reply && <p className="t-meta" role="status" style={{ margin: 0, color: reply.ok ? undefined : 'var(--sit)' }}>{reply.text}</p>}
        {reply?.link && <p className="t-meta" style={{ margin: 0 }}>Local dev, no email sent: <a href={reply.link}>open your link</a>.</p>}
      </form>
    </ScreenSection>
  )
}

// MARK: - Admin

function AdminPanel({ state, name, onChange }: { state: BowlState; name: (r?: number) => string; onChange: () => Promise<void> }) {
  const [token, setToken] = useState('')
  const [note, setNote] = useState<{ ok: boolean; text: string }>()
  const hasToken = Boolean(adminToken())
  const teamIDs = Object.keys(state.teams).map(Number).sort((a, b) => a - b)

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setNote(undefined)
    try {
      await fn()
      setNote({ ok: true, text: label })
      await onChange()
    } catch (e) {
      setNote({ ok: false, text: errorText(e) })
    }
  }

  return (
    <details className="bowl-admin" open={state.needsAdminSetup || undefined}>
      <summary className="t-meta muted"><ShieldCheck size={13} aria-hidden /> Commissioner tools</summary>
      <div className="bowl-admin-body">
        {state.needsAdminSetup ? (
          <AdminSetup onDone={onChange} />
        ) : !state.admin ? (
          <form className="bowl-claim-row" onSubmit={(e) => { e.preventDefault(); setAdminToken(token.trim() || undefined); void onChange() }}>
            <input type="password" aria-label="Commissioner password" autoComplete="current-password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Commissioner password" />
            <button type="submit" className="button">Unlock</button>
            {hasToken && <span className="t-meta" style={{ color: 'var(--sit)' }}>That password didn’t work.</span>}
          </form>
        ) : (
          <>
            {note && <p className="t-meta" role="status" style={{ margin: 0, color: note.ok ? 'var(--start)' : 'var(--sit)' }}>{note.text}</p>}
            <AdminEmails state={state} teamIDs={teamIDs} name={name} run={run} />
            <AdminWeeks state={state} name={name} run={run} />
            <AdminRules state={state} run={run} />
            <button type="button" className="bowl-link-button" onClick={() => { setAdminToken(undefined); void onChange() }}>Lock commissioner tools on this device</button>
          </>
        )}
      </div>
    </details>
  )
}

/** First visit: set the commissioner password, which also signs this device in. */
function AdminSetup({ onDone }: { onDone: () => Promise<void> }) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const mismatch = confirm.length > 0 && confirm !== password

  const submit = async () => {
    if (password.length < 8) { setError('Use at least 8 characters.'); return }
    if (password !== confirm) { setError('The two passwords don’t match.'); return }
    setBusy(true)
    setError(undefined)
    try {
      await bowlAPI.setup(password)
      setAdminToken(password)
      await onDone()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="bowl-fieldset" onSubmit={(e) => { e.preventDefault(); void submit() }}>
      <legend className="t-section">Set the commissioner password</legend>
      <p className="t-meta muted" style={{ margin: 0 }}>
        No one runs this hub yet. Whoever sets the password first becomes the commissioner. It can’t be reset from the page, so keep it somewhere safe.
      </p>
      <label className="t-meta muted" htmlFor="bowl-setup-pw">Password (at least 8 characters)</label>
      <input id="bowl-setup-pw" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      <label className="t-meta muted" htmlFor="bowl-setup-confirm">Type it again</label>
      <input id="bowl-setup-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
        aria-invalid={mismatch || undefined} />
      {(error || mismatch) && <p className="t-meta" role="alert" style={{ margin: 0, color: 'var(--sit)' }}>{error ?? 'The two passwords don’t match.'}</p>}
      <div><button type="submit" className="button primary" disabled={busy || !password || !confirm}>{busy ? 'Saving…' : 'Set password'}</button></div>
    </form>
  )
}

type Run = (label: string, fn: () => Promise<unknown>) => Promise<void>

function AdminEmails({ state, teamIDs, name, run }: { state: BowlState; teamIDs: number[]; name: (r?: number) => string; run: Run }) {
  const [emails, setEmails] = useState<Record<number, string>>(state.admin?.emails ?? {})
  const [link, setLink] = useState<{ rosterID: number; url: string }>()
  useEffect(() => setEmails(state.admin?.emails ?? {}), [state.admin?.emails])

  const copyLink = (rosterID: number) => run(`Sign-in link for ${name(rosterID)} copied.`, async () => {
    const r = await bowlAPI.admin({ action: 'link', rosterID })
    if (r.link) {
      setLink({ rosterID, url: r.link })
      await navigator.clipboard?.writeText(r.link).catch(() => {})
    }
  })

  return (
    <fieldset className="bowl-fieldset">
      <legend className="t-section">Managers’ emails</legend>
      <p className="t-meta muted" style={{ margin: 0 }}>A manager can only get a sign-in link for the email listed here. You can also copy a team’s link and text it to them.</p>
      {teamIDs.map((r) => (
        <div key={r} className="bowl-admin-row">
          <label className="t-body" htmlFor={`bowl-email-${r}`}>{name(r)}</label>
          <input id={`bowl-email-${r}`} type="email" value={emails[r] ?? ''} onChange={(e) => setEmails({ ...emails, [r]: e.target.value })} placeholder="email" />
          <button type="button" className="button" onClick={() => void copyLink(r)}>Copy link</button>
          <button type="button" className="button" onClick={() => void run(`Old links for ${name(r)} stopped working.`, () => bowlAPI.admin({ action: 'revoke', rosterID: r }))}>Revoke links</button>
        </div>
      ))}
      {link && <p className="t-meta bowl-wrap" style={{ margin: 0 }}>{name(link.rosterID)}: {link.url}</p>}
      <div><button type="button" className="button primary" onClick={() => void run('Emails saved.', () => bowlAPI.admin({ action: 'setEmails', emails }))}>Save emails</button></div>
    </fieldset>
  )
}

function AdminWeeks({ state, name, run }: { state: BowlState; name: (r?: number) => string; run: Run }) {
  const [values, setValues] = useState<Record<string, string>>({})
  return (
    <fieldset className="bowl-fieldset">
      <legend className="t-section">Tuesday stamp</legend>
      <p className="t-meta muted" style={{ margin: 0 }}>Stamp a week once stats are final. Enter a correction to match the shared sheet; leave it blank to use Sleeper’s number.</p>
      {state.weeks.map((w) => {
        const d = state.weekData[w]!
        const teams = [...state.bowl, ...d.sewer]
        return (
          <div key={w} className="bowl-admin-week">
            <div className="bowl-admin-row">
              <span className="t-body" style={{ fontWeight: 600 }}>Week {w}</span>
              <span className="t-meta muted">{d.stampedAt ? `Stamped ${new Date(d.stampedAt).toLocaleString()}` : 'Not stamped'}</span>
              {d.stampedAt
                ? <button type="button" className="button" onClick={() => void run(`Week ${w} reopened.`, () => bowlAPI.admin({ action: 'unfinalize', week: w }))}>Reopen</button>
                : <button type="button" className="button primary" onClick={() => void run(`Week ${w} stamped final.`, () => bowlAPI.admin({ action: 'finalize', week: w }))}>Stamp final</button>}
            </div>
            {teams.map((r) => {
              const key = `${w}-${r}`
              const current = d.overrides?.[r]
              return (
                <div key={key} className="bowl-admin-row">
                  <label className="t-meta" htmlFor={`bowl-ovr-${key}`}>{name(r)} <span className="muted">(Sleeper {pts(d.live[r])})</span></label>
                  <input id={`bowl-ovr-${key}`} inputMode="decimal" value={values[key] ?? (current !== undefined ? String(current) : '')}
                    onChange={(e) => setValues({ ...values, [key]: e.target.value })} placeholder="correction" />
                  <button type="button" className="button" onClick={() => {
                    const raw = (values[key] ?? '').trim()
                    const total = raw === '' ? null : Number(raw)
                    if (total !== null && !Number.isFinite(total)) return
                    void run(total === null ? 'Correction cleared.' : 'Correction saved.', () => bowlAPI.admin({ action: 'override', week: w, rosterID: r, total }))
                  }}>Set</button>
                </div>
              )
            })}
          </div>
        )
      })}
    </fieldset>
  )
}

function AdminRules({ state, run }: { state: BowlState; run: Run }) {
  const [punishment, setPunishment] = useState(state.punishment ?? '')
  return (
    <fieldset className="bowl-fieldset">
      <legend className="t-section">Rules</legend>
      <label className="bowl-toggle t-body">
        <input type="checkbox" checked={state.isVoid}
          onChange={(e) => void run(e.target.checked ? 'Multi-week offer marked void.' : 'Multi-week offer restored.', () => bowlAPI.admin({ action: 'setVoid', isVoid: e.target.checked }))} />
        Void the multi-week offer (week {state.weeks[0]} decides it)
      </label>
      <label className="t-meta muted" htmlFor="bowl-punishment">The punishment, shown on the hub</label>
      <textarea id="bowl-punishment" rows={2} maxLength={280} value={punishment} onChange={(e) => setPunishment(e.target.value)} />
      <div><button type="button" className="button" onClick={() => void run('Punishment saved.', () => bowlAPI.admin({ action: 'setPunishment', punishment }))}>Save punishment</button></div>
      <button type="button" className="bowl-link-button" onClick={() => {
        if (window.confirm('Re-take every roster from Sleeper now? Use this only to fix a bad freeze.')) void run('Rosters re-frozen from Sleeper.', () => bowlAPI.admin({ action: 'refreeze' }))
      }}>Re-freeze rosters from Sleeper</button>
    </fieldset>
  )
}
