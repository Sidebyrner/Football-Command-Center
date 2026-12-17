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
import { useEffect, useRef, useState } from 'react'
import { Award, CheckCircle2, ChevronRight, LogOut, Mail, ShieldCheck, Toilet, Tv } from 'lucide-react'
import type { BowlState, BowlWeek, LineupSource } from '@core/toiletBowl/api'
import type { BowlGame } from '@core/toiletBowl/games'
import { AboutThisData, Callout, ScreenSection, SegmentBar } from '@ui/components/Screen'
import { ErrorState, InlineErrorBanner, LoadingPlaceholder } from '@ui/components/State'
import { adminToken, bowlAPI, BowlError, setAdminToken, setTeamToken, useBowlState, useWeekProjections } from './bowlClient'
import { GamePage } from './hub/GamePage'
import { LiveLayer } from './hub/live/LiveLayer'
import { MyTeam } from './hub/MyTeam'
import { PlayerRow } from './hub/PlayerRow'
import { Scorebug, TeamBadges } from './hub/Scorebug'
import { formatKickoff, hrefFor, useHubFonts, useHubRoute, type HubRoute } from './hub/shared'
import { Standings } from './hub/Standings'
import { enterTv, TvMode } from './hub/TvMode'
import { SleeperLink, TeamCopyCard } from './hub/TeamCopy'
import './toiletBowl.css'
import './hub/hub.css'

const HUE = 'var(--hue-bowl)'
const pts = (v: number | undefined) => (v === undefined ? '–' : v.toFixed(2))
const errorText = (e: unknown) => (e instanceof BowlError || e instanceof Error ? e.message : String(e))

