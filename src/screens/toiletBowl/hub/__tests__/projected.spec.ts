import { describe, expect, it } from 'vitest'
import type { BowlWeek } from '@core/toiletBowl/api'
import type { BowlGame } from '@core/toiletBowl/games'
import { projectedScores } from '../shared'

const game = (over: Partial<BowlGame> = {}) => ({ id: '15-wildcard-1', week: 15, kind: 'wildcard', teams: [5, 6], score: { 5: 0, 6: 0 }, totals: { 5: 0, 6: 0 }, ...over }) as unknown as BowlGame
const week = (lineups: Record<number, (string | null)[]>) => ({ lineups: Object.fromEntries(Object.entries(lineups).map(([r, l]) => [r, { lineup: l }])) }) as unknown as BowlWeek
const points = { a: 20.25, b: 10, c: 31.5, d: 0.4 }

describe('projectedScores', () => {
  it('adds up the projections of the starters in each lineup', () => {
    expect(projectedScores(game(), week({ 5: ['a', 'b', null], 6: ['c', 'd', 'unknown'] }), points)).toEqual({ 5: 30.3, 6: 31.9 })
  })

  it('has nothing to show without projections or a lineup', () => {
    expect(projectedScores(game(), week({ 5: ['a'], 6: ['c'] }), undefined)).toBeUndefined()
    expect(projectedScores(game(), week({ 5: ['a'], 6: [null] }), points)).toBeUndefined()
    expect(projectedScores(game({ teams: [5] }), week({ 5: ['a'] }), points)).toBeUndefined()
  })

  it('adds the Toilet Bowl’s banked legs once they’re in, and waits while one is still to play', () => {
    const lineups = week({ 7: ['a'], 4: ['c'] })
    const leg2 = { week: 16, kind: 'toilet', teams: [7, 4], score: { 7: 150, 4: 140 }, totals: { 7: 0, 4: 0 }, leg: { of: 3, index: 2 } }
    expect(projectedScores(game({ ...leg2, legs: [{ week: 15, totals: { 7: 150, 4: 140 }, final: true }] } as never), lineups, points)).toEqual({ 7: 170.3, 4: 171.5 })
    expect(projectedScores(game({ ...leg2, legs: [] } as never), lineups, points)).toBeUndefined()
  })
})
