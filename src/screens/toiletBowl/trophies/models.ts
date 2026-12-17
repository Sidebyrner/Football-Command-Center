/**
 * The six trophies, built in code: cups and stems turned on a lathe, handles
 * swept along curves, plaques, shields and grates extruded from flat shapes.
 * No model files. Every design is original to this hub.
 *
 * Units are roughly metres-at-desk-scale: a trophy is 1 to 1.5 tall, its base
 * sits on y = 0 and its front faces +z.
 */
import * as THREE from 'three'
import type { TrophyID } from './catalog'
import { marbleTexture } from './engrave'

export interface TrophyModel {
  root: THREE.Group
  /** The plaque; material slot 4 is its front, where the engraving goes. */
  plaque: THREE.Mesh
  /** Plunger Cup: the rubber head that squashes, and the handle that rides on it. */
  squash?: { head: THREE.Object3D; ride: THREE.Object3D; rideY: number }
  /** Flushed: the lid's hinge (rotation.x: 0 closed, LID_OPEN open). */
  lid?: THREE.Object3D
  dispose(): void
}

export const LID_OPEN = -1.62
/** Plaque textures are 1024×384. */
const PLAQUE_ASPECT = 1024 / 384

// MARK: - Materials

function makeMaterials() {
  const P = (p: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial(p)
  return {
    gold: P({ color: '#f0c25a', metalness: 1, roughness: 0.16, side: THREE.DoubleSide }),
    satinGold: P({ color: '#e0b24e', metalness: 1, roughness: 0.34 }),
    bronze: P({ color: '#a0683a', metalness: 1, roughness: 0.42, anisotropy: 0.6, side: THREE.DoubleSide }),
    darkBronze: P({ color: '#6f4524', metalness: 1, roughness: 0.48 }),
    chrome: P({ color: '#f3f5f8', metalness: 1, roughness: 0.05, side: THREE.DoubleSide }),
    steel: P({ color: '#aeb6c0', metalness: 1, roughness: 0.32, anisotropy: 0.7 }),
    rubber: P({ color: '#c42a22', metalness: 0, roughness: 0.5, clearcoat: 0.45, clearcoatRoughness: 0.35, sheen: 0.4, sheenColor: new THREE.Color('#ff7a6e'), side: THREE.DoubleSide }),
    wood: P({ color: '#8a5a33', metalness: 0, roughness: 0.55, clearcoat: 0.5, clearcoatRoughness: 0.3 }),
    pianoBlack: P({ color: '#0e0f12', metalness: 0.1, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.12 }),
    stone: P({ color: '#26292e', metalness: 0, roughness: 0.62, flatShading: true }),
    slate: P({ color: '#2b313b', metalness: 0.05, roughness: 0.72, clearcoat: 0.2, clearcoatRoughness: 0.5 }),
    porcelain: P({ color: '#f6f5f0', metalness: 0, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.06, side: THREE.DoubleSide }),
    ivory: P({ color: '#f2ead8', metalness: 0, roughness: 0.55 }),
    concrete: P({ color: '#4d5154', metalness: 0, roughness: 0.95 }),
    castIron: P({ color: '#2e3033', metalness: 0.65, roughness: 0.62 }),
    void: P({ color: '#050607', metalness: 0, roughness: 1 }),
    patina: P({ color: '#4c4a33', metalness: 0.85, roughness: 0.48, clearcoat: 0.15 }),
    eye: P({ color: '#0a0a0a', metalness: 0, roughness: 0.08, clearcoat: 1 }),
    brassEdge: P({ color: '#b8913f', metalness: 1, roughness: 0.35 }),
    engraving: P({ color: '#ffffff', metalness: 0.7, roughness: 0.38 }),
  }
}
type Materials = ReturnType<typeof makeMaterials>

// MARK: - Geometry helpers

/** A profile turned on a lathe; `smooth` runs a spline through the points first. */
function lathe(profile: [number, number][], { segments = 96, smooth = 0, phiStart = 0 } = {}): THREE.LatheGeometry {
  let pts = profile.map(([r, y]) => new THREE.Vector2(r, y))
  if (smooth > 0) pts = new THREE.SplineCurve(pts).getPoints(smooth).map((p) => new THREE.Vector2(Math.max(0, p.x), p.y))
  return new THREE.LatheGeometry(pts, segments, phiStart)
}

function roundedRect(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape()
  const x = -w / 2
  const y = -h / 2
  s.moveTo(x + r, y)
  s.lineTo(x + w - r, y)
  s.quadraticCurveTo(x + w, y, x + w, y + r)
  s.lineTo(x + w, y + h - r)
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  s.lineTo(x + r, y + h)
  s.quadraticCurveTo(x, y + h, x, y + h - r)
  s.lineTo(x, y + r)
  s.quadraticCurveTo(x, y, x + r, y)
  return s
}

/** A rounded, bevelled block w wide, d deep and h tall, sitting on y = 0. */
function slab(w: number, d: number, h: number, { r = 0.03, bevel = 0.012 } = {}): THREE.ExtrudeGeometry {
  const g = new THREE.ExtrudeGeometry(roundedRect(w - 2 * bevel, d - 2 * bevel, Math.max(0.002, r - bevel)), {
    depth: h - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 8,
  })
  g.rotateX(-Math.PI / 2)
  g.translate(0, bevel, 0)
  return g
}

/** A tube along a curve that narrows from `r0` to `r1`. */
function taperedTube(curve: THREE.Curve<THREE.Vector3>, r0: number, r1: number, segments = 64, radial = 12): THREE.TubeGeometry {
  const g = new THREE.TubeGeometry(curve, segments, 1, radial, false)
  const pos = g.attributes.position as THREE.BufferAttribute
  const c = new THREE.Vector3()
  const v = new THREE.Vector3()
  for (let i = 0; i <= segments; i++) {
    const t = i / segments
    curve.getPointAt(t, c)
    const r = r0 + (r1 - r0) * t
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j
      v.fromBufferAttribute(pos, k).sub(c).multiplyScalar(r).add(c)
      pos.setXYZ(k, v.x, v.y, v.z)
    }
  }
  g.computeVertexNormals()
  return g
}

