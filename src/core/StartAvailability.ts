/**
 * Whether a player can start this week — a port of FCApp `StartAvailability`.
 * Pure, so the playoff hub's server can apply the same rules the app does.
 */
import type { InjuryDesignation } from './InSeasonFiles'

export type StartAvailability =
  | { kind: 'clear' }
  | { kind: 'questionable' }
  | { kind: 'unavailable'; label: string }

/** Sleeper tags meaning very unlikely to play; shared with the readiness ring. */
export const UNAVAILABLE_TAGS: Readonly<Record<string, string>> = {
  OUT: 'Out', DOUBTFUL: 'Doubtful', IR: 'IR', PUP: 'PUP', 'PUP-R': 'PUP', 'PUP-P': 'PUP',
  NFI: 'NFI', 'NFI-R': 'NFI', 'NFI-A': 'NFI', SUS: 'Suspended', NA: 'Not active', COV: 'Illness list', DNR: 'Did not report',
}

export const blocksStart = (a: StartAvailability) => a.kind === 'unavailable'
export const startBadge = (a: StartAvailability) => (a.kind === 'clear' ? undefined : a.kind === 'questionable' ? 'Q' : a.label)

/** The most severe of Sleeper's tag, the official designation and an IR slot. */
export function evaluateStart(sleeperTag: string | undefined, designation: InjuryDesignation | undefined, onReserve: boolean, reserveLabel = 'On your IR'): StartAvailability {
  if (onReserve) return { kind: 'unavailable', label: reserveLabel }
  if (designation === 'Out') return { kind: 'unavailable', label: 'Out' }
  if (designation === 'Doubtful') return { kind: 'unavailable', label: 'Doubtful' }
  const tag = sleeperTag?.trim().toUpperCase()
  if (tag) {
    const label = Object.prototype.hasOwnProperty.call(UNAVAILABLE_TAGS, tag) ? UNAVAILABLE_TAGS[tag] : undefined
    if (label) return { kind: 'unavailable', label }
    if (tag === 'QUESTIONABLE') return { kind: 'questionable' }
  }
  return designation === 'Questionable' ? { kind: 'questionable' } : { kind: 'clear' }
}