export function ToiletBowlScreen() {
  const { state, error, notice, reload } = useBowlState()
  const [weekKey, setWeekKey] = useState<string>()
  const [route, go] = useHubRoute()
  useHubFonts()
  const shownWeek = (() => {
    if (!state) return undefined
    const g = route.view === 'game' ? findGame(state, route.id) : undefined
    return g ? g.week : Number(weekKey ?? defaultWeek(state, route.view === 'team'))
  })()
  const shownData = state && shownWeek !== undefined ? state.weekData[shownWeek] : undefined
  // Projections stay while the week is open: players still to kick off keep their pregame number.
  const projected = useWeekProjections(shownWeek, Boolean(shownData && !shownData.stampedAt))
  // Back from a game: keyboard and screen-reader users land on the game they left.
  const left = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (route.view === 'game') { left.current = route.id; return }
    const id = left.current
    left.current = undefined
    if (id) document.querySelector<HTMLElement>(`[data-game="${CSS.escape(id)}"]`)?.focus({ preventScroll: false })
  }, [route])

  if (!state) {
    return error ? <ErrorState message={error} onRetry={() => void reload()} /> : <LoadingPlaceholder label="Loading the playoff hub…" />
  }
  const name = (r: number | undefined) => (r === undefined ? '' : state.teams[r]?.name ?? `Team ${r}`)
  const lastWeek = state.weeks[state.weeks.length - 1]!
  // A game link opens that game, in its own week.
  const opened = route.view === 'game' ? findGame(state, route.id) : undefined
  const week = opened ? opened.week : Number(weekKey ?? defaultWeek(state, route.view === 'team'))
  const data = state.weekData[week]!
  const you = state.you !== undefined ? data.lineups[state.you] : undefined
  const editor = state.you !== undefined && you?.editable && !data.stampedAt && !you.sleeperGame
    ? <TeamLink week={week} go={go} />
    : null
  const sleeperNote = you?.sleeperGame && !data.stampedAt ? (
    <Callout tone="caution">
      <div className="hub-sleeper-note">
        <p className="t-body" style={{ margin: 0 }}>
          You play {you.sleeperGame} in Sleeper in week {week}. Set that lineup in Sleeper; the hub follows it.
        </p>
        <SleeperLink leagueID={state.leagueID} />
      </div>
    </Callout>
  ) : null
  const banners = (
    <>
      {error && <InlineErrorBanner message={error} />}
      {state.sleeperDown && (
        <Callout tone="caution">
          <p className="t-body" style={{ margin: 0 }}>
            <strong>Sleeper isn’t answering.</strong> The hub is working from the league as Sleeper last sent it, at {formatKickoff(state.sleeperDown.since)}. Lineups still save here; scores catch up when Sleeper is back.
          </p>
        </Callout>
      )}
      {notice && state.you === undefined && (
        <Callout tone="caution"><p className="t-body" style={{ margin: 0 }}>{notice}</p></Callout>
      )}
    </>
  )

  // ESPN's plays are read for the game open, or else your own game this week.
  const liveWeek = state.weeks.find((w) => state.weekData[w]?.inProgress)
  const yourGame = state.you !== undefined && liveWeek !== undefined
    ? state.weekData[liveWeek]!.games.find((g) => g.teams.includes(state.you!))
    : undefined
  const focus = opened ? opened.teams : yourGame?.teams ?? []

  if (route.view === 'tv') {
    // TV mode reads every game's plays: the live week's, or the week the hub opens on.
    const tvWeek = liveWeek ?? defaultWeek(state, false)
    return (
      <LiveLayer state={state} focus={state.weekData[tvWeek]?.games.flatMap((g) => g.teams) ?? []}>
        <TvMode state={state} week={tvWeek} pin={route.pin} exit={() => go({ view: 'games' })} />
      </LiveLayer>
    )
  }

  if (opened) {
    const mine = state.you !== undefined && opened.teams.includes(state.you)
    return (
      <LiveLayer state={state} focus={focus}>
        <div className="bowl">
          {banners}
          <GamePage state={state} data={data} game={opened} go={go} projected={projected}>
            {mine && editor}
            {mine && sleeperNote}
          </GamePage>
        </div>
      </LiveLayer>
    )
  }

  const view: 'games' | 'standings' | 'team' = route.view === 'standings' ? 'standings' : route.view === 'team' ? 'team' : 'games'
  const views = state.you !== undefined ? (['team', 'games', 'standings'] as const) : (['games', 'standings'] as const)
  const viewLabel = (v: typeof view) => (v === 'team' ? 'My team' : v === 'games' ? 'Games' : 'Cup standings')
  const title = view === 'standings' ? 'Cup standings' : view === 'team' ? 'My team' : week === lastWeek ? 'Bowl Week' : `Week ${week}`
  const sub = view === 'standings' ? `${state.leagueName} playoffs, weeks ${state.weeks[0]}–${lastWeek}.`
    : view === 'team' ? `${week === lastWeek ? 'Bowl Week' : `Week ${week}`}. ${weekLine(state, data)}`
    : weekLine(state, data)
  return (
    <LiveLayer state={state} focus={focus}>
    <div className="bowl">
      <header className="hub-header">
        <h2 className="hub-title">{title}</h2>
        <p className="hub-sub">{sub}</p>
        <div className="hub-controls">
          <SegmentBar
            options={views as readonly (typeof view)[]}
            value={view}
            label={viewLabel}
            onChange={(v) => go({ view: v })}
            ariaLabel="View"
          />
          {view !== 'standings' && (
            <SegmentBar
              options={state.weeks.map(String)}
              value={String(week)}
              label={(w) => (Number(w) === lastWeek ? 'Bowl Week' : `Week ${w}`)}
              onChange={setWeekKey}
              ariaLabel="Week"
            />
          )}
          {view === 'games' && data.games.some((g) => g.teams.length === 2) && (
            <button type="button" className="hub-tool" onClick={() => enterTv(go)}><Tv size={16} aria-hidden /> TV mode</button>
          )}
        </div>
      </header>
      {banners}
      {state.isVoid && (
        <Callout tone="caution">
          <p className="t-body" style={{ margin: 0 }}>
            <strong>Multi-week offer void.</strong> Week {state.weeks[0]}’s result decides the Toilet Bowl.
          </p>
        </Callout>
      )}

      {view === 'team' ? (
        state.you !== undefined
          ? (
            <>
              <TeamCopyCard state={state} onChange={reload} />
              <MyTeam state={state} data={data} rosterID={state.you} projections={projected} onSaved={reload} go={go} />
            </>
          )
          : <p className="t-body hub-empty">Sign in below to manage your team. Your sign-in link comes from the commissioner’s list.</p>
      ) : view === 'standings' ? <Standings state={state} go={go} /> : (
        <>
          <section className="hub-bugs" aria-label={`Week ${week} games`}>
            {data.games.length === 0 && <p className="t-body hub-empty">No games are set for week {week} yet. They appear once Sleeper’s bracket settles.</p>}
            {data.games.map((g) => <Scorebug key={g.id} state={state} data={data} game={g} go={go} projected={projected} yours={state.you !== undefined && g.teams.includes(state.you)} />)}
          </section>
          {data.byes.length > 0 && <p className="hub-byes">Bye: {data.byes.map((r) => name(r)).join(', ')}</p>}
          {editor}
          {sleeperNote}
          {data.awards && <Awards state={state} data={data} name={name} />}
          {/* In Bowl Week every team has a named game, so the games take the Sewer Line's place. */}
          {week > state.weeks[0]! && week !== lastWeek && <SewerLine state={state} data={data} name={name} projected={projected} />}
        </>
      )}
      {state.hall.length > 0 && <HallOfFlush state={state} />}

      <SignIn state={state} name={name} onChange={reload} />
      <AdminPanel state={state} name={name} onChange={reload} />

      <AboutThisData>
        <p>Every playoff game, in one place. Sleeper’s bracket games (the wild cards, semifinals, the final and the 3rd- and 5th-place games) are mirrored from Sleeper, lineups and all. The hub runs two games itself: the Toilet Bowl and, in Bowl Week, the Plunger Bowl.</p>
        <p>The Toilet Bowl is the commissioner’s rule: the starters of the two teams in Sleeper’s first-round losers’ game are added up over weeks {state.weeks.join(', ')}, and the lowest total is flushed. Each week is a leg with its own result; the total decides it. If lineups can’t be set after week {state.weeks[0]}, the multi-week offer is void and week {state.weeks[0]} decides it.</p>
        <p>Week {state.weeks[0]} lineups are set in Sleeper. After that, hub games are set here, from the roster each team had at the first kickoff it played on the hub. There are no pickups. A player locks when his game kicks off.</p>
        <p>Points are scored with the league’s exact settings, the same numbers Sleeper shows, refreshed every 30 seconds during games. The bar under each score is each side’s share of the points so far, not a prediction. On Tuesday, once stats are final, the commissioner stamps the week; that stamp, or his correction, is what counts.</p>
        <p>Week {lastWeek} is Bowl Week: every team plays a named game. The {state.leagueName} Bowl crowns the champion (🏆), the Bronze Bowl settles 3rd place (🥉), the Plunger Bowl is the round-one losers’ rematch for the Plunger Cup (🪠), and the Toilet Bowl decides who gets flushed. Badges stay next to the winners’ names until they’re won again. The Hall of Flush keeps every season’s titles.</p>
        <p>Weekly awards cover every team on the hub; in Bowl Week that’s the whole league, with a Bowl Week MVP and a Sewer Rat for the lowest team score, champions included. Bench Blunder compares the lineup started with the best one the roster allowed. Achievements (Upset, Photo Finish, Blowout, Kicker Hero) show on each game while it’s played and stick once it’s final.</p>
        <p>While games are on, the hub refreshes every 30 seconds. Plays for the game you have open (or your own game) come from ESPN’s public play-by-play, read by your browser; the points shown next to a play are the hub’s estimate under the league’s scoring, marked ≈. Sleeper’s numbers stay the official ones. When ESPN isn’t available, the hub reacts to Sleeper’s point changes instead.</p>
      </AboutThisData>
    </div>
    </LiveLayer>
  )
}