const mesh = (g: THREE.BufferGeometry, m: THREE.Material | THREE.Material[], at?: [number, number, number]) => {
  const out = new THREE.Mesh(g, m)
  if (at) out.position.set(...at)
  return out
}

/** A plaque w wide on a face at depth z, centred at height y. */
function plaque(mat: Materials, w: number, y: number, z: number): THREE.Mesh {
  const h = w / PLAQUE_ASPECT
  const p = mesh(new THREE.BoxGeometry(w, h, 0.012), [mat.brassEdge, mat.brassEdge, mat.brassEdge, mat.brassEdge, mat.engraving, mat.brassEdge])
  p.position.set(0, y, z + 0.006)
  return p
}

// MARK: - The title cup

function titleCup(mat: Materials): Omit<TrophyModel, 'dispose'> {
  const root = new THREE.Group()
  // A black stepped plinth.
  root.add(mesh(slab(0.92, 0.92, 0.26, { r: 0.04 }), mat.pianoBlack))
  root.add(mesh(slab(0.74, 0.74, 0.1, { r: 0.035 }), mat.pianoBlack, [0, 0.26, 0]))
  root.add(mesh(slab(0.56, 0.56, 0.08, { r: 0.03 }), mat.pianoBlack, [0, 0.36, 0]))
  const plate = plaque(mat, 0.56, 0.13, 0.46)
  root.add(plate)

  const base = 0.44
  // Foot, stem with a knop, and the bowl, turned in one profile with its inside wall.
  const cup = lathe([
    [0, 0], [0.2, 0], [0.215, 0.015], [0.2, 0.045], [0.14, 0.08], [0.075, 0.12], [0.05, 0.19], [0.045, 0.32],
    [0.07, 0.355], [0.082, 0.385], [0.07, 0.415], [0.046, 0.44], [0.05, 0.49], [0.09, 0.53], [0.17, 0.585],
    [0.235, 0.66], [0.275, 0.76], [0.295, 0.86], [0.305, 0.93], [0.325, 0.965], [0.335, 0.985], [0.322, 1.0],
    [0.302, 0.99], [0.288, 0.93], [0.268, 0.82], [0.22, 0.72], [0.12, 0.665], [0, 0.65],
  ], { smooth: 160, segments: 128 })
  root.add(mesh(cup, mat.gold, [0, base, 0]))

  // Two swept handles, out from below the rim and curling back to the waist.
  for (const side of [1, -1]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.27 * side, base + 0.9, 0),
      new THREE.Vector3(0.42 * side, base + 0.97, 0),
      new THREE.Vector3(0.53 * side, base + 0.88, 0),
      new THREE.Vector3(0.5 * side, base + 0.74, 0),
      new THREE.Vector3(0.4 * side, base + 0.64, 0),
      new THREE.Vector3(0.21 * side, base + 0.6, 0),
    ])
    root.add(mesh(taperedTube(curve, 0.03, 0.017, 80, 16), mat.gold))
    // A small ball where the curl turns.
    root.add(mesh(new THREE.SphereGeometry(0.028, 24, 16), mat.gold, [0.425 * side, base + 0.97, 0]))
  }

  // Football laces at the rim: a raised seam all the way round, laced front and back.
  const laceY = base + 0.885
  const seam = mesh(new THREE.TorusGeometry(0.301, 0.0065, 10, 160), mat.ivory, [0, laceY, 0])
  seam.rotation.x = Math.PI / 2
  root.add(seam)
  const stitch = new THREE.CapsuleGeometry(0.0085, 0.036, 4, 10)
  for (const centre of [0, Math.PI]) {
    for (let i = -4; i <= 4; i++) {
      const a = centre + i * 0.085
      const s = mesh(stitch, mat.ivory, [Math.sin(a) * 0.307, laceY, Math.cos(a) * 0.307])
      s.rotation.set(0.14, a, 0, 'YXZ')
      root.add(s)
    }
  }
  return { root, plaque: plate }
}

