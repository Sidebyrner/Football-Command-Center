/**
 * The "What's new" sheet: shown once to existing users after an update, and
 * from Settings any time. Closes with Escape, the close button, "Got it" or a
 * tap outside; any of those marks it seen.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { Sparkles, X } from 'lucide-react'
import { LocalKeyValueStorage } from '@models/workspaces/KeyValueStorage'
import { WhatsNewStore, type Announcement } from '@models/whatsNew/WhatsNew'
import '../players/sheet.css'
import './whatsNew.css'

/** One store per page, over this browser's storage. */
export const whatsNew = new WhatsNewStore(new LocalKeyValueStorage())

export function WhatsNewSheet({ store = whatsNew, existingUser }: { store?: WhatsNewStore; existingUser: boolean }) {
  const open = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const dialog = useRef<HTMLDivElement>(null)
  useEffect(() => { store.arrive(existingUser) }, [store, existingUser])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') store.dismiss() }
    window.addEventListener('keydown', onKey)
    // Focus the dialog, not a button inside it, so it opens at the top.
    dialog.current?.focus({ preventScroll: true })
    return () => window.removeEventListener('keydown', onKey)
  }, [open, store])
  if (!open) return null
  return (
    <div className="sheet-scrim" onClick={() => store.dismiss()}>
      <div ref={dialog} tabIndex={-1} className="sheet whats-new" role="dialog" aria-modal="true" aria-labelledby="whats-new-title" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="icon-button sheet-close" onClick={() => store.dismiss()} aria-label="Close"><X size={18} /></button>
        <WhatsNewContent announcement={store.announcement} />
        <button type="button" className="button primary whats-new-done" onClick={() => store.dismiss()}>Got it</button>
      </div>
    </div>
  )
}

export function WhatsNewContent({ announcement: a }: { announcement: Announcement }) {
  return (
    <>
      <header className="whats-new-header">
        <div className="t-micro whats-new-eyebrow"><Sparkles size={14} aria-hidden /> What’s new · {a.date}</div>
        <h2 id="whats-new-title" className="t-title">{a.title}</h2>
        <p className="t-body">{a.intro}</p>
      </header>
      <ol className="whats-new-items">
        {a.items.map((item) => (
          <li key={item.title} className="card">
            <div className="t-section">{item.title}</div>
            <p className="t-body">{item.body}</p>
          </li>
        ))}
      </ol>
      <p className="t-meta muted">{a.footnote}</p>
    </>
  )
}