/** The week a view opens on: the current one, or for My team the first you can still set here. */
function defaultWeek(state: BowlState, team: boolean): number {
  if (!team || state.you === undefined) return state.currentWeek
  const settable = state.weeks.find((w) => {
    const d = state.weekData[w]
    const l = d?.lineups[state.you!]
    return w >= state.currentWeek && d && !d.stampedAt && l?.editable && !l.sleeperGame
  })
  return settable ?? state.currentWeek
}

function findGame(state: BowlState, id: string): BowlGame | undefined {
  for (const w of state.weeks) {
    const g = state.weekData[w]?.games.find((x) => x.id === id)
    if (g) return g
  }
  return undefined
}

function weekLine(state: BowlState, d: BowlWeek): string {
  const lead = d.week === state.weeks[state.weeks.length - 1] ? 'Every team plays a named game.' : `${d.games.length} games.`
  if (d.stampedAt) return `${lead} Final${d.overrides ? ', with corrections' : ''}.`
  if (hasStarted(state, d)) return `${lead} Live.`
  return d.firstKickoff ? `${lead} First kickoff ${formatKickoff(d.firstKickoff)}.` : lead
}

/** In the games view and on your game's page: the way to My team. */
function TeamLink({ week, go }: { week: number; go: (r: HubRoute) => void }) {
  const open = (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    go({ view: 'team' })
  }
  return (
    <a className="card hub-team-link" href={hrefFor({ view: 'team' })} onClick={open}>
      <span>
        <b>Set your week {week} lineup</b>
        <span className="t-meta muted">Projections, matchups and the best lineup, slot by slot.</span>
      </span>
      <ChevronRight size={20} aria-hidden />
    </a>
  )
}