// MARK: - The Bronze

function bronzeCup(mat: Materials): Omit<TrophyModel, 'dispose'> {
  const root = new THREE.Group()
  // An octagonal stone base, a flat face to the front for the plaque.
  const baseGeo = lathe([[0, 0], [0.38, 0], [0.39, 0.015], [0.39, 0.15], [0.35, 0.175], [0.3, 0.195], [0, 0.195]], { segments: 8, phiStart: Math.PI / 8 })
  root.add(mesh(baseGeo, mat.stone))
  const face = 0.39 * Math.cos(Math.PI / 8)
  const plate = plaque(mat, 0.27, 0.08, face)
  root.add(plate)

  const base = 0.195
  const cup = lathe([
    [0, 0], [0.17, 0], [0.18, 0.018], [0.13, 0.055], [0.065, 0.1], [0.05, 0.17], [0.072, 0.2], [0.05, 0.23],
    [0.085, 0.265], [0.2, 0.33], [0.29, 0.42], [0.33, 0.52], [0.343, 0.62], [0.36, 0.655], [0.352, 0.675],
    [0.332, 0.665], [0.315, 0.6], [0.27, 0.48], [0.15, 0.415], [0, 0.4],
  ], { smooth: 140, segments: 112 })
  root.add(mesh(cup, mat.bronze, [0, base, 0]))

  // Small loop handles.
  for (const side of [1, -1]) {
    const loop = mesh(new THREE.TorusGeometry(0.085, 0.017, 12, 48, Math.PI * 1.15), mat.bronze, [0.33 * side, base + 0.5, 0])
    loop.rotation.z = side > 0 ? -Math.PI * 0.575 : Math.PI * 0.425
    root.add(loop)
  }

  // The laurel band: a stem ring with two rows of leaves leaning away from it.
  const bandY = base + 0.5
  const bandR = 0.327
  const stem = mesh(new THREE.TorusGeometry(bandR + 0.004, 0.006, 8, 128), mat.darkBronze, [0, bandY, 0])
  stem.rotation.x = Math.PI / 2
  root.add(stem)
  const leafShape = new THREE.Shape()
  leafShape.moveTo(0, 0)
  leafShape.quadraticCurveTo(0.022, 0.03, 0, 0.075)
  leafShape.quadraticCurveTo(-0.022, 0.03, 0, 0)
  const leaf = new THREE.ExtrudeGeometry(leafShape, { depth: 0.004, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2, curveSegments: 8 })
  const n = 26
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    for (const tilt of [0.95, Math.PI - 0.95]) {
      const holder = new THREE.Group()
      holder.position.set(Math.sin(a) * (bandR + 0.004), bandY, Math.cos(a) * (bandR + 0.004))
      holder.rotation.y = a
      const l = mesh(leaf, mat.darkBronze)
      l.rotation.z = tilt
      holder.add(l)
      root.add(holder)
    }
  }
  return { root, plaque: plate }
}

