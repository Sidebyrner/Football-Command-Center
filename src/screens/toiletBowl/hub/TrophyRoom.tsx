/**
 * The trophy room: every trophy the hub plays for, on a 3D stage you can turn,
 * with what it's played for, who holds it, who's still playing for it, when
 * it's decided and who won it before. A shelf of stills switches trophies.
 * The stage goes full screen; Escape brings you back to where you were.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Maximize2, X } from 'lucide-react'
import type { BowlState } from '@core/toiletBowl/api'
import { engravingFor, stillURL, TROPHIES, trophyFacts, type TrophyFacts, type TrophyID } from '../trophies/catalog'
import { useTrophyStage } from '../trophies/useTrophyStage'
import { formatKickoff, hrefFor, playedFor, useReducedMotion, type HubRoute } from './shared'
import './trophies.css'

// The still capture is a dev tool: it never ships.
const Capture = import.meta.env.DEV ? lazy(() => import('../trophies/Capture')) : null

const STEP = Math.PI / 6

export function TrophyRoom({ state, go }: { state: BowlState; go: (r: HubRoute) => void }) {
  if (Capture && new URLSearchParams(window.location.search).has('trophy-capture')) {
    return <Suspense fallback={null}><Capture /></Suspense>
  }
  return <Room state={state} go={go} />
}

function Room({ state, go }: { state: BowlState; go: (r: HubRoute) => void }) {
  const reduced = useReducedMotion()
  const facts = useMemo(() => TROPHIES.map((t) => trophyFacts(state, t.id, formatKickoff)), [state])
  const [selected, setSelected] = useState<TrophyID>(() => defaultTrophy(state, facts))
  const f = facts.find((x) => x.trophy.id === selected)!
  const engraving = engravingFor(f, state.season)

  const caseRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const fullButton = useRef<HTMLButtonElement>(null)
  const tabs = useRef<Record<string, HTMLButtonElement | null>>({})
  const { status, stage } = useTrophyStage(hostRef, { id: selected, decided: f.decided, engraving, reducedMotion: reduced })
  const [facing, setFacing] = useState(0)
  const [full, setFull] = useState(false)
  useEffect(() => setFacing(0), [selected])

  // MARK: Full screen

  const closeFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    setFull(false)
  }
  const openFull = () => {
    setFull(true)
    const el = caseRef.current
    // The browser's own full screen where it has one for any element; the overlay alone elsewhere (iPhone).
    if (el?.requestFullscreen) void el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {})
  }
  const wasFull = useRef(false)
  useEffect(() => {
    if (full) {
      wasFull.current = true
      hostRef.current?.focus({ preventScroll: true })
      const root = document.documentElement
      const overflow = root.style.overflow
      root.style.overflow = 'hidden'
      const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); closeFull() } }
      // Leaving the browser's full screen (its own Escape) closes the overlay too.
      const onChange = () => { if (!document.fullscreenElement) setFull(false) }
      document.addEventListener('keydown', onKey)
      document.addEventListener('fullscreenchange', onChange)
      return () => {
        root.style.overflow = overflow
        document.removeEventListener('keydown', onKey)
        document.removeEventListener('fullscreenchange', onChange)
      }
    }
    if (wasFull.current) {
      wasFull.current = false
      fullButton.current?.focus({ preventScroll: true })
    }
    return undefined
  }, [full])

  /** Keeps Tab inside the full-screen view. */
  const trap = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!full || e.key !== 'Tab') return
    const items = [...(caseRef.current?.querySelectorAll<HTMLElement>('[tabindex="0"], button') ?? [])]
    if (items.length === 0) return
    const i = items.indexOf(document.activeElement as HTMLElement)
    const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i === items.length - 1 ? 0 : i + 1)
    e.preventDefault()
    items[next]!.focus()
  }

  // MARK: Turning with the keyboard (the stage is a slider)

  const onStageKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const s = stage.current
    if (!s) return
    const turn = (d: number) => { e.preventDefault(); s.turnBy(d); setFacing(s.facing) }
    switch (e.key) {
      case 'ArrowRight': case 'ArrowUp': return turn(STEP)
      case 'ArrowLeft': case 'ArrowDown': return turn(-STEP)
      case 'PageUp': return turn(Math.PI / 2)
      case 'PageDown': return turn(-Math.PI / 2)
      case 'Home': e.preventDefault(); s.faceFront(); setFacing(0); return
      case 'End': e.preventDefault(); s.faceFront(); s.turnBy(Math.PI); setFacing(180); return
      case 'Enter': case ' ':
        if (selected === 'plunger') { e.preventDefault(); s.tap() }
        return
    }
  }

  // MARK: The shelf (tabs, arrow keys move between them)

  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = TROPHIES.length
    const to = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1
    if (to < 0) return
    e.preventDefault()
    const id = TROPHIES[to]!.id
    setSelected(id)
    tabs.current[id]?.focus()
  }

  const t = f.trophy
  const live = status === 'ready'
  const plunger = selected === 'plunger' && !reduced
  const stateLine = f.decided ? `${f.trophy.kind === 'toilet' ? 'Flushed' : 'Won by'} ${f.winner?.name ?? ''}`.trim() : 'Undecided, behind glass'

  return (
    <section className="tr-room" aria-label="Trophy room">
      <div className="tr-shelf" role="tablist" aria-label="Trophies">
        {facts.map((x, i) => {
          const on = x.trophy.id === selected
          return (
            <button
              key={x.trophy.id}
              ref={(el) => { tabs.current[x.trophy.id] = el }}
              type="button"
              role="tab"
              id={`tr-tab-${x.trophy.id}`}
              aria-selected={on}
              aria-controls="tr-panel"
              aria-label={`${x.trophy.name}, ${x.decided ? `${x.trophy.kind === 'toilet' ? 'flushed' : 'won by'} ${x.winner?.name ?? ''}` : 'undecided'}`}
              tabIndex={on ? 0 : -1}
              className={`tr-tile hub-${x.trophy.material}${on ? ' is-on' : ''}${x.decided ? '' : ' is-open'}`}
              onClick={() => setSelected(x.trophy.id)}
              onKeyDown={(e) => onTabKey(e, i)}
            >
              <img src={stillURL(x.trophy.id)} alt="" width={160} height={160} loading="lazy" decoding="async" />
              <span className="tr-tile-name">{x.trophy.name}</span>
              <span className="tr-tile-state">{x.decided ? x.winner?.name : 'Undecided'}</span>
            </button>
          )
        })}
      </div>

      <div id="tr-panel" role="tabpanel" aria-labelledby={`tr-tab-${selected}`} className="tr-panel">
        <div
          ref={caseRef}
          className={`tr-case${full ? ' is-full' : ''}`}
          role={full ? 'dialog' : undefined}
          aria-modal={full || undefined}
          aria-label={full ? `${t.name}, full screen` : undefined}
          onKeyDown={trap}
        >
          <div
            ref={hostRef}
            className={`tr-stage${live ? ' is-live' : ''}`}
            {...(status === 'still'
              ? { role: 'img', 'aria-label': `${t.name}, still image` }
              : {
                  tabIndex: 0,
                  role: 'slider',
                  'aria-label': `Turn ${t.name}`,
                  'aria-valuemin': 0,
                  'aria-valuemax': 359,
                  'aria-valuenow': facing,
                  'aria-valuetext': facingText(facing),
                  'aria-describedby': 'tr-desc',
                  onKeyDown: onStageKey,
                  // A drag (and its flick) moves it too: say where it ended up once it settles.
                  onPointerUp: () => window.setTimeout(() => { if (stage.current) setFacing(stage.current.facing) }, 900),
                })}
          />
          <img className={`tr-still${live ? ' is-hidden' : ''}`} src={stillURL(selected)} alt="" aria-hidden />
          {!f.decided && !live && <span className="tr-frost" aria-hidden />}
          <div className="tr-case-label" aria-hidden={!full}>
            <span className="tr-case-name">{t.name}</span>
            <span className="tr-case-state">{stateLine}</span>
          </div>
          {status !== 'still' && (
            <p className="tr-hint" aria-hidden>
              <span className="tr-hint-pointer">{plunger ? 'Drag to turn · tap to squash' : 'Drag to turn'}</span>
              <span className="tr-hint-keys">← → to turn · Home to face front{plunger ? ' · Space to squash' : ''}</span>
            </p>
          )}
          <button
            ref={fullButton}
            type="button"
            className="tr-full-button"
            onClick={full ? closeFull : openFull}
            aria-label={full ? 'Close full screen' : `Show ${t.name} full screen`}
          >
            {full ? <X size={20} aria-hidden /> : <Maximize2 size={18} aria-hidden />}
          </button>
        </div>

        <TrophyInfo f={f} state={state} go={go} />
      </div>
    </section>
  )
}

