import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, MessageSquareHeart, Search, Settings as SettingsIcon, Wrench } from 'lucide-react'
import { Link } from 'react-router-dom'
import { hubs, hubScreens, hubTitle, hubFor, screenTitle, segmentLabel, toolScreens, type Screen } from '@models/navigation/screens'
import { shortLabel, trailLabel, type Place } from '@models/navigation/NavigationHistory'
import { useApp, useModel } from '@ui/app/AppContext'
import { SegmentBar } from '@ui/components/Screen'
import { hubIcon, screenIcon } from '@ui/icons'
import { hueForHub, hueForScreen } from '@ui/hues'
import { useTheme } from '@ui/theme'
import { useNavigation, useNavigationPlaceSync } from './navigationStore'
import { lineupBadgeCount } from '../../screens/lineup/LineupHubHeader'
import { useIsWide, WorkspaceRoute, WorkspaceToolbar } from '../../screens/workspaces/WorkspaceScreen'
import { WorkspaceSidebarSection } from '../../screens/workspaces/WorkspaceSidebar'
import { PlayerFinder, finderShortcut, usePlayerFinderShortcut } from './PlayerFinder'
import './shell.css'

/** A workspace's name for the trail and titles, looked up live so a rename shows at once. */
function useWorkspaceName(): (id: string) => string | undefined {
  const { services } = useApp()
  const store = useModel(services.workspaces)
  return (id) => store.workspace(id)?.name
}

/** Go ▸ Back ⌘[ and Forward ⌘] (Ctrl+[ and Ctrl+] off the Mac). */
function useGoCommands() {
  const { goBack, goForward } = useNavigation()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.defaultPrevented) return
      if (e.key === '[') { e.preventDefault(); goBack() }
      else if (e.key === ']') { e.preventDefault(); goForward() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [goBack, goForward])
}

/**
 * The app's frame. Phones get the five tabs along the bottom and a back pill
 * at the top-left; wider screens a sidebar and back/forward buttons. Each
 * hub's segments sit under the title.
 */
export function Shell({ children, accent, overlay }: { children: (screen: Screen) => ReactNode; accent?: { light: string; dark: string }; overlay?: ReactNode }) {
  const place = useNavigationPlaceSync()
  const workspaceID = place?.kind === 'workspace' ? place.id : undefined
  // A workspace has no screen of its own; the phone's tabs show My Team under it.
  const screen = place?.kind === 'screen' ? place.screen : workspaceID ? 'dashboard' : 'board'
  const { resolved } = useTheme()
  const hub = hubFor(screen)
  const hue = workspaceID ? 'var(--accent)' : hueForScreen(screen)
  useGoCommands()
  const [finding, setFinding] = useState(false)
  const openFinder = useCallback(() => setFinding(true), [])
  usePlayerFinderShortcut(openFinder)

  return (
    <div className="fcc shell" data-theme={resolved} style={{ '--screen-hue': hue, ...(accent ? { '--accent': accent[resolved] } : {}) } as CSSProperties}>
      <Sidebar current={place ?? { kind: 'screen', screen }} />
      <div className="shell-main">
        <TopBar screen={screen} workspaceID={workspaceID} onFind={openFinder} />
        {/* Lineup draws its own status header, which switches sections, as on the phone. */}
        {!workspaceID && hubScreens[hub].length > 1 && hub !== 'lineup' && <Segments screen={screen} wide={wideScreens.has(screen)} />}
        <main className={`shell-content${workspaceID ? ' shell-content-workspace' : wideScreens.has(screen) ? ' shell-content-wide' : ''}`}>
          {workspaceID ? <WorkspaceRoute id={workspaceID} /> : children(screen)}
        </main>
      </div>
      <TabBar current={screen} />
      {finding && <PlayerFinder onClose={() => setFinding(false)} />}
      {overlay}
    </div>
  )
}

/**
 * Screens that use a wide desktop (1200px and up): the Board and My Team go to
 * two columns, and the table screens get room so they stop scrolling sideways.
 */
const wideScreens: ReadonlySet<Screen> = new Set<Screen>([
  'board', 'dashboard', 'planning', 'draft', 'draftPlan', 'research', 'powerRankings', 'odds',
])

