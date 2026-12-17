/**
 * The trophy stage: one renderer and one canvas, a dark display case lit by
 * three's RoomEnvironment plus a key and a rim light. The trophy turns slowly
 * at rest; drag turns it, with inertia; the arrow keys step it (handled by the
 * caller, through `turnBy`). It renders only while on screen and while the tab
 * is visible, and with reduced motion it never turns on its own.
 *
 * This module is the only one that imports three, so three lands in its own
 * chunk, loaded with `import()` when the trophy room opens.
 */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { TrophyID } from './catalog'
import { engravingTexture, shadowTexture } from './engrave'
import { buildTrophy, LID_OPEN, type TrophyModel } from './models'

export interface StageOptions {
  reducedMotion: boolean
  /** Keep the drawing buffer, for the dev-only still capture. */
  capture?: boolean
  /** The browser took the WebGL context away: show the still instead. */
  onLost?: () => void
}

export interface ShowOptions {
  /** Undecided trophies sit behind frosted glass, in dim light. */
  decided: boolean
  engraving: string[]
}

/** Radians a second, about 20 seconds a turn. */
const AUTO_SPEED = 0.32
const IDLE_MS = 1800
/** A three-quarter view: the trophy's resting angle. */
export const FRONT = -0.42
const FOV = 26
/** CSS pixels the case's name label (top) and hint (bottom) take; the trophy is framed between them. */
const CLEAR_TOP = 76
const CLEAR_BOTTOM = 36