// MARK: - The Plunger Cup

function plungerCup(mat: Materials): Omit<TrophyModel, 'dispose'> {
  const root = new THREE.Group()
  root.add(mesh(slab(0.62, 0.62, 0.18, { r: 0.04 }), mat.pianoBlack))
  root.add(mesh(slab(0.5, 0.5, 0.04, { r: 0.03, bevel: 0.008 }), mat.chrome, [0, 0.18, 0]))
  const plate = plaque(mat, 0.42, 0.09, 0.31)
  root.add(plate)

  const base = 0.22
  const cup = lathe([
    [0, 0], [0.17, 0], [0.175, 0.025], [0.1, 0.07], [0.055, 0.13], [0.05, 0.2], [0.09, 0.255], [0.21, 0.31],
    [0.265, 0.4], [0.285, 0.52], [0.293, 0.62], [0.305, 0.65], [0.29, 0.66], [0.276, 0.6], [0.25, 0.45], [0, 0.4],
  ], { smooth: 140, segments: 112 })
  root.add(mesh(cup, mat.chrome, [0, base, 0]))

  // The lid: a red rubber plunger head, pivoting at the rim so it can squash.
  const rim = base + 0.645
  const head = new THREE.Group()
  head.position.y = rim
  const bell = lathe([
    [0.318, 0], [0.33, 0.012], [0.322, 0.035], [0.3, 0.07], [0.265, 0.13], [0.21, 0.185], [0.13, 0.225],
    [0.07, 0.24], [0.055, 0.25], [0.058, 0.285], [0, 0.29],
  ], { smooth: 80, segments: 96 })
  head.add(mesh(bell, mat.rubber))
  root.add(head)
  const ride = new THREE.Group()
  ride.position.y = rim
  const rideY = 0.27
  const handle = mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.5, 32), mat.wood, [0, rideY + 0.25, 0])
  ride.add(handle)
  ride.add(mesh(new THREE.SphereGeometry(0.034, 24, 16), mat.wood, [0, rideY + 0.5, 0]))
  root.add(ride)
  return { root, plaque: plate, squash: { head, ride, rideY } }
}

// MARK: - Flushed

