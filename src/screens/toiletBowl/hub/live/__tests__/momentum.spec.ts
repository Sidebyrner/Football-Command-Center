import { describe, expect, it } from 'vitest'
import { marginAt, marginLine, momentumSummary } from '../Momentum'

describe('momentum', () => {
  const line = marginLine([[0, 0, 0], [10, 6, 0], [20, 6, 9], [30, 15, 9], [40, 15, 21]])

  it('reads margins as first team minus second', () => {
    expect(line.map((p) => p.margin)).toEqual([0, 6, -3, 6, -6])
  })

  it('holds the margin until the next score', () => {
    expect(marginAt(line, 15)).toBe(6)
    expect(marginAt(line, 20)).toBe(-3)
    expect(marginAt(line, -5)).toBe(0)
  })

  it('counts lead changes and the biggest leads', () => {
    expect(momentumSummary(line)).toEqual({ maxA: 6, maxB: 6, changes: 3 })
  })

  it('skips points it cannot read', () => {
    expect(marginLine([[1, 2]])).toEqual([])
    expect(marginLine(undefined)).toEqual([])
  })
})
