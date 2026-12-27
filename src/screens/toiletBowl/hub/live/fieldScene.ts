/**
 * The live field in 3D: a stylised field for one NFL game, the ball at its
 * spot, the line to gain, the red zone, and the matchup's players on that
 * team as photo tokens. Plays are replayed as short scenes from ESPN's
 * start and end spots: a pass arc, a run, a kick through the posts, a
 * turnover. Loaded on its own (`import()`), so three.js never sits in the
 * main bundle. Renders only while something moves and the field is visible.
 */
import * as THREE from 'three'
import { END_LINE, GOAL_LINE, RED_ZONE, type SceneSpec } from '@core/toiletBowl/live/field'

export interface FieldTeam { code: string; color: string }

export interface FieldToken {
  id: string
  /** Initials, shown until (or instead of) the photo. */
  label: string
  photo?: string
  /** NFL team, Sleeper code. */
  team: string
  /** The fantasy side's colour, for the ring. */
  ring: string
}

export interface FieldView {
  home: FieldTeam
  away: FieldTeam
  possession?: string
  ballX?: number
  firstDownX?: number
  redZone: boolean
  tokens: FieldToken[]
}

export interface PlayOptions {
  /** Medium plays get the short version. */
  short: boolean
  /** The trail's colour: the side the play counts for. */
  color: string
}

export interface FieldScene {
  update(view: FieldView): void
  /** Resolves when the scene ends or is skipped. */
  play(spec: SceneSpec, opts: PlayOptions): Promise<void>
  skip(): void
  /** Visible and in a visible tab: only then does it draw. */
  setActive(active: boolean): void
  dispose(): void
}

const FIELD_W = 53.3
const PX = 12 // texture pixels per yard
const TOKEN = 3.2 // a token's size in yards
const TOKEN_Y = 2
const LOS_COLOR = '#3b82f6'
const LINE_TO_GAIN = '#facc15'

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)
const clamp01 = (t: number) => Math.min(1, Math.max(0, t))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Readable text on a team colour. */
function inkOn(hex: string): string {
  const c = new THREE.Color(hex)
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b
  return l > 0.45 ? '#111111' : '#ffffff'
}