function TrophyInfo({ f, state, go }: { f: TrophyFacts; state: BowlState; go: (r: HubRoute) => void }) {
  const t = f.trophy
  const forLine = f.game ? playedFor(f.game) : t.id === 'sewerRat' ? 'Bowl Week’s lowest team score, champions included. Bragging rights, the wrong way round.' : undefined
  const team = (x: { name: string; owner?: string }) => <>{x.name}{x.owner && <span className="t-meta muted"> · {x.owner}</span>}</>
  const open = (e: React.MouseEvent, id: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    go({ view: 'game', id })
  }
  return (
    <div className={`card tr-info hub-${t.material}`}>
      <div className="tr-info-head">
        <h3 className="tr-info-name">{t.name}</h3>
        {forLine && <p className="tr-info-for">{forLine}</p>}
      </div>
      <dl className="tr-facts">
        <div>
          <dt>Held by</dt>
          <dd>{f.holder ? <>{team(f.holder.team)} <span className="muted">({f.holder.season})</span></> : <span className="muted">Nobody yet. {state.season} is its first season.</span>}</dd>
        </div>
        {!f.decided && (
          <div>
            <dt>Still playing for it</dt>
            <dd><Contenders names={f.contenders} /></dd>
          </div>
        )}
        <div>
          <dt>{f.decided ? 'Decided' : 'When it’s decided'}</dt>
          <dd>{f.when}</dd>
        </div>
      </dl>
      {f.game && (
        <a className="tr-game-link" href={hrefFor({ view: 'game', id: f.game.id })} onClick={(e) => open(e, f.game!.id)}>
          {f.decided ? 'See the game' : 'Follow the game'} <span aria-hidden>→</span>
        </a>
      )}
      <h4 className="tr-sub">What it looks like</h4>
      <p id="tr-desc" className="tr-desc">{t.description}</p>
      <h4 className="tr-sub">Past winners</h4>
      {!t.hall ? (
        <p className="tr-desc muted">The Hall of Flush doesn’t keep fifth place.</p>
      ) : f.past.length === 0 ? (
        <p className="tr-desc muted">None yet. The Hall starts with {state.season}.</p>
      ) : (
        <ol className="tr-past">
          {f.past.map((p) => (
            <li key={p.season}><span className="tr-past-season">{p.season}</span><span>{team(p.team)}</span></li>
          ))}
        </ol>
      )}
    </div>
  )
}

/** Two named teams read "A vs B"; anything the bracket is still waiting on gets a line each. */
function Contenders({ names }: { names: string[] }) {
  if (names.length === 0) return <span className="muted">Set once the bracket settles</span>
  if (names.length === 2 && !names.some((n) => n.includes(' vs '))) return <>{names[0]} <span className="muted">vs</span> {names[1]}</>
  if (names.length === 1) return <>{names[0]}</>
  return <ul className="tr-contenders">{names.map((n) => <li key={n}>{n}</li>)}</ul>
}

/** Your own Bowl Week trophy if you're playing for one; otherwise the title. */
function defaultTrophy(state: BowlState, facts: TrophyFacts[]): TrophyID {
  if (state.you !== undefined) {
    const mine = facts.find((f) => f.game && !f.decided && f.game.teams.includes(state.you!))
    if (mine) return mine.trophy.id
  }
  return 'title'
}

function facingText(deg: number): string {
  if (deg === 0) return 'Front'
  if (deg === 180) return 'Back'
  return deg < 180 ? `Turned ${deg}° right` : `Turned ${360 - deg}° left`
}
