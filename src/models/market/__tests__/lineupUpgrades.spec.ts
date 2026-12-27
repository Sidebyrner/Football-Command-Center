/**
 * `findLineupUpgrades` across league shapes and scoring levels — the same
 * cases as FCApp `LineupUpgradeTests.swift`. Each asserts a behavior that must
 * hold in any league, not a number tuned to one.
 */
import { describe, expect, it } from 'vitest'
import type { Position } from '@core/Position'
import { parseSlots, type SlotTemplate } from '@core/RosterSlots'
import { findLineupUpgrades, PER_POSITION, upgradeThreshold, type LineupUpgrade } from '../LineupUpgrades'

interface League {
  template: SlotTemplate
  positions: Record<string, Position>
  values: Record<string, number>
  roster: string[]
  bench: string[]
  freeAgents: string[]
  openSpot?: boolean
}

const run = (l: League): LineupUpgrade[] =>
  findLineupUpgrades({
    currentStarterIDs: l.roster.filter((id) => !l.bench.includes(id)),
    rosterIDs: l.roster, dropIDs: l.bench, hasOpenSpot: l.openSpot ?? false,
    candidateIDs: l.freeAgents, template: l.template,
    positions: (id) => l.positions[id], valueOf: (id) => l.values[id], name: (id) => id,
  })

const BN = (n: number) => Array<string>(n).fill('BN')
const STANDARD_SLOTS = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF', ...BN(6)]

/** 12-team PPR, 1QB, K and DEF. Starting lineup is about 120 a week. */
function standard(scale = 1): League {
  const positions: Record<string, Position> = {}, values: Record<string, number> = {}
  const add = (id: string, p: Position, v: number) => { positions[id] = p; values[id] = v * scale }
  add('qb1', 'QB', 20); add('rb1', 'RB', 15); add('rb2', 'RB', 12); add('wr1', 'WR', 14); add('wr2', 'WR', 11)
  add('te1', 'TE', 8); add('wrFlex', 'WR', 10); add('k1', 'K', 8); add('def1', 'DEF', 7)
  add('benchRB', 'RB', 6); add('benchWR', 'WR', 5); add('benchQB', 'QB', 15)
  add('faQB', 'QB', 19); add('faK', 'K', 9)
  ;[14, 13.9, 13.8, 13.7].forEach((v, i) => add(`faRB${i}`, 'RB', v))
  return {
    template: parseSlots(STANDARD_SLOTS), positions, values,
    roster: ['qb1', 'rb1', 'rb2', 'wr1', 'wr2', 'te1', 'wrFlex', 'k1', 'def1', 'benchRB', 'benchWR', 'benchQB'],
    bench: ['benchRB', 'benchWR', 'benchQB'],
    freeAgents: ['faQB', 'faK', 'faRB0', 'faRB1', 'faRB2', 'faRB3'],
  }
}

