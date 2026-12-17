/**
 * My team: the signed-in manager's lineup as a depth chart. Each slot is a
 * row with its starter's matchup and number; tapping one opens that slot's
 * options, ranked by what they'd add. The header keeps the projected total
 * rolling as the draft changes, with Set best lineup, Undo and Save. Nothing
 * moves without the page saying so.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, Lock, Sparkles, X } from 'lucide-react'
import type { BowlState, BowlWeek } from '@core/toiletBowl/api'
import type { BowlGame } from '@core/toiletBowl/games'
import {
  bestLineup, placeInSlot, projectedTotal, slotOptions, unavailable, type LineupInputs, type SlotOption,
} from '@core/toiletBowl/bestLineup'
import { checkLineup, isLocked, playerKickoff, slotLabel, type BowlPlayer, type Lineup } from '@core/toiletBowl/rules'
import { StatusLabel } from '@ui/components/Screen'
import { bowlAPI, BowlError } from '../bowlClient'
import { MatchupPanel } from './MatchupPanel'
import { FaceoffBoard } from './FaceoffBoard'
import { PlayerRow, spokenRow } from './PlayerRow'
import { RollingScore } from './Scorebug'
import { SleeperLink } from './TeamCopy'
import { formatKickoff, formatKickoffTime, useHubNow, type HubRoute } from './shared'
import '../../players/sheet.css'

/** "A, B and C". */
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n).toFixed(1)}`
const errorText = (e: unknown) => (e instanceof BowlError || e instanceof Error ? e.message : String(e))

export function MyTeam({ state, data, rosterID, projections, onSaved, go }: {
  state: BowlState
  data: BowlWeek
  rosterID: number
  projections?: Record<string, number>
  onSaved: () => Promise<void>
  go: (r: HubRoute) => void
}) {
  const now = useHubNow(state.now)
  const entry = data.lineups[rosterID]
  const team = state.teams[rosterID]?.name ?? `Team ${rosterID}`
  const game = data.games.find((g) => g.teams.includes(rosterID))

  if (!entry) {
    return (
      <section className="hub-myteam" aria-labelledby="hub-team-title">
        <h3 id="hub-team-title" className="hub-h2">{team}</h3>
        <div className="hub-team-reason">
          <p className="t-body hub-empty">
            {data.byes.includes(rosterID)
              ? `You have a bye in week ${data.week}. Pick another week above.`
              : `You don’t have a game in week ${data.week}. Pick another week above.`}
          </p>
          {state.yourCopy && !state.yourCopy.hubRun && <SleeperLink leagueID={state.leagueID} />}
        </div>
      </section>
    )
  }
  const canEdit = entry.editable && !data.stampedAt && !entry.sleeperGame
  const reason = data.stampedAt ? `Week ${data.week} is final.`
    : entry.sleeperGame ? `You play ${entry.sleeperGame} in Sleeper this week. Set that lineup in Sleeper; the hub follows it.`
    : !entry.editable ? `Week ${data.week} lineups are set in Sleeper.`
    : undefined
  return (
    <Editor
      key={`${data.week}-${rosterID}`}
      state={state} data={data} rosterID={rosterID} team={team} game={game}
      projections={projections} now={now} canEdit={canEdit} reason={reason} onSaved={onSaved} go={go}
    />
  )
}

function Editor({ state, data, rosterID, team, game, projections, now, canEdit, reason, onSaved, go }: {
  state: BowlState
  data: BowlWeek
  rosterID: number
  team: string
  game?: BowlGame
  projections?: Record<string, number>
  now: number
  canEdit: boolean
  reason?: string
  onSaved: () => Promise<void>
  go: (r: HubRoute) => void
}) {
  const saved = data.lineups[rosterID]!.lineup
  const savedKey = saved.join(',')
  const [draft, setDraft] = useState<Lineup>(saved)
  const [history, setHistory] = useState<Lineup[]>([])
  const [note, setNote] = useState<string>()
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [saving, setSaving] = useState(false)
  const [open, setOpen] = useState<number>()
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([])
  // A fresh copy from the server (after a save, or from another device) replaces the draft.
  useEffect(() => { setDraft(saved); setHistory([]); setNote(undefined) }, [savedKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const roster = data.rosters[rosterID] ?? state.rosters[rosterID] ?? []
  const byID = useMemo(() => new Map(roster.map((p) => [p.id, p])), [roster])
  const x: LineupInputs = { slots: state.slots, roster, draft, projections, injuries: data.injuries, points: data.points, kickoffs: data.kickoffs, now }
  const total = projectedTotal(draft, x)
  const savedTotal = projectedTotal(saved, { ...x, draft: saved })
  const best = canEdit && projections ? bestLineup(x) : undefined
  const dirty = draft.some((id, i) => id !== (saved[i] ?? null))

  const change = (next: Lineup, why?: string) => {
    setHistory((h) => [...h, draft])
    setDraft(next)
    setNote(why)
    setMessage(undefined)
  }
  const undo = () => {
    const prev = history[history.length - 1]
    if (!prev) return
    setHistory((h) => h.slice(0, -1))
    setDraft(prev)
    setNote(undefined)
    setMessage(undefined)
  }
  const choose = (slot: number, id: string | null) => {
    const r = placeInSlot(draft, slot, id, state.slots, roster)
    const out = r.benched ? byID.get(r.benched.id) : undefined
    const from = r.benched ? draft.indexOf(id ?? '') : -1
    change(r.lineup, out && from >= 0 ? `${out.name} went to the bench: he can’t play ${slotLabel(state.slots[from]!)}. Undo puts him back.` : undefined)
    setOpen(undefined)
    rowRefs.current[slot]?.focus()
  }
  const setBest = () => {
    if (!best || best.moves.length === 0) return
    const names = (ids: (string | null)[]) => list(ids.filter((id): id is string => Boolean(id)).map((id) => byID.get(id)?.name ?? id))
    const ins = best.lineup.filter((id) => id && !draft.includes(id))
    const outs = draft.filter((id) => id && !best.lineup.includes(id))
    const moved = best.lineup.flatMap((id, i) => (id && draft.includes(id) && draft[i] !== id ? [`${byID.get(id)?.name ?? id} to ${slotLabel(state.slots[i]!)}`] : []))
    const parts = [
      ins.length ? `starting ${names(ins)}` : '',
      outs.length ? `benching ${names(outs)}` : '',
      moved.length ? `moving ${list(moved)}` : '',
    ].filter(Boolean)
    change(best.lineup, `Best lineup set, ${signed(best.gain)}: ${parts.join('; ')}. Undo takes it back.`)
  }
  const save = async () => {
    const check = checkLineup({ slots: state.slots, next: draft, previous: saved, roster, kickoffs: data.kickoffs, now })
    if (!check.ok) { setMessage({ ok: false, text: check.error }); return }
    setSaving(true)
    setMessage(undefined)
    try {
      await bowlAPI.saveLineup(data.week, draft)
      setMessage({ ok: true, text: 'Lineup saved.' })
      await onSaved()
    } catch (e) {
      setMessage({ ok: false, text: errorText(e) })
    } finally {
      setSaving(false)
    }
  }

  const bench = roster.filter((p) => !draft.includes(p.id))
    .sort((a, b) => (projections?.[b.id] ?? -1) - (projections?.[a.id] ?? -1) || a.name.localeCompare(b.name))
  const live = bench.filter((p) => !unavailable(p, x))
  const done = bench.filter((p) => unavailable(p, x))
  const gain = best && best.gain >= 0.1 && best.moves.length > 0 ? best.gain : undefined
  const slotLocked = (i: number) => {
    const id = draft[i]
    return Boolean((id && isLocked(byID.get(id), data.kickoffs, now)) || (saved[i] ? isLocked(byID.get(saved[i]!), data.kickoffs, now) : false))
  }
  // With an opponent, both lineups face each other, yours on the left.
  const them = game && game.teams.length === 2 ? game.teams.find((r) => r !== rosterID) : undefined

  return (
    <div className="hub-team-wrap">
    <div className="hub-team-cols">
      <section className="hub-myteam" aria-labelledby="hub-team-title">
        <header className="card hub-team-head">
          <div className="hub-team-id">
            <h3 id="hub-team-title" className="hub-h2">{team}</h3>
          </div>
          <div className="hub-team-total">
            <RollingScore value={total.total} digits={1} from={savedTotal.total} className={`hub-team-num${projections ? '' : ' hub-proj'}`} />
            <span className="hub-team-total-label">
              {projections ? 'Projected' : 'Points so far'}
              {dirty && Math.abs(total.total - savedTotal.total) >= 0.05 && <b className={total.total > savedTotal.total ? 'hub-up' : 'hub-down'}> {signed(total.total - savedTotal.total)} vs saved</b>}
            </span>
            <span className="sr-only" aria-live="polite">{projections ? `Projected ${total.total.toFixed(1)} points` : `${total.total.toFixed(1)} points so far`}</span>
          </div>
          <p className="hub-team-sub">{lockLine(data, roster, now)}</p>
          {canEdit ? (
            <div className="hub-team-actions">
              <button type="button" className={`button${gain ? ' primary' : ''}`} disabled={!gain} onClick={setBest}>
                <Sparkles size={15} aria-hidden /> {gain ? <>Set best lineup <span className="hub-gain">{signed(gain)}</span></> : best ? 'Best lineup set' : 'Set best lineup'}
              </button>
              <button type="button" className="button" disabled={history.length === 0} onClick={undo}>Undo</button>
              <button type="button" className={`button${dirty ? ' primary' : ''}`} disabled={!dirty || saving} onClick={() => void save()}>
                {saving ? 'Saving…' : dirty ? 'Save lineup' : 'Saved'}
              </button>
            </div>
          ) : reason && (
            <div className="hub-team-reason">
              <p className="t-body">{reason}</p>
              {!data.stampedAt && <SleeperLink leagueID={state.leagueID} />}
            </div>
          )}
          {!projections && canEdit && <p className="t-meta muted hub-team-fine">Projections aren’t in yet, so Set best lineup waits for them.</p>}
          {total.missing > 0 && projections && <p className="t-meta muted hub-team-fine">{total.missing === 1 ? 'One starter has' : `${total.missing} starters have`} no projection, so the total leaves them out.</p>}
          {best && best.uncovered.length > 0 && (
            <p className="t-meta hub-team-warn">
              {best.uncovered.map((u) => `${byID.get(u.id)?.name ?? u.id} (${u.why === 'bye' ? 'on bye' : data.injuries?.[u.id]?.badge ?? 'out'})`).join(', ')}
              {best.uncovered.length === 1 ? ' won’t score, and nobody on your bench can take his slot.' : ' won’t score, and nobody on your bench can take their slots.'}
            </p>
          )}
          {note && <p className="t-meta hub-team-note" role="status">{note}</p>}
          {message && (message.ok
            ? <StatusLabel tone="start">{message.text}</StatusLabel>
            : <p className="t-body hub-team-error" role="alert">{message.text}</p>)}
        </header>

        {them === undefined && <ol className="card hub-board" aria-label="Starters">
          {state.slots.map((slot, i) => {
            const id = draft[i] ?? null
            const p = id ? byID.get(id) : undefined
            const locked = (p && isLocked(p, data.kickoffs, now)) || (saved[i] ? isLocked(byID.get(saved[i]!), data.kickoffs, now) : false)
            const row = <PlayerRow slot={slot} id={id} player={p} data={data} now={now} projections={projections} settle
              trailing={canEdit ? (locked ? <Lock size={16} className="hub-row-go" aria-hidden /> : <ChevronRight size={18} className="hub-row-go" aria-hidden />) : undefined} />
            return (
              <li key={i} className="hub-board-slot">
                {canEdit && !locked ? (
                  <button ref={(el) => { rowRefs.current[i] = el }} type="button" className="hub-board-btn" onClick={() => setOpen(i)}
                    aria-haspopup="dialog" aria-label={`${slotLabel(slot)}: ${spokenRow(id, p, data, now, projections)}. Change starter`}>
                    {row}
                  </button>
                ) : <div className="hub-board-btn hub-board-static">{row}</div>}
              </li>
            )
          })}
        </ol>}

        {them === undefined && bench.length > 0 && (
          <section className="card hub-bench" aria-labelledby="hub-bench-title">
            <h4 id="hub-bench-title" className="hub-bench-title">Bench</h4>
            {live.length > 0 && <BenchGroup title="Can still play this week" players={live} data={data} now={now} projections={projections} />}
            {done.length > 0 && <BenchGroup title="Done for the week: kicked off, on bye or out" players={done} data={data} now={now} projections={projections} />}
          </section>
        )}
      </section>

      <MatchupPanel state={state} data={data} rosterID={rosterID} draft={draft} game={game} projections={projections} now={now} go={go} />

      {them !== undefined && (
        <section className="card hub-panel hub-team-faceoff" aria-labelledby="hub-fo-title">
          <h3 id="hub-fo-title" className="hub-h2">Player by player</h3>
          <p className="t-meta muted hub-fo-key">
            {canEdit ? 'Tap one of your players to change him. ' : ''}Each starter faces the one he’s up against; the bar marks who’s ahead in that slot.
          </p>
          <FaceoffBoard
            slots={state.slots} data={data} now={now} projections={projections}
            caption={`Your starters against ${state.teams[them]?.name ?? 'your opponent'}’s, slot by slot`}
            sides={[
              {
                rosterID, name: 'You', lineup: draft, roster,
                edit: canEdit ? { open: setOpen, locked: slotLocked, ref: (i, el) => { rowRefs.current[i] = el } } : undefined,
              },
              {
                rosterID: them, name: state.teams[them]?.name ?? `Team ${them}`,
                lineup: data.lineups[them]?.lineup ?? state.slots.map(() => null),
                roster: data.rosters[them] ?? state.rosters[them] ?? [],
              },
            ]}
          />
        </section>
      )}

      {open !== undefined && (
        <SlotSheet
          slot={open} x={x} title={`${slotLabel(state.slots[open]!)}: pick a starter`}
          current={draft[open] ?? null} data={data} projections={projections} now={now}
          onPick={(id) => choose(open, id)}
          onClose={() => { const at = open; setOpen(undefined); rowRefs.current[at]?.focus() }}
        />
      )}
    </div>
    </div>
  )
}

/** Where the week's locks stand, in a line. */
function lockLine(data: BowlWeek, roster: readonly BowlPlayer[], now: number): string {
  if (data.stampedAt) return `Week ${data.week}, final.`
  if (data.firstKickoff !== undefined && now < data.firstKickoff) return `Lineups lock player by player from ${formatKickoff(data.firstKickoff)}.`
  const next = roster.map((p) => playerKickoff(p, data.kickoffs)).filter((k): k is number => k !== undefined && k > now)
  if (next.length === 0) return `Week ${data.week}: every game has kicked off.`
  return `Week ${data.week} is under way. Your next kickoff: ${formatKickoffTime(Math.min(...next))}.`
}

function BenchGroup({ title, players, data, now, projections }: { title: string; players: BowlPlayer[]; data: BowlWeek; now: number; projections?: Record<string, number> }) {
  return (
    <div className="hub-bench-group">
      <h5 className="hub-bench-sub">{title}</h5>
      <ul className="hub-bench-list">
        {players.map((p) => <li key={p.id}><PlayerRow id={p.id} player={p} data={data} now={now} projections={projections} /></li>)}
      </ul>
    </div>
  )
}

/** A slot's options, ranked, in a sheet that keeps focus until it's closed. */
function SlotSheet({ slot, x, title, current, data, projections, now, onPick, onClose }: {
  slot: number
  x: LineupInputs
  title: string
  current: string | null
  data: BowlWeek
  projections?: Record<string, number>
  now: number
  onPick: (id: string | null) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const options = slotOptions(slot, x)
  const byID = new Map(x.roster.map((p) => [p.id, p]))
  const currentName = current ? byID.get(current)?.name ?? current : undefined

  useEffect(() => {
    const el = dialog.current
    el?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close.current(); return }
      if (e.key !== 'Tab' || !el) return
      const f = [...el.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')]
      if (f.length === 0) return
      const first = f[0]!
      const last = f[f.length - 1]!
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = overflow }
  }, [])

  const optionNote = (o: SlotOption): ReactNode => {
    if (o.blocked) return <span className="hub-opt-blocked">{o.blocked}</span>
    const parts: ReactNode[] = []
    if (o.warning) parts.push(<span key="w" className="hub-opt-warn">{o.warning}</span>)
    else if (o.delta !== undefined) parts.push(<span key="d" className={o.delta > 0.05 ? 'hub-up' : o.delta < -0.05 ? 'hub-down' : undefined}>{signed(o.delta)} {currentName ? `vs ${currentName}` : 'into an empty slot'}</span>)
    else parts.push(<span key="n">No projection</span>)
    if (o.holds !== undefined) parts.push(<span key="h"> · starts at {slotLabel(x.slots[o.holds]!)} now; they’d swap</span>)
    return <>{parts}</>
  }

  return (
    <div className="sheet-scrim hub-sheet-scrim" onClick={onClose}>
      <div ref={dialog} className="sheet bowl hub-sheet" role="dialog" aria-modal="true" aria-labelledby="hub-sheet-title" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="button sheet-close hub-sheet-close" onClick={onClose} aria-label="Close"><X size={18} aria-hidden /></button>
        <header>
          <h3 id="hub-sheet-title" className="hub-h2">{title}</h3>
          <p className="t-meta muted hub-sheet-lede">Best first, by what each would add over {currentName ?? 'an empty slot'}. Players who can’t come in are listed last, with the reason.</p>
        </header>
        {current && (
          <div className="hub-sheet-current">
            <span className="hub-sheet-label">Starting now</span>
            <PlayerRow id={current} player={byID.get(current)} data={data} now={now} projections={projections} />
          </div>
        )}
        <ul className="hub-sheet-list" aria-label="Options">
          {options.map((o, i) => {
            const blocked = Boolean(o.blocked)
            const label = `${o.player.name}. ${blocked ? o.blocked : o.warning ?? (o.delta !== undefined ? `${signed(o.delta)} points` : 'No projection')}${o.holds !== undefined ? `. Starts at ${slotLabel(x.slots[o.holds]!)} now; they’d swap` : ''}`
            return (
              <li key={o.player.id}>
                <button type="button" className={`hub-opt${blocked ? ' hub-opt-off' : ''}`} aria-disabled={blocked || undefined}
                  aria-label={label} data-autofocus={i === 0 ? true : undefined}
                  onClick={() => { if (!blocked) onPick(o.player.id) }}>
                  <PlayerRow id={o.player.id} player={o.player} data={data} now={now} projections={projections} note={optionNote(o)} />
                </button>
              </li>
            )
          })}
          {current && (
            <li>
              <button type="button" className="hub-opt hub-opt-clear" onClick={() => onPick(null)}>
                Leave {slotLabel(x.slots[slot]!)} empty <span className="muted">(scores nothing)</span>
              </button>
            </li>
          )}
        </ul>
      </div>
    </div>
  )
}
