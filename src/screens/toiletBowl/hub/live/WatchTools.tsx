/**
 * The watch-party tools on a game: sound on or off, TV mode, and (in Chrome
 * on a computer) a pop-out scorebug that floats over other windows.
 */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { PictureInPicture2, Tv, Volume2, VolumeX } from 'lucide-react'
import type { BowlState, BowlWeek } from '@core/toiletBowl/api'
import type { BowlGame } from '@core/toiletBowl/games'
import { soundSupported, useSound } from './sound'
import { useLive } from './LiveLayer'
import { enterTv } from '../TvMode'
import { RollingScore } from '../Scorebug'
import { gameStatus, identity, statusText, useShellTheme, type HubRoute } from '../shared'

export function SoundToggle() {
  const [on, set] = useSound()
  if (!soundSupported()) return null
  return (
    <button type="button" className="hub-tool" aria-pressed={on} onClick={() => set(!on)}>
      {on ? <Volume2 size={16} aria-hidden /> : <VolumeX size={16} aria-hidden />}
      {on ? 'Sound on' : 'Sound off'}
    </button>
  )
}

type PipWindow = Window
const pipSupported = () => typeof window !== 'undefined' && 'documentPictureInPicture' in window

export function WatchTools({ state, data, game, go }: { state: BowlState; data: BowlWeek; game: BowlGame; go: (r: HubRoute) => void }) {
  const [pip, setPip] = useState<PipWindow>()
  const live = gameStatus(state, data, game) === 'live'
  const theme = useShellTheme()
  useEffect(() => () => pip?.close(), [pip])

  const popOut = async () => {
    if (pip) { pip.close(); return }
    const dpip = (window as unknown as { documentPictureInPicture: { requestWindow(o: { width: number; height: number }): Promise<PipWindow> } }).documentPictureInPicture
    const win = await dpip.requestWindow({ width: 360, height: 220 }).catch(() => undefined)
    if (!win) return
    // The page's styles and theme go with it.
    for (const sheet of [...document.styleSheets]) {
      try {
        const style = win.document.createElement('style')
        style.textContent = [...sheet.cssRules].map((r) => r.cssText).join('\n')
        win.document.head.appendChild(style)
      } catch {
        if (sheet.href) {
          const link = win.document.createElement('link')
          link.rel = 'stylesheet'
          link.href = sheet.href
          win.document.head.appendChild(link)
        }
      }
    }
    for (const attr of [...document.documentElement.attributes]) win.document.documentElement.setAttribute(attr.name, attr.value)
    win.document.body.style.margin = '0'
    win.document.title = game.name
    win.addEventListener('pagehide', () => setPip(undefined))
    setPip(win)
  }

  if (game.teams.length !== 2) return null
  return (
    <div className="hub-watch-tools" role="group" aria-label="Watch">
      {live && <SoundToggle />}
      <button type="button" className="hub-tool" onClick={() => enterTv(go, game.id)}><Tv size={16} aria-hidden /> TV mode</button>
      {live && pipSupported() && (
        <button type="button" className="hub-tool" aria-pressed={Boolean(pip)} onClick={() => void popOut()}>
          <PictureInPicture2 size={16} aria-hidden /> {pip ? 'Close pop-out' : 'Pop out'}
        </button>
      )}
      {pip && createPortal(
        // The app's theme lives on its shell, so the window gets one of its own.
        <div className="fcc hub-pop-root" data-theme={theme}>
          <div className="bowl"><PopScorebug state={state} data={data} game={game} /></div>
        </div>,
        pip.document.body,
      )}
    </div>
  )
}

/** The floating window: both scores, the status, and the last big play. */
function PopScorebug({ state, data, game }: { state: BowlState; data: BowlWeek; game: BowlGame }) {
  const { feed } = useLive()
  const last = feed(game).find((m) => m.size === 'big') ?? feed(game)[0]
  const lead = game.winner ?? game.leader
  return (
    <div className={`hub-pop hub-${identity(game.kind)}`}>
      <p className="hub-pop-name">{game.name}</p>
      <div className="hub-pop-sides">
        {game.teams.map((r) => (
          <div key={r} className={`hub-pop-side${lead !== undefined && lead !== r ? ' hub-trail' : ''}`}>
            <span className="hub-pop-team">{state.teams[r]?.name ?? `Team ${r}`}</span>
            <RollingScore value={game.score[r]} digits={2} from={0} className="hub-pop-score" />
          </div>
        ))}
      </div>
      <p className="hub-pop-status"><span className={`hub-status hub-status-${gameStatus(state, data, game)}`}>{statusText(state, data, game)}</span></p>
      {last && <p className="hub-pop-last">{last.title}{last.detail ? ` · ${last.detail}` : ''}</p>}
    </div>
  )
}
