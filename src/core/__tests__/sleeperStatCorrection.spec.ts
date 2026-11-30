/**
 * The projection correction, and the guard that FCCore ships the same table.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { correctProjectedStats, SLEEPER_STAT_CORRECTION } from '../SleeperStatCorrection'

describe('Sleeper stat correction', () => {
  it('multiplies each listed stat and leaves the rest', () => {
    const c = correctProjectedStats({ rec_fd: 4, rec_yd: 80, rec: 6 })
    expect(c.rec_fd).toBeCloseTo(4 * 0.4272, 9)
    expect(c.rec_yd).toBeCloseTo(80 * 1.0277, 9)
    expect(c.rec).toBe(6)
  })

  it('matches FCCore SleeperStatCorrection.ratios exactly', () => {
    const swift = readFileSync(join(process.cwd(), 'apple/Packages/FCCore/Sources/FCCore/SleeperStatCorrection.swift'), 'utf8')
    const table = swift.slice(swift.indexOf('ratios: [String: Double] = ['), swift.indexOf(']', swift.indexOf('ratios: [String: Double] = [') + 30))
    const parsed = Object.fromEntries([...table.matchAll(/"([a-z0-9_]+)": ([0-9.]+)/g)].map((m) => [m[1], Number(m[2])]))
    expect(parsed).toEqual(SLEEPER_STAT_CORRECTION)
  })
})
