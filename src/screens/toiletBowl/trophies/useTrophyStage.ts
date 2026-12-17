/**
 * Puts the trophy stage in an element. three.js loads here, with `import()`,
 * so it never lands in the main bundle. Until the first frame is drawn (and
 * for good when WebGL isn't there or the context is lost) the status says to
 * show the still.
 */
import { useEffect, useRef, useState, type RefObject } from 'react'
import type { TrophyID } from './catalog'
import type { TrophyStage } from './Stage'

export type StageStatus = 'loading' | 'ready' | 'still'

export function useTrophyStage(
  host: RefObject<HTMLElement | null>,
  { id, decided, engraving, reducedMotion }: { id: TrophyID; decided: boolean; engraving: string[]; reducedMotion: boolean },
): { status: StageStatus; stage: RefObject<TrophyStage | null> } {
  const stage = useRef<TrophyStage | null>(null)
  const [status, setStatus] = useState<StageStatus>('loading')
  const [loaded, setLoaded] = useState(false)
  const reducedAtStart = useRef(reducedMotion)

  useEffect(() => {
    const el = host.current
    if (!el) return
    let cancelled = false
    // No WebGL 2, no download: the still stands in.
    if (!webgl2()) { setStatus('still'); return }
    import('./Stage')
      .then(({ TrophyStage }) => {
        if (cancelled) return
        stage.current = new TrophyStage(el, { reducedMotion: reducedAtStart.current, onLost: () => setStatus('still') })
        setLoaded(true)
      })
      .catch(() => { if (!cancelled) setStatus('still') })
    return () => {
      cancelled = true
      stage.current?.dispose()
      stage.current = null
      setLoaded(false)
    }
  }, [host])

  const lines = engraving.join('\n')
  useEffect(() => {
    const s = stage.current
    if (!loaded || !s) return
    let live = true
    void s.show(id, { decided, engraving: lines.split('\n') }).then(() => {
      if (live && stage.current === s) setStatus((now) => (now === 'still' ? now : 'ready'))
    })
    return () => { live = false }
  }, [loaded, id, decided, lines])

  useEffect(() => {
    stage.current?.setReducedMotion(reducedMotion)
  }, [reducedMotion, loaded])

  return { status, stage }
}

/** WebGL 2, which three needs; the test context is let go at once. */
function webgl2(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return Boolean(gl)
  } catch {
    return false
  }
}