describe('lineup upgrades', () => {
  it('standard league: suggests lineup fit, not raw points', () => {
    const ups = run(standard())
    expect(ups.length).toBeGreaterThan(0)
    expect(ups.some((u) => u.position === 'QB')).toBe(false)
    expect(ups.some((u) => u.position === 'K')).toBe(false)
    expect(ups[0]?.playerID).toBe('faRB0')
    expect(ups.filter((u) => u.position === 'RB').length).toBeLessThanOrEqual(PER_POSITION)
    expect(ups[0]?.replacesID).toBe('wrFlex')
    expect(ups[0]?.gain).toBe(4)
  })

  it('half-PPR scale gives the same shape of answer', () => {
    expect(run(standard(0.8)).map((u) => u.playerID)).toEqual(run(standard()).map((u) => u.playerID))
  })

  it('full roster names the weakest bench drop', () => {
    expect(run(standard())[0]?.dropID).toBe('benchWR')
  })

  it('open roster spot needs no drop', () => {
    expect(run({ ...standard(), openSpot: true })[0]?.dropID).toBeUndefined()
  })

  it('Superflex values a quarterback', () => {
    const l = standard()
    l.template = parseSlots(['QB', 'RB', 'WR', 'TE', 'SUPER_FLEX', ...BN(4)])
    l.roster = ['qb1', 'rb1', 'wr1', 'te1', 'wrFlex', 'benchRB', 'benchWR']
    l.bench = ['benchRB', 'benchWR']
    const ups = run(l)
    expect(ups[0]?.playerID).toBe('faQB')
    expect(ups[0]?.replacesID).toBe('wrFlex')
  })

  it('a league without K or DEF never suggests them', () => {
    const l = standard()
    l.template = parseSlots(['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', ...BN(6)])
    l.values.faK = 40
    l.positions.faDEF = 'DEF'; l.values.faDEF = 40
    l.freeAgents.push('faDEF')
    expect(run(l).some((u) => u.position === 'K' || u.position === 'DEF')).toBe(false)
  })

  it('IDP: only when he beats your defender', () => {
    const l = standard()
    l.template = parseSlots(['QB', 'RB', 'WR', 'TE', 'IDP_FLEX', ...BN(4)])
    l.positions.myLB = 'LB'; l.values.myLB = 8
    l.positions.faDL = 'DL'; l.values.faDL = 7
    l.positions.faLB = 'LB'; l.values.faLB = 11
    l.roster = ['qb1', 'rb1', 'wr1', 'te1', 'myLB', 'benchRB', 'benchWR']
    l.bench = ['benchRB', 'benchWR']
    l.freeAgents = ['faDL', 'faLB']
    const ups = run(l)
    expect(ups.map((u) => u.playerID)).toEqual(['faLB'])
    expect(ups[0]?.replacesID).toBe('myLB')
  })

  it('high-scoring league does not flood with kickers', () => {
    const positions: Record<string, Position> = {}, values: Record<string, number> = {}
    const add = (id: string, p: Position, v: number) => { positions[id] = p; values[id] = v }
    add('qb', 'QB', 30); add('sf', 'QB', 28); add('rb1', 'RB', 25); add('rb2', 'RB', 22); add('wr1', 'WR', 24); add('wr2', 'WR', 20)
    add('te', 'TE', 14); add('k', 'K', 24); add('def', 'DEF', 29); add('lb1', 'LB', 9); add('lb2', 'LB', 8); add('bn', 'RB', 5)
    ;[26, 25.4, 25.2, 25.1, 23.6].forEach((v, i) => add(`faK${i}`, 'K', v))
    add('faKbig', 'K', 30)
    const ups = run({
      template: parseSlots(['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'SUPER_FLEX', 'K', 'DEF', 'IDP_FLEX', 'IDP_FLEX', 'BN']),
      positions, values,
      roster: ['qb', 'sf', 'rb1', 'rb2', 'wr1', 'wr2', 'te', 'k', 'def', 'lb1', 'lb2', 'bn'], bench: ['bn'],
      freeAgents: ['faK0', 'faK1', 'faK2', 'faK3', 'faK4', 'faKbig'],
    })
    expect(ups.map((u) => u.playerID)).toEqual(['faKbig'])
    expect(ups[0]?.replacesID).toBe('k')
  })

  it('no more than three ways to replace the same starter, across positions', () => {
    const l = standard()
    l.template = parseSlots(['QB', 'RB', 'WR', 'TE', 'IDP_FLEX', ...BN(4)])
    l.positions.myLB = 'LB'; l.values.myLB = 4
    l.roster = ['qb1', 'rb1', 'wr1', 'te1', 'myLB', 'benchRB', 'benchWR']
    l.bench = ['benchRB', 'benchWR']
    l.freeAgents = []
    ;(['LB', 'LB', 'DB', 'DB', 'DL', 'DL'] as Position[]).forEach((p, i) => { l.positions[`fa${i}`] = p; l.values[`fa${i}`] = 12 - i * 0.5; l.freeAgents.push(`fa${i}`) })
    const ups = run(l)
    expect(ups.length).toBe(3)
    expect(ups.every((u) => u.replacesID === 'myLB')).toBe(true)
  })

  it('a lineup that beats the wire returns nothing', () => {
    expect(run({ ...standard(), freeAgents: ['faQB', 'faK'] })).toEqual([])
  })

  it('the threshold scales with the league', () => {
    expect(upgradeThreshold(10, 9)).toBe(0.5)
    expect(upgradeThreshold(120, 9)).toBeCloseTo(120 / 90, 9)
    // More slots don't raise the bar: same average starter, same bar.
    expect(upgradeThreshold(220, 11)).toBeCloseTo(upgradeThreshold(180, 9), 9)
  })
})