/** The field as one texture: stripes, end zones, yard lines, numbers and hashes. */
function drawField(home: FieldTeam, away: FieldTeam): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = 120 * PX
  c.height = Math.round(FIELD_W * PX)
  const g = c.getContext('2d')!
  const H = c.height
  for (let y = 0; y < 120; y += 5) {
    g.fillStyle = Math.floor(y / 5) % 2 ? '#2f6b3a' : '#2a6234'
    g.fillRect(y * PX, 0, 5 * PX, H)
  }
  // End zones: away's on the left (home attacks right, into it).
  const zone = (x: number, t: FieldTeam, flip: boolean) => {
    g.fillStyle = t.color
    g.fillRect(x * PX, 0, 10 * PX, H)
    g.save()
    g.translate((x + 5) * PX, H / 2)
    g.rotate(flip ? Math.PI / 2 : -Math.PI / 2)
    g.fillStyle = inkOn(t.color)
    g.globalAlpha = 0.9
    g.font = `800 ${7 * PX}px system-ui, sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(t.code, 0, 0)
    g.restore()
  }
  zone(0, away, false)
  zone(110, home, true)
  g.strokeStyle = 'rgba(255,255,255,0.92)'
  g.fillStyle = 'rgba(255,255,255,0.92)'
  for (let y = 10; y <= 110; y += 5) {
    g.lineWidth = y === 10 || y === 110 ? PX * 0.5 : PX * 0.22
    g.beginPath(); g.moveTo(y * PX, 0); g.lineTo(y * PX, H); g.stroke()
  }
  // Hash marks every yard, numbers every ten.
  g.lineWidth = PX * 0.15
  for (let y = 11; y < 110; y++) {
    if (y % 5 === 0) continue
    for (const z of [0.6, 22.5, 30.8, FIELD_W - 0.6]) {
      g.beginPath(); g.moveTo(y * PX, (z - 0.5) * PX); g.lineTo(y * PX, (z + 0.5) * PX); g.stroke()
    }
  }
  g.font = `700 ${2.6 * PX}px system-ui, sans-serif`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (let y = 20; y <= 100; y += 10) {
    const n = String(y <= 60 ? y - 10 : 110 - y)
    g.fillText(n, y * PX, 9 * PX)
    g.save(); g.translate(y * PX, H - 9 * PX); g.rotate(Math.PI); g.fillText(n, 0, 0); g.restore()
  }
  g.lineWidth = PX * 0.6
  g.strokeRect(0, 0, c.width, H)
  return c
}

/** A round photo token with a ring, or initials until the photo loads. */
function tokenTexture(t: FieldToken, onLoad: () => void): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  const draw = (img?: HTMLImageElement) => {
    g.clearRect(0, 0, 128, 128)
    g.beginPath(); g.arc(64, 64, 60, 0, Math.PI * 2); g.fillStyle = t.ring; g.fill()
    g.save(); g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.clip()
    g.fillStyle = '#1b2430'; g.fillRect(0, 0, 128, 128)
    if (img) {
      const s = Math.max(104 / img.width, 104 / img.height)
      g.drawImage(img, 64 - (img.width * s) / 2, 64 - (img.height * s) / 2, img.width * s, img.height * s)
    } else {
      g.fillStyle = '#fff'; g.font = '800 44px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
      g.fillText(t.label, 64, 66)
    }
    g.restore()
    tex.needsUpdate = true
  }
  draw()
  if (t.photo) {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => { draw(img); onLoad() }
    // Its own cache entry: the page's <img> copies were fetched without CORS and would taint the canvas.
    img.src = `${t.photo}${t.photo.includes('?') ? '&' : '?'}field=1`
  }
  return tex
}

interface Tween { start: number; dur: number; run: (t: number) => void; done?: () => void }

export function createFieldScene(canvas: HTMLCanvasElement): FieldScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
  renderer.outputColorSpace = THREE.SRGBColorSpace

  const scene = new THREE.Scene()
  scene.fog = new THREE.Fog(0x0b1210, 110, 220)
  const camera = new THREE.PerspectiveCamera(34, 2, 1, 400)
  scene.add(new THREE.HemisphereLight(0xffffff, 0x203020, 1.6))
  const sun = new THREE.DirectionalLight(0xffffff, 1.4)
  sun.position.set(-30, 60, 40)
  scene.add(sun)

  const disposables: { dispose(): void }[] = []
  const keep = <T extends { dispose(): void }>(x: T) => { disposables.push(x); return x }

  // The surroundings, then the field on top.
  const ground = new THREE.Mesh(keep(new THREE.PlaneGeometry(260, 160)), keep(new THREE.MeshLambertMaterial({ color: 0x18301f })))
  ground.rotation.x = -Math.PI / 2
  ground.position.y = -0.05
  scene.add(ground)
  const fieldMat = keep(new THREE.MeshLambertMaterial())
  const field = new THREE.Mesh(keep(new THREE.PlaneGeometry(120, FIELD_W)), fieldMat)
  field.rotation.x = -Math.PI / 2
  scene.add(field)
  let fieldTex: THREE.CanvasTexture | undefined
  let fieldKey = ''

  // Goal posts at both end lines.
  const postMat = keep(new THREE.MeshLambertMaterial({ color: 0xf5c518 }))
  const thin = keep(new THREE.CylinderGeometry(0.18, 0.18, 1, 10))
  for (const x of [-END_LINE, END_LINE]) {
    const post = new THREE.Group()
    const base = new THREE.Mesh(thin, postMat); base.scale.y = 10; base.position.set(0, 5, 0)
    const bar = new THREE.Mesh(thin, postMat); bar.scale.y = 6.2; bar.rotation.x = Math.PI / 2; bar.position.set(0, 10, 0)
    const up1 = new THREE.Mesh(thin, postMat); up1.scale.y = 12; up1.position.set(0, 16, 3.1)
    const up2 = new THREE.Mesh(thin, postMat); up2.scale.y = 12; up2.position.set(0, 16, -3.1)
    post.add(base, bar, up1, up2)
    post.position.x = x + Math.sign(x) * 0.5
    scene.add(post)
  }

  // Line of scrimmage, line to gain, red zone.
  const stripe = keep(new THREE.PlaneGeometry(0.45, FIELD_W))
  const losMat = keep(new THREE.MeshBasicMaterial({ color: LOS_COLOR, transparent: true, opacity: 0.9 }))
  const gainMat = keep(new THREE.MeshBasicMaterial({ color: LINE_TO_GAIN, transparent: true, opacity: 0.95 }))
  const los = new THREE.Mesh(stripe, losMat); los.rotation.x = -Math.PI / 2; los.position.y = 0.03
  const gain = new THREE.Mesh(stripe, gainMat); gain.rotation.x = -Math.PI / 2; gain.position.y = 0.03
  const redMat = keep(new THREE.MeshBasicMaterial({ color: 0xff3b3b, transparent: true, opacity: 0, depthWrite: false }))
  const red = new THREE.Mesh(keep(new THREE.PlaneGeometry(RED_ZONE, FIELD_W)), redMat)
  red.rotation.x = -Math.PI / 2; red.position.y = 0.02
  const flashMat = keep(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }))
  const flash = new THREE.Mesh(keep(new THREE.PlaneGeometry(10, FIELD_W)), flashMat)
  flash.rotation.x = -Math.PI / 2; flash.position.y = 0.04
  scene.add(los, gain, red, flash)

  // The ball.
  const ball = new THREE.Mesh(keep(new THREE.SphereGeometry(0.55, 20, 14)), keep(new THREE.MeshStandardMaterial({ color: 0x7a3e1d, roughness: 0.6 })))
  ball.scale.set(1.5, 0.95, 0.95)
  ball.position.set(0, 0.6, 0)
  scene.add(ball)

  // The play's trail.
  const TRAIL_N = 64
  const trailGeo = keep(new THREE.BufferGeometry())
  trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_N * 3), 3))
  const trailMat = keep(new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 }))
  const trail = new THREE.Line(trailGeo, trailMat)
  scene.add(trail)

  // Touchdown sparks.
  const SPARKS = 120
  const sparkGeo = keep(new THREE.BufferGeometry())
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3))
  const sparkVel = new Float32Array(SPARKS * 3)
  const sparkMat = keep(new THREE.PointsMaterial({ size: 0.7, transparent: true, opacity: 0, depthWrite: false }))
  const sparks = new THREE.Points(sparkGeo, sparkMat)
  scene.add(sparks)

  // Player tokens, kept by id.
  const tokens = new Map<string, { sprite: THREE.Sprite; tex: THREE.CanvasTexture; mat: THREE.SpriteMaterial; key: string }>()

  let view: FieldView | undefined
  let rest = new THREE.Vector3(0, 40, 60)
  let restLook = new THREE.Vector3(0, 0, 0)
  const look = new THREE.Vector3()
  let tweens: Tween[] = []
  let active = false
  let raf = 0
  let dirty = true
  let playing: { resolve: () => void; finish: () => void } | undefined
  let disposed = false

  const ballRest = () => new THREE.Vector3(view?.ballX ?? 0, 0.6, 0)

  function placeRest(immediate: boolean) {
    const x = Math.max(-28, Math.min(28, view?.ballX ?? 0))
    const narrow = camera.aspect < 1.3
    rest = new THREE.Vector3(x, narrow ? 52 : 38, narrow ? 66 : 56)
    restLook = new THREE.Vector3(x, 0, 3)
    if (immediate) { camera.position.copy(rest); look.copy(restLook); camera.lookAt(look) }
  }

  function layoutTokens() {
    if (!view) return
    const dir = view.possession === view.away.code ? -1 : 1
    const x0 = view.ballX ?? 0
    const groups = new Map<string, FieldToken[]>()
    for (const t of view.tokens) groups.set(t.team, [...(groups.get(t.team) ?? []), t])
    for (const [team, list] of groups) {
      const offense = view.possession ? team === view.possession : team === view.home.code
      list.forEach((t, i) => {
        const tok = tokens.get(t.id)
        if (!tok) return
        const spread = (i - (list.length - 1) / 2) * 6
        const x = view!.possession ? x0 - dir * (offense ? 4 + (i % 2) * 2 : -5 - (i % 2) * 2) : (offense ? 1 : -1) * (8 + i * 2)
        tok.sprite.position.set(x, TOKEN_Y, spread)
      })
    }
  }

  function render() {
    dirty = false
    camera.lookAt(look)
    renderer.render(scene, camera)
  }

  function frame(now: number) {
    raf = 0
    if (!active || disposed) return
    const running = tweens.length > 0
    for (const tw of [...tweens]) {
      const t = clamp01((now - tw.start) / tw.dur)
      tw.run(t)
      if (t >= 1) { tweens = tweens.filter((x) => x !== tw); tw.done?.() }
    }
    if (view?.redZone && view.ballX !== undefined) redMat.opacity = 0.12 + 0.08 * (0.5 + 0.5 * Math.sin(now / 520))
    if (running || dirty || view?.redZone) render()
    if (tweens.length || view?.redZone) raf = requestAnimationFrame(frame)
  }

  const kick = () => { if (active && !raf && !disposed) raf = requestAnimationFrame(frame) }
  const tween = (dur: number, run: (t: number) => void, delay = 0) =>
    new Promise<void>((done) => { tweens.push({ start: performance.now() + delay, dur, run: (t) => run(t < 0 ? 0 : t), done }); kick() })

  function resize() {
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    if (!playing) placeRest(true)
    dirty = true
    kick()
  }
  const ro = new ResizeObserver(resize)
  ro.observe(canvas)

  function update(next: FieldView) {
    view = next
    const key = `${next.home.code}${next.home.color}${next.away.code}${next.away.color}`
    if (key !== fieldKey) {
      fieldKey = key
      fieldTex?.dispose()
      fieldTex = new THREE.CanvasTexture(drawField(next.home, next.away))
      fieldTex.colorSpace = THREE.SRGBColorSpace
      fieldTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
      fieldMat.map = fieldTex
      fieldMat.needsUpdate = true
    }
    // Tokens in and out.
    const want = new Set(next.tokens.map((t) => t.id))
    for (const [id, tok] of tokens) {
      if (want.has(id)) continue
      scene.remove(tok.sprite); tok.tex.dispose(); tok.mat.dispose(); tokens.delete(id)
    }
    for (const t of next.tokens) {
      const key = `${t.photo}${t.ring}${t.label}`
      const had = tokens.get(t.id)
      if (had && had.key === key) continue
      if (had) { scene.remove(had.sprite); had.tex.dispose(); had.mat.dispose() }
      const tex = tokenTexture(t, () => { dirty = true; kick() })
      const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false })
      const sprite = new THREE.Sprite(mat)
      sprite.scale.set(TOKEN, TOKEN, 1)
      sprite.renderOrder = 2
      scene.add(sprite)
      tokens.set(t.id, { sprite, tex, mat, key })
    }
    if (!playing) {
      ball.position.copy(ballRest())
      ball.visible = next.ballX !== undefined
      los.visible = next.ballX !== undefined
      if (next.ballX !== undefined) los.position.x = next.ballX
      gain.visible = next.firstDownX !== undefined
      if (next.firstDownX !== undefined) gain.position.x = next.firstDownX
      const dir = next.possession === next.away.code ? -1 : 1
      red.visible = next.redZone
      red.position.x = dir * (GOAL_LINE - RED_ZONE / 2)
      if (!next.redZone) redMat.opacity = 0
      layoutTokens()
      placeRest(true)
    }
    dirty = true
    kick()
  }

  function burst(x: number, color: string) {
    const pos = sparkGeo.getAttribute('position') as THREE.BufferAttribute
    for (let i = 0; i < SPARKS; i++) {
      pos.setXYZ(i, x, 1, (Math.random() - 0.5) * 20)
      const a = Math.random() * Math.PI * 2
      const s = 6 + Math.random() * 10
      sparkVel.set([Math.cos(a) * s * 0.5, 10 + Math.random() * 12, Math.sin(a) * s * 0.5], i * 3)
    }
    pos.needsUpdate = true
    sparkMat.color.set(color)
    let last = 0
    return tween(1600, (t) => {
      const dt = (t - last) * 1.6
      last = t
      for (let i = 0; i < SPARKS; i++) {
        sparkVel[i * 3 + 1]! -= 22 * dt
        pos.setXYZ(i, pos.getX(i) + sparkVel[i * 3]! * dt, Math.max(0.1, pos.getY(i) + sparkVel[i * 3 + 1]! * dt), pos.getZ(i) + sparkVel[i * 3 + 2]! * dt)
      }
      pos.needsUpdate = true
      sparkMat.opacity = 1 - t
    })
  }

  function setTrail(points: THREE.Vector3[], upto: number) {
    const pos = trailGeo.getAttribute('position') as THREE.BufferAttribute
    const n = Math.max(2, Math.min(TRAIL_N, Math.round(upto * (TRAIL_N - 1)) + 1))
    for (let i = 0; i < TRAIL_N; i++) {
      const p = points[Math.min(i, n - 1)]!
      pos.setXYZ(i, p.x, p.y, p.z)
    }
    pos.needsUpdate = true
    trailGeo.setDrawRange(0, n)
  }

  async function play(spec: SceneSpec, opts: PlayOptions): Promise<void> {
    if (!view || disposed) return
    playing?.finish()
    let skipped = false
    const done = new Promise<void>((resolve) => {
      playing = { resolve, finish: () => { skipped = true; tweens = []; resolve() } }
    })
    const scale = opts.short ? 0.65 : 1
    const dir = spec.toX >= spec.fromX ? 1 : -1
    const attack = spec.kind === 'turnover' ? -dir : dir
    const tok = tokens.get(spec.playerID)
    const from = spec.fromX
    const to = spec.toX
    const span = Math.abs(to - from)

    // The path the ball takes.
    const path: THREE.Vector3[] = []
    const z = (Math.random() - 0.5) * 18
    for (let i = 0; i < TRAIL_N; i++) {
      const t = i / (TRAIL_N - 1)
      switch (spec.kind) {
        case 'pass': {
          const start = from - attack * 6
          const h = Math.min(16, 3 + Math.abs(to - start) * 0.22)
          path.push(new THREE.Vector3(lerp(start, to, t), 1.8 + Math.sin(Math.PI * t) * h, lerp(0, z, t)))
          break
        }
        case 'kick': {
          const start = from - attack * 7
          path.push(new THREE.Vector3(lerp(start, to, t), 0.6 + Math.sin(Math.PI * t * 0.9) * 14, 0))
          break
        }
        case 'turnover': {
          // The throw, then the return the other way.
          const turn = from + attack * Math.max(8, span * 0.5 + 8)
          const p = t < 0.5
            ? new THREE.Vector3(lerp(from - attack * 6, turn, t * 2), 1.8 + Math.sin(Math.PI * t * 2) * 7, lerp(0, z, t * 2))
            : new THREE.Vector3(lerp(turn, to, (t - 0.5) * 2), 1.2, z + Math.sin((t - 0.5) * 9) * 2)
          path.push(p)
          break
        }
        case 'sack':
          path.push(new THREE.Vector3(lerp(from - attack * 5, to, t), 1, 0))
          break
        default:
          path.push(new THREE.Vector3(lerp(from, to, t), 1.1, Math.sin(t * Math.PI * 3) * 2.5 + z * t * 0.3))
      }
    }
    trailMat.color.set(opts.color)

    // The camera swoops in on the action...
    const mid = (path[0]!.x + path[TRAIL_N - 1]!.x) / 2
    const reach = Math.max(span, spec.kind === 'kick' ? 40 : 14)
    const start = path[0]!
    const shot = new THREE.Vector3(start.x - attack * 10, Math.min(30, 12 + reach * 0.3), 24 + reach * 0.35)
    const shotLook = new THREE.Vector3(start.x + attack * 4, 1, start.z * 0.5)
    const camFrom = camera.position.clone()
    const lookFrom = look.clone()
    void tween(800 * scale, (t) => {
      const e = ease(t)
      camera.position.lerpVectors(camFrom, shot, e)
      look.lerpVectors(lookFrom, shotLook, e)
    })

    // ...the ball (and the player) go...
    const tokFrom = tok?.sprite.position.clone()
    const runDur = (spec.kind === 'turnover' ? 2400 : 1700) * scale
    trailMat.opacity = 0.95
    ball.visible = true
    const camAt = shot.clone()
    await tween(runDur, (t) => {
      const e = spec.kind === 'pass' || spec.kind === 'kick' ? t : easeOut(t)
      const i = e * (TRAIL_N - 1)
      const a = path[Math.floor(i)]!
      const b = path[Math.min(TRAIL_N - 1, Math.ceil(i))]!
      ball.position.lerpVectors(a, b, i - Math.floor(i))
      ball.rotation.z += 0.25 * (spec.kind === 'turnover' ? 2 : 1)
      setTrail(path, e)
      // The camera follows the ball, a little behind it, and looks up for a high pass.
      if (t > 0) {
        camAt.x += (ball.position.x - (spec.kind === 'turnover' ? -attack : attack) * 10 - camAt.x) * 0.06
        camera.position.x = camAt.x
        look.x += (ball.position.x - look.x) * 0.1
        look.y += (ball.position.y * 0.55 - look.y) * 0.1
        look.z += (ball.position.z * 0.5 - look.z) * 0.1
      }
      if (tok && tokFrom) {
        // The player arrives with the ball.
        const target = spec.kind === 'kick' ? tokFrom : new THREE.Vector3(ball.position.x - attack * 1.4, TOKEN_Y, ball.position.z + 1.5)
        tok.sprite.position.lerpVectors(tokFrom, target, spec.kind === 'pass' ? easeOut(t) : e)
        const s = TOKEN + Math.sin(Math.PI * t) * 0.9
        tok.sprite.scale.set(s, s, 1)
      }
    }, 750 * scale)
    if (skipped) return

    // ...and a touchdown lights the end zone (twice, no faster than that).
    if (spec.touchdown) {
      flash.position.x = Math.sign(to) * (GOAL_LINE + 5)
      flashMat.color.set(opts.color)
      void burst(flash.position.x, opts.color)
      await tween(1100, (t) => { flashMat.opacity = 0.5 * Math.max(0, Math.sin(t * Math.PI * 2)) })
    } else {
      await tween(600 * scale, () => {})
    }
    if (skipped) return

    // Back to the wide shot.
    const back = camera.position.clone()
    const backLook = look.clone()
    await tween(900 * scale, (t) => {
      const e = ease(t)
      trailMat.opacity = 0.95 * (1 - e)
      camera.position.lerpVectors(back, rest, e)
      look.lerpVectors(backLook, restLook, e)
      if (tok) tok.sprite.scale.set(TOKEN, TOKEN, 1)
    })
    finishPlay()
    return done
  }

  function finishPlay() {
    if (!playing) return
    const p = playing
    playing = undefined
    flashMat.opacity = 0
    sparkMat.opacity = 0
    trailMat.opacity = 0
    for (const t of tokens.values()) t.sprite.scale.set(TOKEN, TOKEN, 1)
    if (view) update(view)
    p.resolve()
  }

  if (import.meta.env.DEV) {
    // Dev only: where things are, for checking a scene from the console.
    (window as unknown as { __field?: unknown }).__field = () => ({
      camera: camera.position.toArray().map((v) => +v.toFixed(1)), look: look.toArray().map((v) => +v.toFixed(1)),
      ball: ball.position.toArray().map((v) => +v.toFixed(1)), view,
      tokens: [...tokens].map(([id, t]) => [id, t.sprite.position.toArray().map((v) => +v.toFixed(1)), +t.sprite.scale.x.toFixed(1)]),
    })
  }
  return {
    update,
    play,
    skip() {
      if (!playing) return
      tweens = []
      finishPlay()
    },
    setActive(on: boolean) {
      active = on
      if (on) { dirty = true; kick() } else if (raf) { cancelAnimationFrame(raf); raf = 0 }
    },
    dispose() {
      disposed = true
      if (raf) cancelAnimationFrame(raf)
      ro.disconnect()
      playing?.resolve()
      for (const t of tokens.values()) { t.tex.dispose(); t.mat.dispose() }
      fieldTex?.dispose()
      for (const d of disposables) d.dispose()
      renderer.dispose()
      // Give the context back now: TV mode can mount and unmount fields for hours.
      renderer.forceContextLoss()
    },
  }
}