function flushed(mat: Materials, marble: THREE.Texture): Omit<TrophyModel, 'dispose'> {
  const root = new THREE.Group()
  const marbleMat = new THREE.MeshPhysicalMaterial({ map: marble, roughness: 0.22, clearcoat: 0.9, clearcoatRoughness: 0.1 })
  root.add(mesh(slab(1.0, 0.82, 0.16, { r: 0.03 }), marbleMat))
  const plate = plaque(mat, 0.46, 0.08, 0.41)
  root.add(plate)

  const base = 0.16
  const oval = 1.32
  // Pedestal and bowl, turned then stretched front to back.
  const pedestal = lathe([[0, 0], [0.18, 0], [0.19, 0.02], [0.15, 0.06], [0.12, 0.18], [0.13, 0.27], [0, 0.27]], { smooth: 60 })
  const ped = mesh(pedestal, mat.porcelain, [0, base, 0.06])
  ped.scale.z = oval
  root.add(ped)
  const bowl = lathe([
    [0.1, 0], [0.19, 0.035], [0.25, 0.1], [0.275, 0.17], [0.285, 0.205], [0.28, 0.22], [0.25, 0.215],
    [0.21, 0.16], [0.12, 0.1], [0, 0.085],
  ], { smooth: 90 })
  const bowlMesh = mesh(bowl, mat.porcelain, [0, base + 0.24, 0.06])
  bowlMesh.scale.z = oval
  root.add(bowlMesh)
  // Water, deep in the bowl.
  const water = mesh(new THREE.CircleGeometry(0.15, 48), new THREE.MeshPhysicalMaterial({ color: '#5f8f86', roughness: 0.05, metalness: 0, clearcoat: 1 }), [0, base + 0.335, 0.06])
  water.rotation.x = -Math.PI / 2
  water.scale.y = oval
  root.add(water)
  // The seat.
  const seatY = base + 0.24 + 0.225
  const seat = mesh(new THREE.TorusGeometry(0.245, 0.024, 16, 96), mat.porcelain, [0, seatY, 0.06])
  seat.rotation.x = Math.PI / 2
  seat.scale.y = oval
  root.add(seat)
  // The tank and its lid, with a chrome lever.
  const tank = mesh(slab(0.52, 0.2, 0.5, { r: 0.05, bevel: 0.02 }), mat.porcelain, [0, base + 0.33, -0.3])
  root.add(tank)
  root.add(mesh(slab(0.56, 0.23, 0.045, { r: 0.05, bevel: 0.015 }), mat.porcelain, [0, base + 0.83, -0.3]))
  const lever = mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.09, 12), mat.chrome, [-0.17, base + 0.76, -0.18])
  lever.rotation.z = Math.PI / 2
  root.add(lever)
  root.add(mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.012, 24), mat.chrome, [-0.2, base + 0.76, -0.195]).rotateX(Math.PI / 2))

  // The lid, hinged at the back of the seat; it lifts to lean on the tank.
  const hinge = new THREE.Group()
  hinge.position.set(0, seatY + 0.02, -0.175)
  const lidShape = new THREE.Shape()
  lidShape.absellipse(0, 0, 0.25, 0.29, 0, Math.PI * 2, false, 0)
  const lidGeo = new THREE.ExtrudeGeometry(lidShape, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 4, curveSegments: 48 })
  lidGeo.rotateX(-Math.PI / 2)
  lidGeo.translate(0, 0.01, 0.295)
  hinge.add(mesh(lidGeo, mat.porcelain))
  hinge.rotation.x = LID_OPEN
  root.add(hinge)

  // A small gold plunger leaning on the bowl.
  const plunger = new THREE.Group()
  plunger.add(mesh(lathe([[0.085, 0], [0.088, 0.01], [0.075, 0.05], [0.045, 0.08], [0.02, 0.09], [0.018, 0.11], [0, 0.11]], { smooth: 40, segments: 48 }), mat.gold))
  plunger.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 16), mat.gold, [0, 0.35, 0]))
  plunger.add(mesh(new THREE.SphereGeometry(0.016, 16, 12), mat.gold, [0, 0.6, 0]))
  plunger.position.set(0.37, base, 0.2)
  plunger.rotation.z = 0.36
  root.add(plunger)
  return { root, plaque: plate, lid: hinge }
}

// MARK: - Fifth place

