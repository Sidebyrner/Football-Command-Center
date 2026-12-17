/**
 * Reactions everyone watching a game sees: preset only, no typed text. A
 * signed-in manager sends one; the server keeps the newest per game and
 * limits each team to one every few seconds and a few dozen an hour. What's
 * stored is only the team, the reaction, the target side and the time.
 */

export const REACTION_KINDS = ['plunger', 'roll', 'fire', 'ice', 'laugh', 'salute'] as const
export type ReactionKind = (typeof REACTION_KINDS)[number]

export const REACTION_FACE: Record<ReactionKind, { emoji: string; label: string }> = {
  plunger: { emoji: '🪠', label: 'Plunger throw' },
  roll: { emoji: '🧻', label: 'Toilet roll' },
  fire: { emoji: '🔥', label: 'On fire' },
  ice: { emoji: '🧊', label: 'Ice cold' },
  laugh: { emoji: '😂', label: 'Laughing' },
  salute: { emoji: '🫡', label: 'Salute' },
}

export interface Reaction {
  id: string
  at: number
  /** The team that sent it. */
  rosterID: number
  kind: ReactionKind
  /** The side it's aimed at: one of the game's teams. */
  target: number
}

export interface ReactionRecord {
  items: Reaction[]
  /** Each team's recent sends, for the limits. */
  sent: Record<number, number[]>
}

/** Newest kept per game. */
export const REACTIONS_KEPT = 200
/** One every 3 seconds, 40 an hour, per team. */
export const REACTION_GAP_MS = 3_000
export const REACTIONS_PER_HOUR = 40
const HOUR = 3_600_000

export const isReactionKind = (k: unknown): k is ReactionKind => typeof k === 'string' && (REACTION_KINDS as readonly string[]).includes(k)

/** Game ids as the hub makes them ("15-toilet", "17-championship-6"). */
export const isGameID = (id: unknown): id is string => typeof id === 'string' && /^\d{1,2}-[a-z0-9-]{1,40}$/.test(id)

export type ReactionResult =
  | { ok: true; record: ReactionRecord; reaction: Reaction }
  | { ok: false; retryAfter: number; error: string }

/** Add a reaction if the team is within its limits. */
export function addReaction(record: ReactionRecord | null | undefined, r: Omit<Reaction, 'id'>): ReactionResult {
  const items = record?.items ?? []
  const recent = (record?.sent[r.rosterID] ?? []).filter((t) => r.at - t < HOUR)
  const last = recent[recent.length - 1]
  if (last !== undefined && r.at - last < REACTION_GAP_MS) {
    return { ok: false, retryAfter: REACTION_GAP_MS - (r.at - last), error: 'Easy: one reaction every few seconds.' }
  }
  if (recent.length >= REACTIONS_PER_HOUR) {
    return { ok: false, retryAfter: HOUR - (r.at - recent[0]!), error: 'That’s the most reactions for this hour.' }
  }
  const reaction: Reaction = { ...r, id: `${r.at.toString(36)}-${r.rosterID}-${items.length % 1000}` }
  const sent = { ...(record?.sent ?? {}), [r.rosterID]: [...recent, r.at] }
  return { ok: true, reaction, record: { items: [...items, reaction].slice(-REACTIONS_KEPT), sent } }
}

/** Reactions after `since`, oldest first. */
export const reactionsSince = (record: ReactionRecord | null | undefined, since: number): Reaction[] =>
  (record?.items ?? []).filter((x) => x.at > since)
