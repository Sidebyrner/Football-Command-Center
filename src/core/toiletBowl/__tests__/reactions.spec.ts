import { describe, expect, it } from 'vitest'
import { addReaction, isGameID, isReactionKind, reactionsSince, REACTIONS_KEPT, REACTIONS_PER_HOUR, type ReactionRecord } from '../reactions'

const send = (rec: ReactionRecord | undefined, at: number, rosterID = 7) => addReaction(rec, { at, rosterID, kind: 'plunger', target: 4 })

describe('reactions', () => {
  it('keeps who sent what, at whom, and when', () => {
    const r = send(undefined, 1000)
    expect(r.ok && r.reaction).toMatchObject({ at: 1000, rosterID: 7, kind: 'plunger', target: 4 })
    expect(r.ok && r.record.items).toHaveLength(1)
  })

  it('allows one every three seconds per team', () => {
    const first = send(undefined, 0)
    if (!first.ok) throw new Error('first refused')
    const tooSoon = send(first.record, 2000)
    expect(tooSoon).toMatchObject({ ok: false, retryAfter: 1000 })
    expect(send(first.record, 3000).ok).toBe(true)
    // Another team isn't held up.
    expect(send(first.record, 1000, 4).ok).toBe(true)
  })

  it('allows forty an hour per team', () => {
    let rec: ReactionRecord | undefined
    for (let i = 0; i < REACTIONS_PER_HOUR; i++) {
      const r = send(rec, i * 10_000)
      if (!r.ok) throw new Error(`refused at ${i}`)
      rec = r.record
    }
    const over = send(rec, REACTIONS_PER_HOUR * 10_000)
    expect(over.ok).toBe(false)
    // An hour after the first, one more is fine.
    expect(send(rec, 3_600_000 + 1).ok).toBe(true)
  })

  it('keeps only the newest', () => {
    let rec: ReactionRecord | undefined
    for (let i = 0; i < REACTIONS_KEPT + 5; i++) {
      const r = send(rec, i * 4000, 100 + (i % 60))
      if (!r.ok) throw new Error('refused')
      rec = r.record
    }
    expect(rec!.items).toHaveLength(REACTIONS_KEPT)
    expect(reactionsSince(rec, (REACTIONS_KEPT + 2) * 4000).map((x) => x.at)).toEqual([(REACTIONS_KEPT + 3) * 4000, (REACTIONS_KEPT + 4) * 4000])
  })

  it('accepts only the presets and real-looking game ids', () => {
    expect(isReactionKind('fire')).toBe(true)
    expect(isReactionKind('<script>')).toBe(false)
    expect(isGameID('15-toilet')).toBe(true)
    expect(isGameID('17-championship-6')).toBe(true)
    expect(isGameID('../config')).toBe(false)
  })
})