function fifth(mat: Materials): Omit<TrophyModel, 'dispose'> {
  const root = new THREE.Group()
  root.add(mesh(slab(0.74, 0.38, 0.2, { r: 0.02 }), mat.slate))
  const plate = plaque(mat, 0.36, 0.1, 0.19)
  root.add(plate)

  // A heater shield, standing in a slot in the block.
  const w = 0.62
  const top = 0.42
  const shield = new THREE.Shape()
  shield.moveTo(-w / 2, top)
  shield.lineTo(w / 2, top)
  shield.lineTo(w / 2, 0.05)
  shield.quadraticCurveTo(w / 2, -0.25, 0, -0.42)
  shield.quadraticCurveTo(-w / 2, -0.25, -w / 2, 0.05)
  shield.lineTo(-w / 2, top)
  const depth = 0.05
  const shieldGeo = new THREE.ExtrudeGeometry(shield, { depth, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 3, curveSegments: 32 })
  shieldGeo.translate(0, 0, -depth / 2)
  const shieldY = 0.2 + 0.42 - 0.07
  root.add(mesh(shieldGeo, mat.slate, [0, shieldY, 0]))

  // A brushed-steel 5: top bar, a short upright and an open bowl.
  const five = new THREE.Group()
  const bar = (x0: number, y0: number, x1: number, y1: number) => {
    const s = new THREE.Shape()
    s.moveTo(x0, y0); s.lineTo(x1, y0); s.lineTo(x1, y1); s.lineTo(x0, y1); s.lineTo(x0, y0)
    return s
  }
  const cx = 0.005
  const cy = -0.075
  const ro = 0.14
  const ri = 0.085
  const a0 = (125 * Math.PI) / 180
  const a1 = (-145 * Math.PI) / 180
  const arc = new THREE.Shape()
  arc.moveTo(cx + Math.cos(a0) * ro, cy + Math.sin(a0) * ro)
  arc.absarc(cx, cy, ro, a0, a1, true)
  arc.lineTo(cx + Math.cos(a1) * ri, cy + Math.sin(a1) * ri)
  arc.absarc(cx, cy, ri, a1, a0, false)
  arc.lineTo(cx + Math.cos(a0) * ro, cy + Math.sin(a0) * ro)
  const opts = { depth: 0.025, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2, curveSegments: 48 }
  for (const s of [bar(-0.12, 0.2, 0.13, 0.255), bar(-0.12, 0.02, -0.068, 0.255), arc]) five.add(mesh(new THREE.ExtrudeGeometry(s, opts), mat.steel))
  five.scale.setScalar(1.15)
  five.position.set(0, shieldY + 0.04, depth / 2 + 0.012)
  root.add(five)
  return { root, plaque: plate }
}

// MARK: - The Sewer Rat

