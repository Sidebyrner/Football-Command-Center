/**
 * The hub's sounds, made in the browser with Web Audio: no audio files. Off
 * until the viewer turns it on (the choice is kept on the device), and only
 * started from that tap, as phones require. Where the browser lets a page
 * say so, it plays as ambient sound, so a phone on silent stays silent.
 *
 * - crowd: a swell of noise, sized to the play;
 * - horn: a lead change;
 * - whistle: the final whistle;
 * - flush: the Toilet Bowl's flush and gurgle;
 * - pop: a reaction landing.
 */
import { useSyncExternalStore } from 'react'
import type { PlaySize } from '@core/toiletBowl/live/plays'

export type Cue = 'crowd' | 'horn' | 'whistle' | 'flush' | 'pop'

const KEY = 'fcc.bowl.sound'
const listeners = new Set<() => void>()
let enabled = read()
let ctx: AudioContext | undefined
let master: GainNode | undefined
let noiseBuffer: AudioBuffer | undefined

// Sound left on from an earlier visit starts at the first tap or key: browsers won't start it sooner.
if (typeof document !== 'undefined') {
  const wake = () => {
    if (enabled) void context()?.resume()
    document.removeEventListener('pointerdown', wake, true)
    document.removeEventListener('keydown', wake, true)
  }
  document.addEventListener('pointerdown', wake, true)
  document.addEventListener('keydown', wake, true)
}

function read(): boolean {
  try { return localStorage.getItem(KEY) === 'on' } catch { return false }
}

export const soundSupported = () => typeof window !== 'undefined' && ('AudioContext' in window || 'webkitAudioContext' in window)

function context(): AudioContext | undefined {
  if (ctx) return ctx
  if (!soundSupported()) return undefined
  // Ambient: follows the phone's silent switch and doesn't stop the viewer's music.
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
  if (session) try { session.type = 'ambient' } catch { /* older Safari */ }
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
  ctx = new Ctor()
  const comp = ctx.createDynamicsCompressor()
  comp.connect(ctx.destination)
  master = ctx.createGain()
  master.gain.value = 0.7
  master.connect(comp)
  const len = ctx.sampleRate * 2
  noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate)
  const d = noiseBuffer.getChannelData(0)
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1
  return ctx
}

/** Turn sound on or off. Call it from the tap itself: that's what lets a phone start audio. */
export function setSound(on: boolean) {
  enabled = on
  try { localStorage.setItem(KEY, on ? 'on' : 'off') } catch { /* private mode */ }
  if (on) {
    const c = context()
    void c?.resume()
    cue('pop')
  } else {
    void ctx?.suspend()
  }
  listeners.forEach((l) => l())
}

export function useSound(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => enabled, () => false)
  return [on, setSound]
}

function noise(c: AudioContext): AudioBufferSourceNode {
  const src = c.createBufferSource()
  src.buffer = noiseBuffer!
  src.loop = true
  return src
}

function envelope(c: AudioContext, peak: number, attack: number, hold: number, release: number): GainNode {
  const g = c.createGain()
  const t = c.currentTime
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(peak, t + attack)
  g.gain.setValueAtTime(peak, t + attack + hold)
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release)
  return g
}

/** Play a cue, if sound is on and the page is in front. */
export function cue(kind: Cue, size: PlaySize = 'big') {
  if (!enabled || document.visibilityState !== 'visible') return
  const c = context()
  if (!c || !master || c.state !== 'running') {
    void c?.resume()
    if (!c || c.state !== 'running') return
  }
  const t = c.currentTime
  const out = master!
  switch (kind) {
    case 'crowd': {
      const level = size === 'big' ? 0.5 : size === 'medium' ? 0.28 : 0.14
      const len = size === 'big' ? 1.6 : size === 'medium' ? 0.8 : 0.4
      const src = noise(c)
      const band = c.createBiquadFilter()
      band.type = 'bandpass'
      band.frequency.setValueAtTime(700, t)
      band.frequency.linearRampToValueAtTime(1400, t + 0.5)
      band.Q.value = 0.7
      const g = envelope(c, level, 0.35, len, 1.2)
      src.connect(band).connect(g).connect(out)
      src.start(t)
      src.stop(t + 0.35 + len + 1.3)
      break
    }
    case 'horn': {
      const g = envelope(c, 0.22, 0.04, 0.7, 0.35)
      const low = c.createBiquadFilter()
      low.type = 'lowpass'
      low.frequency.value = 1400
      low.connect(g).connect(out)
      for (const f of [196, 247, 294]) {
        const o = c.createOscillator()
        o.type = 'sawtooth'
        o.frequency.value = f
        o.connect(low)
        o.start(t)
        o.stop(t + 1.2)
      }
      break
    }
    case 'whistle': {
      // Two short blasts and a long one.
      for (const [at, len] of [[0, 0.18], [0.28, 0.18], [0.56, 0.8]] as const) {
        const o = c.createOscillator()
        o.frequency.value = 2900
        const lfo = c.createOscillator()
        lfo.frequency.value = 34
        const depth = c.createGain()
        depth.gain.value = 140
        lfo.connect(depth).connect(o.frequency)
        const g = c.createGain()
        g.gain.setValueAtTime(0.0001, t + at)
        g.gain.exponentialRampToValueAtTime(0.16, t + at + 0.02)
        g.gain.setValueAtTime(0.16, t + at + len - 0.04)
        g.gain.exponentialRampToValueAtTime(0.0001, t + at + len)
        o.connect(g).connect(out)
        o.start(t + at); lfo.start(t + at)
        o.stop(t + at + len + 0.05); lfo.stop(t + at + len + 0.05)
      }
      break
    }
    case 'flush': {
      // The rush: noise falling from a hiss to a rumble.
      const src = noise(c)
      const low = c.createBiquadFilter()
      low.type = 'lowpass'
      low.frequency.setValueAtTime(2600, t)
      low.frequency.exponentialRampToValueAtTime(220, t + 1.8)
      const g = envelope(c, 0.42, 0.08, 1.1, 0.9)
      src.connect(low).connect(g).connect(out)
      src.start(t)
      src.stop(t + 2.2)
      // The gurgle: a few falling bloops.
      for (let i = 0; i < 5; i++) {
        const at = t + 1 + i * 0.17 + Math.random() * 0.06
        const o = c.createOscillator()
        o.frequency.setValueAtTime(520 - i * 40, at)
        o.frequency.exponentialRampToValueAtTime(140, at + 0.12)
        const bg = c.createGain()
        bg.gain.setValueAtTime(0.0001, at)
        bg.gain.exponentialRampToValueAtTime(0.12, at + 0.01)
        bg.gain.exponentialRampToValueAtTime(0.0001, at + 0.14)
        o.connect(bg).connect(out)
        o.start(at)
        o.stop(at + 0.16)
      }
      break
    }
    case 'pop': {
      const o = c.createOscillator()
      o.frequency.setValueAtTime(760, t)
      o.frequency.exponentialRampToValueAtTime(320, t + 0.09)
      const g = envelope(c, 0.12, 0.005, 0.03, 0.08)
      o.connect(g).connect(out)
      o.start(t)
      o.stop(t + 0.15)
      break
    }
  }
}
