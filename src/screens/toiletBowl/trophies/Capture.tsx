/**
 * Dev only: renders each trophy in a fixed pose and saves it as a WebP still
 * in public/trophies/, through the dev server (scripts/devTrophyStills.mjs).
 * Open /tools/toilet-bowl?trophy-capture#trophies under `npm run dev`.
 * Never part of a production build.
 */
import { useRef, useState } from 'react'
import { TROPHIES } from './catalog'
import type { TrophyStage } from './Stage'

const SIZE = 640

export default function Capture() {
  const host = useRef<HTMLDivElement>(null)
  const [log, setLog] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const run = async () => {
    if (!host.current) return
    setBusy(true)
    setLog([])
    const { TrophyStage } = await import('./Stage')
    const stage: TrophyStage = new TrophyStage(host.current, { reducedMotion: true, capture: true })
    try {
      for (const t of TROPHIES) {
        await stage.show(t.id, { decided: true, engraving: [t.plaque.toUpperCase()] })
        stage.setAngle(-0.42)
        const blob = await stage.snapshot()
        const r = await fetch(`/__dev/trophy-still?id=${t.id}`, { method: 'POST', body: blob })
        setLog((l) => [...l, `${t.id}: ${r.ok ? `${Math.round(blob.size / 1024)} KB saved` : `failed (${r.status})`}`])
      }
    } finally {
      stage.dispose()
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'grid', gap: 12, justifyItems: 'start' }}>
      <p className="t-body">Dev only. Renders each trophy at {SIZE}×{SIZE} and saves it to public/trophies/.</p>
      <button type="button" className="button primary" disabled={busy} onClick={() => void run()}>{busy ? 'Capturing…' : 'Capture stills'}</button>
      <div ref={host} style={{ width: SIZE, height: SIZE }} />
      <ul className="t-meta" data-capture-log>{log.map((l) => <li key={l}>{l}</li>)}</ul>
    </div>
  )
}