export class TrophyStage {
  readonly canvas: HTMLCanvasElement
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 50)
  private readonly turntable = new THREE.Group()
  private readonly key: THREE.DirectionalLight
  private readonly rim: THREE.DirectionalLight
  private readonly shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>
  private readonly background: THREE.CanvasTexture
  private readonly env: THREE.Texture
  private model?: { id: TrophyID; m: TrophyModel; bounds: { r: number; h: number } }
  private glass?: THREE.Group
  private engraving?: THREE.Texture
  private decided = true

  private angle = FRONT
  private vel = 0
  private keyTarget: number | null = null
  private dragging = false
  private drag = { x: 0, t: 0, moved: 0, lastT: 0 }
  private lastInteract = -Infinity
  private lidStart = -1
  private squashStart = -1
  private reduced: boolean

  private visible = true
  private running = false
  private raf = 0
  private last = 0
  private dirty = true
  private disposed = false
  private showToken = 0
  private rendered: (() => void)[] = []
  private readonly ro: ResizeObserver
  private readonly io: IntersectionObserver

  constructor(private readonly host: HTMLElement, private readonly opts: StageOptions) {
    this.reduced = opts.reducedMotion
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: Boolean(opts.capture), preserveDrawingBuffer: Boolean(opts.capture), powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(opts.capture ? 1 : Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.toneMapping = THREE.NeutralToneMapping
    this.renderer.toneMappingExposure = 1.05
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.canvas = this.renderer.domElement
    this.canvas.className = 'tr-canvas'
    this.canvas.setAttribute('aria-hidden', 'true')
    this.canvas.addEventListener('webglcontextlost', this.onContextLost)
    host.appendChild(this.canvas)

    // A dark case with a soft pool of light behind the trophy, the same in both themes.
    // Stills are captured on a clear background, so the case's own CSS gradient shows behind them at any shape.
    this.background = spotlight()
    if (opts.capture) this.renderer.setClearColor(0x000000, 0)
    else this.scene.background = this.background
    const pmrem = new THREE.PMREMGenerator(this.renderer)
    this.env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose()
    this.scene.environment = this.env

    this.key = new THREE.DirectionalLight('#fff1dc', 1.6)
    this.key.position.set(-2, 3.2, 2.6)
    this.rim = new THREE.DirectionalLight('#bcd4ff', 2.2)
    this.rim.position.set(2.4, 2.2, -2.8)
    this.scene.add(this.key, this.rim, this.turntable)

    const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, toneMapped: false })
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), shadowMat)
    this.shadow.rotation.x = -Math.PI / 2
    this.shadow.position.y = 0.002
    this.scene.add(this.shadow)

    host.addEventListener('pointerdown', this.onDown)
    host.addEventListener('pointermove', this.onMove)
    host.addEventListener('pointerup', this.onUp)
    host.addEventListener('pointercancel', this.onCancel)
    document.addEventListener('visibilitychange', this.wake)
    this.ro = new ResizeObserver(this.resize)
    this.ro.observe(host)
    this.io = new IntersectionObserver((entries) => {
      this.visible = entries.some((e) => e.isIntersecting)
      this.wake()
    })
    this.io.observe(host)
    this.resize()
  }

  // MARK: - What's on stage

  /** Puts a trophy on stage (or updates the one there); resolves once it's drawn. */
  async show(id: TrophyID, { decided, engraving }: ShowOptions): Promise<void> {
    const token = ++this.showToken
    const tex = await engravingTexture(engraving)
    if (token !== this.showToken || this.disposed) {
      tex.dispose()
      return
    }
    if (this.model?.id !== id) {
      if (this.model) {
        this.turntable.remove(this.model.m.root)
        this.model.m.dispose()
      }
      const m = buildTrophy(id)
      this.turntable.rotation.y = 0
      this.turntable.add(m.root)
      this.model = { id, m, bounds: measure(m.root) }
      this.angle = FRONT
      this.vel = 0
      this.keyTarget = null
      this.lastInteract = performance.now()
      if (m.lid) {
        m.lid.rotation.x = this.reduced ? LID_OPEN : 0
        this.lidStart = this.reduced ? -1 : performance.now() + 450
      }
      const r = this.model.bounds.r
      this.shadow.scale.set(r * 2.5, r * 2.5, 1)
    }
    const plate = this.model.m.plaque.material as THREE.MeshPhysicalMaterial[]
    plate[4]!.map = tex
    plate[4]!.needsUpdate = true
    this.engraving?.dispose()
    this.engraving = tex
    this.setDecided(decided)
    this.fit()
    this.dirty = true
    const drawn = new Promise<void>((resolve) => this.rendered.push(resolve))
    this.wake()
    // Off screen nothing draws; don't hold the caller waiting for it.
    if (!this.visible || document.hidden) this.renderNow()
    return drawn
  }

  private setDecided(decided: boolean) {
    this.decided = decided
    if (this.glass) {
      this.scene.remove(this.glass)
      this.glass.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
          o.geometry.dispose()
          ;(o.material as THREE.Material).dispose()
        }
      })
      this.glass = undefined
    }
    // Dim light for a trophy nobody has won yet.
    this.scene.environmentIntensity = decided ? 1 : 0.4
    this.key.intensity = decided ? 1.6 : 0.6
    this.rim.intensity = decided ? 2.2 : 1.1
    if (!decided && this.model) {
      this.glass = frostedCase(this.model.bounds)
      this.scene.add(this.glass)
    }
  }

  /** Frames the trophy (and its case) for the canvas's shape, in the space between the case's label and hint. */
  private fit() {
    if (!this.model) return
    const { r, h } = this.model.bounds
    const halfW = this.decided ? r : r + 0.07
    const height = this.decided ? h : h + 0.08
    const cy = height * 0.5
    // Stills are captured bare, with no label or hint over them.
    const W = Math.max(1, this.host.clientWidth)
    const H = Math.max(1, this.host.clientHeight)
    const top = this.opts.capture ? 0 : Math.min(CLEAR_TOP, H * 0.2)
    const bottom = this.opts.capture ? 0 : Math.min(CLEAR_BOTTOM, H * 0.1)
    const share = (H - top - bottom) / H
    const t = Math.tan(THREE.MathUtils.degToRad(FOV / 2))
    const byHeight = ((height / 2) * 1.16) / (t * share)
    const byWidth = (halfW * 1.22) / (t * this.camera.aspect)
    const d = Math.max(byHeight, byWidth) + halfW * 0.6
    const tilt = 0.11
    this.camera.position.set(0, cy + d * Math.sin(tilt), d * Math.cos(tilt))
    this.camera.lookAt(0, cy * 0.94, 0)
    // Shift the lens, not the camera, so the trophy centres in that space without changing its angle.
    if (top || bottom) this.camera.setViewOffset(W, H, 0, (bottom - top) / 2, W, H)
    else this.camera.clearViewOffset()
  }

  // MARK: - Turning

  setReducedMotion(reduced: boolean) {
    this.reduced = reduced
    if (reduced) {
      this.vel = 0
      this.squashStart = -1
      const sq = this.model?.m.squash
      if (sq) { sq.head.scale.setScalar(1); sq.ride.position.y = sq.head.position.y }
      if (this.model?.m.lid) this.model.m.lid.rotation.x = LID_OPEN
      this.lidStart = -1
      this.dirty = true
    }
    this.wake()
  }

  /** Turns by `delta` radians, eased (or at once with reduced motion). */
  turnBy(delta: number) {
    this.vel = 0
    this.lastInteract = performance.now()
    const target = (this.keyTarget ?? this.angle) + delta
    if (this.reduced) {
      this.angle = target
      this.keyTarget = null
      this.dirty = true
    } else this.keyTarget = target
    this.wake()
  }

  /** Back to the resting three-quarter view, the short way round. */
  faceFront() {
    const turn = Math.PI * 2
    const d = ((((FRONT - this.angle) % turn) + turn * 1.5) % turn) - Math.PI
    this.turnBy(d)
  }

  /** Sets the angle outright: the capture view's fixed pose. */
  setAngle(a: number) {
    this.angle = a
    this.vel = 0
    this.keyTarget = null
    this.dirty = true
    this.wake()
  }

  /** Which way it faces, 0–359°, where 0 is the resting view. */
  get facing(): number {
    const turn = Math.PI * 2
    const a = (((this.keyTarget ?? this.angle) - FRONT) % turn + turn) % turn
    return Math.round(THREE.MathUtils.radToDeg(a)) % 360
  }

  /** A tap: the Plunger Cup's rubber squashes. Nothing with reduced motion. */
  tap() {
    if (!this.model?.m.squash || this.reduced) return
    this.squashStart = performance.now()
    this.wake()
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0 || !e.isPrimary) return
    const now = performance.now()
    this.dragging = true
    this.drag = { x: e.clientX, t: now, moved: 0, lastT: now }
    this.keyTarget = null
    this.vel = 0
    this.lastInteract = now
    this.host.setPointerCapture?.(e.pointerId)
    this.wake()
  }

  private onMove = (e: PointerEvent) => {
    if (!this.dragging) return
    const now = performance.now()
    const dx = e.clientX - this.drag.x
    this.drag.x = e.clientX
    this.drag.moved += Math.abs(dx)
    const da = (dx / Math.max(1, this.host.clientWidth)) * Math.PI * 1.25
    this.angle += da
    const dt = (now - this.drag.lastT) / 1000
    if (dt > 0) this.vel = this.vel * 0.6 + (da / dt) * 0.4
    this.drag.lastT = now
    this.lastInteract = now
    this.dirty = true
  }

  private onUp = (e: PointerEvent) => {
    if (!this.dragging) return
    const now = performance.now()
    this.dragging = false
    this.host.releasePointerCapture?.(e.pointerId)
    this.lastInteract = now
    if (this.drag.moved < 6 && now - this.drag.t < 400) this.tap()
    // A flick keeps turning; a drag that stopped before letting go doesn't.
    if (this.reduced || now - this.drag.lastT > 90) this.vel = 0
    this.vel = THREE.MathUtils.clamp(this.vel, -9, 9)
    this.wake()
  }

  private onCancel = () => {
    this.dragging = false
    this.vel = 0
  }

  // MARK: - The loop

  private wake = () => {
    if (this.disposed || this.running || !this.visible || document.hidden) return
    this.running = true
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.tick)
  }

  private tick = (now: number) => {
    this.raf = 0
    if (this.disposed || !this.visible || document.hidden) {
      this.running = false
      return
    }
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000))
    this.last = now
    const moving = this.step(dt, now)
    if (moving || this.dirty) this.renderNow()
    // With reduced motion nothing turns on its own: sleep until something wakes it.
    // Otherwise stay awake through the idle pause, so the slow turn picks up again.
    if (!moving && !this.dragging && this.reduced) {
      this.running = false
      return
    }
    this.raf = requestAnimationFrame(this.tick)
  }

  private renderNow() {
    this.renderer.render(this.scene, this.camera)
    this.dirty = false
    const done = this.rendered.splice(0)
    done.forEach((f) => f())
  }

  /** Advances the turn and the little animations; true while anything moves. */
  private step(dt: number, now: number): boolean {
    let moving = false
    if (this.keyTarget !== null) {
      const d = this.keyTarget - this.angle
      if (Math.abs(d) < 0.002) {
        this.angle = this.keyTarget
        this.keyTarget = null
      } else this.angle += d * (1 - Math.exp(-dt * 11))
      moving = true
    } else if (!this.dragging) {
      const auto = !this.reduced && now - this.lastInteract > IDLE_MS ? AUTO_SPEED : 0
      const rate = Math.abs(this.vel) > Math.abs(auto) ? 2.6 : 0.9
      this.vel += (auto - this.vel) * (1 - Math.exp(-dt * rate))
      if (auto === 0 && Math.abs(this.vel) < 0.002) this.vel = 0
      this.angle += this.vel * dt
      moving = this.vel !== 0
    }
    this.turntable.rotation.y = this.angle

    const m = this.model?.m
    if (m?.lid && this.lidStart >= 0) {
      const p = Math.min(1, Math.max(0, (now - this.lidStart) / 1100))
      m.lid.rotation.x = LID_OPEN * (1 - Math.pow(1 - p, 3))
      if (p >= 1) this.lidStart = -1
      moving = true
    }
    if (m?.squash && this.squashStart >= 0) {
      const e = (now - this.squashStart) / 1000
      const sy = e > 1.1 ? 1 : 1 - 0.3 * Math.exp(-5 * e) * Math.sin(15 * e)
      const sxz = 1 / Math.sqrt(sy)
      m.squash.head.scale.set(sxz, sy, sxz)
      m.squash.ride.position.y = m.squash.head.position.y + m.squash.rideY * (sy - 1)
      if (e > 1.1) this.squashStart = -1
      moving = true
    }
    return moving
  }

  private resize = () => {
    const w = Math.max(1, this.host.clientWidth)
    const h = Math.max(1, this.host.clientHeight)
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.fit()
    this.dirty = true
    if (this.running) return
    // Draw the new size straight away so the canvas never shows stretched.
    if (this.model && this.visible && !document.hidden) this.renderNow()
    this.wake()
  }

  private onContextLost = (e: Event) => {
    e.preventDefault()
    this.opts.onLost?.()
  }

  /** The current frame as WebP, for the dev-only still capture. */
  async snapshot(quality = 0.86): Promise<Blob> {
    this.renderNow()
    return new Promise((resolve, reject) => this.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No image'))), 'image/webp', quality))
  }

  dispose() {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    this.ro.disconnect()
    this.io.disconnect()
    document.removeEventListener('visibilitychange', this.wake)
    this.host.removeEventListener('pointerdown', this.onDown)
    this.host.removeEventListener('pointermove', this.onMove)
    this.host.removeEventListener('pointerup', this.onUp)
    this.host.removeEventListener('pointercancel', this.onCancel)
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost)
    this.setDecided(true)
    this.model?.m.dispose()
    this.engraving?.dispose()
    this.shadow.geometry.dispose()
    this.shadow.material.map?.dispose()
    this.shadow.material.dispose()
    this.background.dispose()
    this.env.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.canvas.remove()
    this.rendered.splice(0).forEach((f) => f())
  }
}