function sewerRat(mat: Materials): Omit<TrophyModel, 'dispose'> {
  const root = new THREE.Group()
  root.add(mesh(slab(0.64, 0.64, 0.2, { r: 0.015, bevel: 0.01 }), mat.concrete))
  const plate = plaque(mat, 0.38, 0.1, 0.32)
  root.add(plate)

  // A square iron drain grate with slots, over a dark drop.
  const g = 0.56
  const grate = roundedRect(g, g, 0.03)
  const slots = 7
  for (let i = 0; i < slots; i++) {
    const x = -g / 2 + 0.075 + i * ((g - 0.15) / (slots - 1))
    const slot = new THREE.Path()
    slot.setFromPoints(roundedRect(0.032, 0.42, 0.014).getPoints(12).map((v) => new THREE.Vector2(v.x + x, v.y)))
    grate.holes.push(slot)
  }
  const grateGeo = new THREE.ExtrudeGeometry(grate, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2, curveSegments: 8 })
  grateGeo.rotateX(-Math.PI / 2)
  root.add(mesh(grateGeo, mat.castIron, [0, 0.206, 0]))
  const drop = mesh(new THREE.PlaneGeometry(g - 0.04, g - 0.04), mat.void, [0, 0.202, 0])
  drop.rotation.x = -Math.PI / 2
  root.add(drop)

  // The rat, cast in one piece, crouched and turned a little toward you.
  const rat = new THREE.Group()
  const bodyGeo = lathe([[0, 0], [0.06, 0.012], [0.1, 0.05], [0.122, 0.12], [0.118, 0.2], [0.095, 0.265], [0.055, 0.305], [0, 0.315]], { smooth: 60, segments: 48 })
  bodyGeo.rotateX(Math.PI / 2)
  bodyGeo.translate(0, 0, -0.17)
  const body = mesh(bodyGeo, mat.patina, [0, 0.1, 0])
  body.scale.set(0.95, 0.78, 1.15)
  rat.add(body)
  // Head and snout.
  const head = mesh(new THREE.SphereGeometry(0.068, 32, 24), mat.patina, [0, 0.12, 0.17])
  head.scale.set(0.95, 0.85, 1.3)
  rat.add(head)
  const snout = mesh(new THREE.ConeGeometry(0.046, 0.15, 32), mat.patina, [0, 0.105, 0.29])
  snout.rotation.x = Math.PI / 2
  rat.add(snout)
  rat.add(mesh(new THREE.SphereGeometry(0.013, 16, 12), mat.eye, [0, 0.104, 0.365]))
  for (const side of [1, -1]) {
    const ear = mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.008, 20), mat.patina, [0.048 * side, 0.19, 0.15])
    ear.rotation.set(Math.PI / 2 - 0.3, 0, side * 0.35)
    rat.add(ear)
    rat.add(mesh(new THREE.SphereGeometry(0.011, 16, 12), mat.eye, [0.036 * side, 0.14, 0.225]))
    for (const [i, tilt] of [0.12, 0, -0.12].entries()) {
      const wh = mesh(new THREE.CylinderGeometry(0.002, 0.0015, 0.1, 6), mat.patina, [0.045 * side, 0.1 - i * 0.004, 0.33])
      wh.rotation.set(0, 0, side * (Math.PI / 2 - tilt))
      wh.rotation.y = side * -0.35
      rat.add(wh)
    }
    // Feet: front paws under the chest, haunches folded at the back.
    const paw = mesh(new THREE.CapsuleGeometry(0.017, 0.05, 4, 12), mat.patina, [0.055 * side, 0.025, 0.12])
    paw.rotation.x = Math.PI / 2 - 0.3
    rat.add(paw)
    const haunch = mesh(new THREE.SphereGeometry(0.06, 24, 16), mat.patina, [0.085 * side, 0.06, -0.08])
    haunch.scale.set(0.7, 1, 1.25)
    rat.add(haunch)
    const foot = mesh(new THREE.CapsuleGeometry(0.016, 0.07, 4, 12), mat.patina, [0.095 * side, 0.018, -0.03])
    foot.rotation.x = Math.PI / 2
    rat.add(foot)
  }
  // The tail, curling round behind and along the grate.
  const tail = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.08, -0.16),
    new THREE.Vector3(0.02, 0.04, -0.26),
    new THREE.Vector3(0.12, 0.015, -0.32),
    new THREE.Vector3(0.24, 0.015, -0.24),
    new THREE.Vector3(0.27, 0.015, -0.08),
    new THREE.Vector3(0.22, 0.015, 0.06),
  ])
  rat.add(mesh(taperedTube(tail, 0.022, 0.004, 96, 12), mat.patina))
  rat.position.set(-0.03, 0.242, 0.01)
  rat.rotation.y = 1.15
  rat.scale.setScalar(1.25)
  root.add(rat)
  return { root, plaque: plate }
}

// MARK: - Build

export function buildTrophy(id: TrophyID): TrophyModel {
  const mat = makeMaterials()
  const textures: THREE.Texture[] = []
  let made: Omit<TrophyModel, 'dispose'>
  switch (id) {
    case 'title': made = titleCup(mat); break
    case 'bronze': made = bronzeCup(mat); break
    case 'plunger': made = plungerCup(mat); break
    case 'flushed': { const m = marbleTexture(); textures.push(m); made = flushed(mat, m); break }
    case 'fifth': made = fifth(mat); break
    case 'sewerRat': made = sewerRat(mat); break
  }
  return {
    ...made,
    dispose() {
      const geos = new Set<THREE.BufferGeometry>()
      const mats = new Set<THREE.Material>(Object.values(mat))
      made.root.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          geos.add(o.geometry)
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) mats.add(m)
        }
      })
      geos.forEach((g) => g.dispose())
      mats.forEach((m) => m.dispose())
      textures.forEach((t) => t.dispose())
    },
  }
}
