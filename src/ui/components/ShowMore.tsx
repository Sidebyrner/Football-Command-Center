import { useState } from 'react'

/**
 * A long list shown a page at a time — the port of `ShowMoreButton`. Returns how
 * many rows to draw and a button for the next page; the count starts over when
 * `resetKey` changes (a new filter, search or sort).
 */
export function useShowMore(total: number, page: number, resetKey: unknown): { limit: number; more: React.ReactNode } {
  const [state, setState] = useState({ key: resetKey, limit: page })
  const limit = state.key === resetKey ? state.limit : page
  if (state.key !== resetKey) setState({ key: resetKey, limit: page })
  const remaining = total - limit
  const more = remaining > 0 ? (
    <button type="button" className="button show-more" onClick={() => setState({ key: resetKey, limit: limit + page })}>
      {`Show ${Math.min(page, remaining)} more`}
      <span className="t-meta muted">{` · ${Math.min(limit, total)} of ${total}`}</span>
    </button>
  ) : null
  return { limit, more }
}
