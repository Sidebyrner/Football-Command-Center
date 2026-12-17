/**
 * The "What's new" sheet: shown once to existing users after an update, and
 * from Settings any time. Closes with Escape, the close button, "Got it" or a
 * tap outside; any of those marks it seen.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { Sparkles } from 'lucide-react'
import { Sheet } from '@ui/components/Sheet'
import { LocalKeyValueStorage } from '@models/workspaces/KeyValueStorage'
import { WhatsNewStore, type Announcement } from '@models/whatsNew/WhatsNew'
import './whatsNew.css'

/** One store per page, over this browser's storage. */
export const whatsNew = new WhatsNewStore(new LocalKeyValueStorage())

export function WhatsNewSheet({ store = whatsNew, existingUser }: { store?: WhatsNewStore; existingUser: boolean }) {
  const open = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => { store.arrive(existingUser) }, [store, existingUser])
  if (!open) return null
  // The sheet focuses itself, not a button inside it, so it opens at the top.
  return (
    <Sheet onClose={() => store.dismiss()} labelledBy="whats-new-title" className="whats-new">
      <WhatsNewContent announcement={store.announcement} />
      <button type="button" className="button primary whats-new-done" onClick={() => store.dismiss()}>Got it</button>
    </Sheet>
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