const hasStarted = (state: BowlState, d: BowlWeek) => Boolean(d.stampedAt) || (d.firstKickoff !== undefined && state.now >= d.firstKickoff)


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

function LineupCard({ state, data, rosterID, name, projected }: { state: BowlState; data: BowlWeek; rosterID: number; name: string; projected?: Record<string, number> }) {
  const entry = data.lineups[rosterID]
  const roster = data.rosters[rosterID] ?? state.rosters[rosterID] ?? []
  const byID = new Map(roster.map((p) => [p.id, p]))
  const total = data.overrides?.[rosterID] ?? data.final?.[rosterID] ?? (hasStarted(state, data) ? data.live[rosterID] : undefined)
  return (
    <div className="card bowl-lineup">
      <header className="bowl-lineup-head">
        <div>
          <div className="t-section">{name}<TeamBadges state={state} rosterID={rosterID} />{state.you === rosterID && <span className="t-meta muted"> · you</span>}</div>
          <div className="t-meta muted">{sourceText(entry)}</div>
        </div>
        <div className="t-title num">{pts(total)}</div>
      </header>
      <ol className="hub-slots">
        {state.slots.map((slot, i) => {
          const id = entry?.lineup[i] ?? null
          return (
            <li key={i} className="hub-slot">
              <PlayerRow compact slot={slot} id={id} player={id ? byID.get(id) : undefined} data={data} now={state.now} projections={projected} />
            </li>
          )
        })}
      </ol>
    </div>
  )
}

// MARK: - Sewer Line

function SewerLine({ state, data, name, projected }: { state: BowlState; data: BowlWeek; name: (r?: number) => string; projected?: Record<string, number> }) {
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
                  {name(r)}<TeamBadges state={state} rosterID={r} />{state.you === r && <span className="t-meta muted"> · you</span>}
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
              {rows.map(({ r }) => <LineupCard key={r} state={state} data={data} rosterID={r} name={name(r)} projected={projected} />)}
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
      setReply({ ok: r.ok, text: r.message, link: r.devLink })
    } catch (e) {
      setReply({ ok: false, text: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <ScreenSection title="Is this your team?" icon={Mail} hue={HUE} subtitle="Managers in the Toilet Bowl, the Plunger Bowl or the Sewer Line set their lineups here.">
      <form className="card bowl-claim" onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <p className="t-body" style={{ margin: 0 }}>
          Sign in to get My team: every slot with its projection and matchup, the best lineup in one tap, and where you stand against your opponent.
        </p>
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
          <label className="t-body" htmlFor={`bowl-email-${r}`}>
            {name(r)}
            <span className="t-meta muted bowl-copy-status">{copyStatus(state.admin?.copies?.[r])}</span>
          </label>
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

/** Where a team's saved copy stands, for the commissioner. */
function copyStatus(c: NonNullable<NonNullable<BowlState['admin']>['copies']>[number] | undefined): string {
  if (!c) return 'No saved team yet'
  const parts = [c.confirmedAt ? `Confirmed ${formatKickoff(c.confirmedAt)}` : 'Not confirmed', `${c.count} players`]
  if (c.lockedAt) parts.push('locked')
  return parts.join(' · ')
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
      <label className="bowl-toggle t-body">
        <input type="checkbox" checked={!state.reactionsOff}
          onChange={(e) => void run(e.target.checked ? 'Reactions turned on.' : 'Reactions turned off.', () => bowlAPI.admin({ action: 'setReactions', on: e.target.checked }))} />
        Let managers send reactions during games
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