function TopBar({ screen, workspaceID, onFind }: { screen: Screen; workspaceID?: string; onFind: () => void }) {
  const { router, goForward } = useNavigation()
  const name = useWorkspaceName()
  const wide = useIsWide()
  const title = workspaceID
    ? (name(workspaceID) ?? 'Workspace')
    : screen === 'dashboard' ? 'My Team' : segmentOrTitle(screen)
  return (
    <header className="topbar">
      <div className="topbar-leading">
        <BackPill />
        {router.canGoForward && (
          <button type="button" className="icon-button wide-only" onClick={goForward} aria-label="Forward"
            title={router.history.next ? `Forward to ${trailLabel(router.history.next, name)}` : 'Forward'}>
            <ChevronRight size={18} />
          </button>
        )}
      </div>
      <h1 className="t-title topbar-title">{title}</h1>
      <div className="topbar-trailing">
        {workspaceID && wide && <WorkspaceToolbar id={workspaceID} />}
        {!wide && <ToolsMenu />}
        {wide && (
          <button type="button" className="icon-button" onClick={onFind}
            aria-label="Find a player" aria-keyshortcuts={finderShortcut === '⌘K' ? 'Meta+K' : 'Control+K'}
            title={`Find a player (${finderShortcut})`}>
            <Search size={18} />
          </button>
        )}
        <Link to="/settings#beta" className="icon-button topbar-beta" aria-label="Join the beta or send feedback" title="Beta & feedback">
          <MessageSquareHeart size={18} />
        </Link>
        <Link to="/settings" className="icon-button" aria-label="Settings" title="Settings">
          <SettingsIcon size={18} />
        </Link>
      </div>
    </header>
  )
}

function segmentOrTitle(screen: Screen): string {
  return hubScreens[hubFor(screen)].length > 1 && segmentLabel(screen).length <= 4
    ? `${hubTitle[hubFor(screen)]} · ${segmentLabel(screen)}`
    : segmentLabel(screen)
}

/**
 * "‹ Board" in the previous screen's hue: a tap goes back, holding it (or a
 * right-click) shows everywhere you've been.
 */
