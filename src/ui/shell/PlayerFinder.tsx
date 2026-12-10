/**
 * ⌘K (Ctrl+K off the Mac): find any player in the league and open his Player
 * Card. A search box over a short ranked list — arrow keys move, Return opens,
 * Escape closes — built on the app's own `Sheet`, so focus, Tab and scrolling
 * behave like every other sheet.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { useApp, useModel } from '@ui/app/AppContext'
import { Sheet } from '@ui/components/Sheet'
import { PlayerAvatar, PositionChip } from '@ui/components/Player'
import { playerLookupMatches } from '@models/workspaces/PlayerLookup'
import { availabilityLabel } from '@models/league/LeagueContext'
import { playerPosition } from '@data/playerIndex'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
export const finderShortcut = isMac ? '⌘K' : 'Ctrl+K'

/** Opens the finder on ⌘K / Ctrl+K from anywhere in the app. */
export function usePlayerFinderShortcut(open: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.defaultPrevented) return
      if (e.key.toLowerCase() === 'k') { e.preventDefault(); open() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
}

export function PlayerFinder({ onClose }: { onClose: () => void }) {
  const { services, openPlayerCard } = useApp()
  const context = useModel(services.dashboard).context
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listID = useId()
  const titleID = useId()

  const matches = useMemo(
    () => (context ? playerLookupMatches(query, context, [], 8) : []),
    [query, context],
  )
  // A new search starts back at the top result.
  const [lastQuery, setLastQuery] = useState(query)
  if (lastQuery !== query) { setLastQuery(query); setActive(0) }

  const open = (index: number) => {
    const player = matches[index]
    if (!player || !context) return
    onClose()
    openPlayerCard(player.id, context)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' && matches.length) { e.preventDefault(); setActive((i) => (i + 1) % matches.length) }
    else if (e.key === 'ArrowUp' && matches.length) { e.preventDefault(); setActive((i) => (i - 1 + matches.length) % matches.length) }
    else if (e.key === 'Enter') { e.preventDefault(); open(active) }
  }

  // The sheet focuses itself on open; then hand focus to the search box.
  useEffect(() => {
    const frame = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])

  const optionID = (index: number) => `${listID}-${index}`

  return (
    <Sheet onClose={onClose} labelledBy={titleID} className="finder">
      <h2 id={titleID} className="t-headline finder-title">Find a player</h2>
      <div className="finder-field">
        <Search size={16} aria-hidden />
        <input
          ref={inputRef}
          type="search"
          className="finder-input"
          placeholder={context ? 'Name or team' : 'Loading your league…'}
          disabled={!context}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded={matches.length > 0}
          aria-controls={listID}
          aria-activedescendant={matches.length ? optionID(active) : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      <ul id={listID} role="listbox" aria-label="Players" className="finder-list">
        {matches.map((player, index) => {
          const position = playerPosition(player)
          const where = [player.team, context ? availabilityLabel(context.availabilityOf(player.id)) : undefined]
            .filter(Boolean).join(' · ')
          return (
            <li
              key={player.id}
              id={optionID(index)}
              role="option"
              aria-selected={index === active}
              className="finder-option"
              onMouseMove={() => setActive(index)}
              onClick={() => open(index)}
            >
              <PlayerAvatar sleeperID={player.id} name={player.name} position={position} size={28} />
              <span className="finder-name">{player.name}</span>
              <PositionChip position={position} />
              <span className="t-meta finder-where">{where}</span>
            </li>
          )
        })}
      </ul>
      <p className="t-meta finder-hint" aria-live="polite">
        {!query.trim()
          ? 'Any player — yours, a rival’s or a free agent. ↑↓ to move, Return to open.'
          : matches.length ? `${matches.length} match${matches.length === 1 ? '' : 'es'}` : `Nobody matches “${query.trim()}”.`}
      </p>
    </Sheet>
  )
}