// MARK: - Pieces of the set

/** How far the trophy reaches from its turning axis, and how tall it is. */
function measure(root: THREE.Object3D): { r: number; h: number } {
  root.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(root, true)
  let r = 0
  for (const x of [box.min.x, box.max.x]) for (const z of [box.min.z, box.max.z]) r = Math.max(r, Math.hypot(x, z))
  // The box's corners overstate a round trophy; most are round or near enough.
  return { r: r * 0.86, h: box.max.y }
}

/** A frosted glass case over an undecided trophy, with faint edges. */
function frostedCase({ r, h }: { r: number; h: number }): THREE.Group {
  const g = new THREE.Group()
  const w = (r + 0.07) * 2
  const height = h + 0.08
  const box = new THREE.BoxGeometry(w, height, w)
  box.translate(0, height / 2, 0)
  const glass = new THREE.MeshPhysicalMaterial({
    color: '#dfe8f0', metalness: 0, roughness: 0.22, transmission: 1, thickness: 0.08, ior: 1.45, envMapIntensity: 0.6,
  })
  g.add(new THREE.Mesh(box, glass))
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: '#cfe0ee', transparent: true, opacity: 0.35 }))
  g.add(edges)
  return g
}

/** The case's back wall: a soft pool of light on near-black. */
function spotlight(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 512
  const ctx = c.getContext('2d')!
  const g = ctx.createRadialGradient(256, 230, 10, 256, 256, 360)
  g.addColorStop(0, '#2b313b')
  g.addColorStop(0.45, '#161a21')
  g.addColorStop(1, '#07090c')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 512, 512)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}
