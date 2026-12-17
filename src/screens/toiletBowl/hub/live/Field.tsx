/**
 * The live field: every NFL game with a starter from this matchup, one at a
 * time on a single 3D canvas, with the ball at its spot and the players as
 * photo tokens. Medium and big plays from ESPN replay as short scenes.
 *
 * An SVG field is drawn first and stays as the fallback: while three.js loads,
 * without WebGL, and with reduced motion (where the latest play is an arrow).
 * The scenes are decorative; the same plays are in the Moments list and the
 * live layer's announcement.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { sleeperHeadshot } from '@ui/components/Player'
import type { BowlState, BowlWeek } from '@core/toiletBowl/api'
import type { BowlGame } from '@core/toiletBowl/games'
import type { NflGame } from '@core/toiletBowl/live/espn'
import type { PlayHit } from '@core/toiletBowl/live/plays'
import { ballSpot, describeGame, direction, GOAL_LINE, orderGames, RED_ZONE, sceneFor, type BallSpot } from '@core/toiletBowl/live/field'
import { useReducedMotion } from '../shared'
import { useLive } from './LiveLayer'
import type { FieldScene, FieldToken, FieldView } from './fieldScene'
import './field.css'

interface Starter { id: string; rosterID: number; side: 0 | 1; name: string; team?: string; defense: boolean }

const NEUTRAL = ['#4b5563', '#9ca3af']
/** The second side's ring: clear of every bowl's colour and of the green field. */
const SIDE_B = '#7dd3fc'
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}`
const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase()
const bigFirst = (a: PlayHit, b: PlayHit) => (a.size === b.size ? (a.at ?? 0) - (b.at ?? 0) : a.size === 'big' ? -1 : 1)

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas')
    return Boolean(c.getContext('webgl2') ?? c.getContext('webgl'))
  } catch {
    return false
  }
}

/** The fantasy sides' colours, read from the page so they follow the bowl and the theme. */
function sideColors(el: HTMLElement | null): [string, string] {
  if (!el) return ['#e8c868', SIDE_B]
  const hi = getComputedStyle(el).getPropertyValue('--c-hi').trim()
  return [hi || '#e8c868', SIDE_B]
}

export function LiveField({ state, data, game }: { state: BowlState; data: BowlWeek; game: BowlGame }) {
  const { espn } = useLive()
  const reduced = useReducedMotion()
  const root = useRef<HTMLElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const sceneRef = useRef<FieldScene>()
  const [ready, setReady] = useState(false)
  const [sel, setSel] = useState<string>()
  const [caption, setCaption] = useState<{ hit: PlayHit; name: string } | undefined>()
  const [colors, setColors] = useState<[string, string]>(['#e8c868', SIDE_B])
  useEffect(() => {
    const next = sideColors(root.current)
    if (root.current && next[0] !== colors[0]) setColors(next)
  })

  const name = (r: number) => state.teams[r]?.name ?? `Team ${r}`

  // This matchup's starters, by side.
  const starters = useMemo<Starter[]>(() => game.teams.flatMap((r, side) => {
    const byID = new Map((data.rosters[r] ?? state.rosters[r] ?? []).map((p) => [p.id, p]))
    return (data.lineups[r]?.lineup ?? []).flatMap((id) => {
      if (!id) return []
      const p = byID.get(id)
      return [{ id, rosterID: r, side: side as 0 | 1, name: p?.name ?? id, team: p?.team, defense: Boolean(p?.positions.includes('DEF')) }]
    })
  }), [game.teams, data.rosters, data.lineups, state.rosters])
  const byID = useMemo(() => new Map(starters.map((s) => [s.id, s])), [starters])
  const ours = useMemo(() => espn.hits.filter((h) => byID.has(h.playerID)), [espn.hits, byID])

  // The NFL games these starters are in (or have plays in).
  const games = useMemo(() => {
    const teams = new Set(starters.map((s) => s.team).filter(Boolean))
    const events = new Set(ours.map((h) => h.eventID))
    return orderGames(espn.games.filter((g) => events.has(g.eventID) || teams.has(g.home) || teams.has(g.away)))
  }, [espn.games, starters, ours])
  const current = games.find((g) => g.eventID === sel) ?? games[0]

  const latestIn = useCallback((g: NflGame) => {
    for (let i = ours.length - 1; i >= 0; i--) if (ours[i]!.eventID === g.eventID) return ours[i]
    return undefined
  }, [ours])

  const viewFor = useCallback((g: NflGame, spot: BallSpot): FieldView => {
    const tokens: FieldToken[] = []
    for (const s of starters) {
      const inGame = s.team === g.home || s.team === g.away
      const hit = inGame ? undefined : ours.find((h) => h.playerID === s.id && h.eventID === g.eventID)
      if (!inGame && !hit) continue
      tokens.push({
        id: s.id,
        label: s.defense ? s.id : initials(s.name),
        photo: s.defense ? undefined : sleeperHeadshot(s.id),
        team: inGame ? s.team! : hit!.offense ?? g.home,
        ring: colors[s.side],
      })
    }
    return {
      home: { code: g.home, color: g.colors?.[g.home] ?? NEUTRAL[0]! },
      away: { code: g.away, color: g.colors?.[g.away] ?? NEUTRAL[1]! },
      possession: spot.possession, ballX: spot.ballX, firstDownX: spot.firstDownX, redZone: spot.redZone, tokens,
    }
  }, [starters, ours, colors])

  const spot = current ? ballSpot(current, latestIn(current)) : undefined

  // Three.js, loaded only when there's a field to show and motion is welcome.
  const want3D = Boolean(current) && !reduced
  useEffect(() => {
    if (!want3D || !canvas.current || !webglAvailable()) return
    let cancelled = false
    let scene: FieldScene | undefined
    import('./fieldScene').then(({ createFieldScene }) => {
      if (cancelled || !canvas.current) return
      try {
        scene = createFieldScene(canvas.current)
      } catch {
        return // No WebGL after all: the SVG field stays.
      }
      sceneRef.current = scene
      setReady(true)
    }).catch(() => {})
    return () => {
      cancelled = true
      scene?.dispose()
      sceneRef.current = undefined
      setReady(false)
    }
  }, [want3D])

  // Draw only while on screen in a visible tab.
  useEffect(() => {
    const el = root.current
    if (!ready || !el) return
    let onScreen = false
    const apply = () => sceneRef.current?.setActive(onScreen && document.visibilityState === 'visible')
    const io = new IntersectionObserver(([e]) => { onScreen = Boolean(e?.isIntersecting); apply() })
    io.observe(el)
    document.addEventListener('visibilitychange', apply)
    return () => { io.disconnect(); document.removeEventListener('visibilitychange', apply) }
  }, [ready])

  // Keep the field in step with the game shown, except mid-scene.
  const busy = useRef(false)
  useEffect(() => {
    if (!ready || !current || busy.current || !spot) return
    sceneRef.current?.update(viewFor(current, spot))
  })

  // Medium and big plays replay as scenes, biggest first, three at most waiting.
  const queue = useRef<PlayHit[]>([])
  const pump = useCallback(async () => {
    const scene = sceneRef.current
    if (busy.current || !scene) return
    const hit = queue.current.shift()
    if (!hit) return
    const g = games.find((x) => x.eventID === hit.eventID)
    const s = byID.get(hit.playerID)
    if (!g || !s) { void pump(); return }
    busy.current = true
    setSel(g.eventID)
    // The field before the play: the scoreboard's spot, or where the play started.
    const before: BallSpot = { ...ballSpot(g), possession: hit.turnover ? undefined : hit.offense }
    const spec = sceneFor(hit, g)
    scene.update(viewFor(g, { ...before, ballX: spec.fromX, firstDownX: undefined, redZone: before.redZone }))
    setCaption({ hit, name: s.name })
    await scene.play(spec, { short: hit.size === 'medium', color: colors[s.side] })
    flyToRow(hit)
    setCaption(undefined)
    busy.current = false
    scene.update(viewFor(g, ballSpot(g, hit)))
    if (queue.current.length) window.setTimeout(() => void pump(), 400)
  }, [games, byID, viewFor, colors])

  useEffect(() => {
    const mine = espn.fresh.filter((h) => byID.has(h.playerID) && h.size !== 'small')
    if (!mine.length || reduced) return
    queue.current = [...queue.current, ...mine].sort(bigFirst).slice(0, 3)
    void pump()
  }, [espn.fresh]) // eslint-disable-line react-hooks/exhaustive-deps

  const skip = () => sceneRef.current?.skip()

  if (espn.status !== 'ok' || !current || !spot) return null
  const latest = latestIn(current)
  const arrow = latest ? sceneFor(latest, current) : undefined
  const arrowColor = latest ? colors[byID.get(latest.playerID)?.side ?? 0] : undefined
  const sides = game.teams.map((r, i) => ({ r, color: colors[i as 0 | 1] }))

  return (
    <section ref={root} className="card hub-panel hub-field-panel" aria-labelledby="hub-field-title"
      onKeyDown={(e) => { if (e.key === 'Escape' && caption) { e.stopPropagation(); skip() } }}>
      <div className="hub-field-head">
        <h3 id="hub-field-title" className="hub-h2">On the field</h3>
        <ul className="hub-field-legend" aria-label="Token rings">
          {sides.map((s) => <li key={s.r}><i style={{ background: s.color }} aria-hidden />{name(s.r)}</li>)}
        </ul>
      </div>
      {games.length > 1 && (
        <div className="hub-field-games" role="group" aria-label="NFL games with starters in this matchup">
          {games.map((g) => (
            <button key={g.eventID} type="button" className="hub-field-game" aria-pressed={g.eventID === current.eventID}
              onClick={() => { if (!busy.current) setSel(g.eventID) }}>
              <b>{g.away} {g.score[g.away] ?? 0} @ {g.home} {g.score[g.home] ?? 0}</b>
              <span>{g.state === 'in' && g.situation?.isRedZone ? 'Red zone · ' : ''}{g.detail ?? ''}</span>
            </button>
          ))}
        </div>
      )}
      <div className="hub-field-stage" data-ready={ready ? '1' : undefined} onClick={caption ? skip : undefined}>
        <FieldSvg game={current} spot={spot} arrow={reduced || !ready ? arrow : undefined} arrowColor={arrowColor} />
        {want3D && <canvas ref={canvas} className="hub-field-canvas" aria-hidden />}
        {caption && <span className="hub-field-tag">Replay of ESPN play data</span>}
        {caption && (
          <div className="hub-field-caption">
            <span className="hub-field-caption-name">{caption.name}</span>
            <span className="hub-field-caption-line">{caption.hit.line}</span>
            <span className={`hub-field-caption-pts${caption.hit.estimate < 0 ? ' hub-down' : ''}`} data-fly-from={caption.hit.playerID}>≈ {signed(caption.hit.estimate)}</span>
            <button type="button" className="hub-field-skip" onClick={(e) => { e.stopPropagation(); skip() }}>Skip</button>
          </div>
        )}
      </div>
      <p className="hub-field-status">
        <span>{current.away} {current.score[current.away] ?? 0} @ {current.home} {current.score[current.home] ?? 0}</span>
        {current.detail && <span>{current.detail}</span>}
        {spot.text && <span className={spot.redZone ? 'hub-field-red' : undefined}>{spot.possession} ball · {spot.text}</span>}
      </p>
      <p className="sr-only">{describeGame(current, spot)}</p>
    </section>
  )
}

/** The field flat, in SVG: the fallback, and what shows while three.js loads. */
function FieldSvg({ game, spot, arrow, arrowColor }: { game: NflGame; spot: BallSpot; arrow?: ReturnType<typeof sceneFor>; arrowColor?: string }) {
  const W = 53.3
  const home = game.colors?.[game.home] ?? NEUTRAL[0]
  const away = game.colors?.[game.away] ?? NEUTRAL[1]
  const dir = direction(game, spot.possession)
  const lines = []
  for (let x = -GOAL_LINE; x <= GOAL_LINE; x += 5) lines.push(<line key={x} x1={x} x2={x} y1={-W / 2} y2={W / 2} className="hub-fsvg-line" />)
  return (
    <svg className="hub-field-svg" viewBox={`-61 ${-W / 2 - 1} 122 ${W + 2}`} preserveAspectRatio="xMidYMid meet" aria-hidden>
      <defs>
        <marker id="hub-fsvg-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" fill={arrowColor ?? '#fff'} />
        </marker>
      </defs>
      <rect x={-60} y={-W / 2} width={120} height={W} className="hub-fsvg-grass" />
      <rect x={-60} y={-W / 2} width={10} height={W} fill={away} />
      <rect x={50} y={-W / 2} width={10} height={W} fill={home} />
      <text x={-55} y={0} className="hub-fsvg-zone" transform="rotate(-90 -55 0)">{game.away}</text>
      <text x={55} y={0} className="hub-fsvg-zone" transform="rotate(90 55 0)">{game.home}</text>
      {lines}
      {spot.redZone && <rect x={dir > 0 ? GOAL_LINE - RED_ZONE : -GOAL_LINE} y={-W / 2} width={RED_ZONE} height={W} className="hub-fsvg-red" />}
      {spot.ballX !== undefined && <line x1={spot.ballX} x2={spot.ballX} y1={-W / 2} y2={W / 2} className="hub-fsvg-los" />}
      {spot.firstDownX !== undefined && <line x1={spot.firstDownX} x2={spot.firstDownX} y1={-W / 2} y2={W / 2} className="hub-fsvg-gain" />}
      {arrow && arrow.fromX !== arrow.toX && (
        <path d={`M${arrow.fromX} 4 Q${(arrow.fromX + arrow.toX) / 2} ${arrow.kind === 'pass' || arrow.kind === 'kick' ? -14 : 2} ${arrow.toX} 4`}
          className="hub-fsvg-arrow" stroke={arrowColor} markerEnd="url(#hub-fsvg-head)" />
      )}
      {spot.ballX !== undefined && <ellipse cx={spot.ballX} cy={0} rx={1.6} ry={1} className="hub-fsvg-ball" />}
    </svg>
  )
}

/** The play's points fly from the caption to the player's row, when it's on screen. */
function flyToRow(hit: PlayHit) {
  const from = document.querySelector<HTMLElement>(`[data-fly-from="${CSS.escape(hit.playerID)}"]`)
  const to = document.querySelector<HTMLElement>(`[data-player="${CSS.escape(hit.playerID)}"]`)
  if (!from || !to) return
  const a = from.getBoundingClientRect()
  const b = to.getBoundingClientRect()
  if (b.bottom < 0 || b.top > window.innerHeight) return
  const chip = from.cloneNode(true) as HTMLElement
  chip.removeAttribute('data-fly-from')
  chip.classList.add('hub-fly-chip')
  chip.setAttribute('aria-hidden', 'true')
  Object.assign(chip.style, { left: `${a.left}px`, top: `${a.top}px` })
  from.closest('.bowl')?.appendChild(chip)
  const dx = b.left + b.width / 2 - (a.left + a.width / 2)
  const dy = b.top + b.height / 2 - (a.top + a.height / 2)
  chip.animate(
    [{ transform: 'translate(0, 0) scale(1)', opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(0.7)`, opacity: 0.2 }],
    { duration: 700, easing: 'cubic-bezier(0.5, 0, 0.75, 0)' },
  ).finished.finally(() => chip.remove())
}