function BackPill() {
  const { router, goBack, goBackTo } = useNavigation()
  const name = useWorkspaceName()
  const [open, setOpen] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const held = useRef(false)
  const previous = router.history.previous
  useEffect(() => () => window.clearTimeout(timer.current), [])
  if (!previous) return null
  const hue = previous.kind === 'screen' ? hueForScreen(previous.screen) : 'var(--accent)'
  const trail = router.history.back.map((place, index) => ({ place, index })).reverse()

  return (
    <div className="backpill-wrap">
      <button
        type="button"
        className="backpill"
        style={{ color: hue, background: `color-mix(in srgb, ${hue} 14%, transparent)` }}
        aria-label={`Back to ${trailLabel(previous, name)}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onPointerDown={() => {
          held.current = false
          timer.current = window.setTimeout(() => { held.current = true; setOpen(true) }, 450)
        }}
        onPointerUp={() => window.clearTimeout(timer.current)}
        onPointerLeave={() => window.clearTimeout(timer.current)}
        onContextMenu={(e) => { e.preventDefault(); setOpen(true) }}
        onClick={() => { if (!held.current) goBack() }}
      >
        <ChevronLeft size={16} strokeWidth={2.6} aria-hidden />
        <span>{shortLabel(previous, name)}</span>
      </button>
      {open && (
        <>
          <div className="menu-scrim" onClick={() => setOpen(false)} />
          <div className="menu card" role="menu" aria-label="Go back to">
            <div className="t-micro muted menu-heading">Go back to</div>
            {trail.map(({ place, index }) => {
              const Icon = place.kind === 'screen' ? screenIcon[place.screen] : hubIcon.board
              return (
                <button key={index} type="button" role="menuitem" className="menu-item t-body"
                  onClick={() => { setOpen(false); goBackTo(index) }}>
                  <Icon size={16} aria-hidden /> {trailLabel(place, name)}
                </button>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}

/**
 * The web-only tools on a phone, where there's no sidebar: a menu in the top
 * bar, so Draft or Odds is one tap from anywhere instead of the bottom of My Team.
 */
function ToolsMenu() {
  const { open } = useNavigation()
  const [shown, setShown] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const close = (refocus: boolean) => { setShown(false); if (refocus) button.current?.focus() }
  return (
    <div className="tools-menu-wrap">
      <button ref={button} type="button" className="icon-button" aria-label="Tools" title="Tools"
        aria-haspopup="menu" aria-expanded={shown} onClick={() => setShown((v) => !v)}>
        <Wrench size={18} />
      </button>
      {shown && (
        <>
          <div className="menu-scrim" onClick={() => close(false)} />
          <div className="menu card tools-menu" role="menu" aria-label="Tools"
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(true) } }}>
            <div className="t-micro muted menu-heading">Tools</div>
            {toolScreens.map((s, i) => {
              const Icon = screenIcon[s]
              return (
                <button key={s} type="button" role="menuitem" className="menu-item t-body" autoFocus={i === 0}
                  onClick={() => { setShown(false); open(s) }}>
                  <Icon size={16} color="var(--hue-team)" aria-hidden /> {screenTitle[s]}
                </button>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}

/** Lineup's badge: lineup changes to make plus starters ruled out, as on the phone's tab. */
function useLineupBadge(): number {
  const { services } = useApp()
  const sitStart = useModel(services.sitStart)
  const injuries = useModel(services.injuries)
  return lineupBadgeCount(sitStart, injuries)
}

function Badge({ count }: { count: number }) {
  if (count <= 0) return null
  return <span className="tab-badge" aria-hidden>{count > 9 ? '9+' : count}</span>
}

function Segments({ screen, wide }: { screen: Screen; wide: boolean }) {
  const { open } = useNavigation()
  const hub = hubFor(screen)
  return (
    <div className={`segments-bar${wide ? ' segments-wide' : ''}`}>
      <SegmentBar options={hubScreens[hub]} value={screen} label={segmentLabel} onChange={open} ariaLabel={`${hubTitle[hub]} sections`} />
    </div>
  )
}

function TabBar({ current }: { current: Screen }) {
  const { selectHub } = useNavigation()
  const active = hubFor(current)
  const badge = useLineupBadge()
  return (
    <nav className="tabbar" aria-label="Tabs">
      {hubs.map((hub) => {
        const Icon = hubIcon[hub]
        const on = hub === active
        const count = hub === 'lineup' ? badge : 0
        return (
          <button key={hub} type="button" className={`tab${on ? ' tab-on' : ''}`} aria-current={on ? 'page' : undefined}
            aria-label={count > 0 ? `${hubTitle[hub]}, ${count} to fix` : undefined}
            style={on ? { color: hueForScreen(current) } : undefined} onClick={() => selectHub(hub)}>
            <span className="tab-icon">
              <Icon size={22} strokeWidth={on ? 2.4 : 2} aria-hidden />
              <Badge count={count} />
            </span>
            <span>{hubTitle[hub]}</span>
          </button>
        )
      })}
    </nav>
  )
}

function Sidebar({ current: place }: { current: Place }) {
  const { open } = useNavigation()
  const current = place.kind === 'screen' ? place.screen : undefined
  const badge = useLineupBadge()
  return (
    <nav className="sidebar" aria-label="Sections">
      <div className="sidebar-title t-section">Command Center</div>
      {hubs.map((hub) => (
        <Fragment key={hub}>
        <div className="sidebar-group">
          <div className="t-micro muted sidebar-heading">{hubTitle[hub]}</div>
          {hubScreens[hub].map((s) => {
            const Icon = screenIcon[s]
            const on = s === current
            const count = s === 'sitStart' ? badge : 0
            const label = s === 'dashboard' ? 'My Team' : segmentLabel(s).length <= 4 ? `${segmentLabel(s)} Stream` : segmentLabel(s)
            return (
              <button key={s} type="button" className={`sidebar-row t-body${on ? ' sidebar-row-on' : ''}`}
                aria-current={on ? 'page' : undefined} aria-label={count > 0 ? `${label}, ${count} to fix` : undefined}
                onClick={() => open(s)}>
                <Icon size={17} color={on ? 'var(--on-fill)' : (hub === 'streams' ? hueForScreen(s) : hueForHub(hub))} aria-hidden />
                <span style={{ flex: 1 }}>{label}</span>
                <Badge count={count} />
              </button>
            )
          })}
        </div>
        {/* The user's workspaces sit after this week's screens, as in the Mac sidebar. */}
        {hub === 'lineup' && <WorkspaceSidebarSection currentID={place.kind === 'workspace' ? place.id : undefined} />}
        </Fragment>
      ))}
      <div className="sidebar-group">
        <div className="t-micro muted sidebar-heading">Tools</div>
        {toolScreens.map((s) => {
          const Icon = screenIcon[s]
          const on = s === current
          return (
            <button key={s} type="button" className={`sidebar-row t-body${on ? ' sidebar-row-on' : ''}`}
              aria-current={on ? 'page' : undefined} onClick={() => open(s)}>
              <Icon size={17} color={on ? 'var(--on-fill)' : 'var(--hue-team)'} aria-hidden />
              {screenTitle[s]}
            </button>
          )
        })}
      </div>
    </nav>
  )
}
