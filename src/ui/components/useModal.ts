/**
 * What every sheet and dialog does while it is open, in one place:
 *
 * - focus moves into it (its first focusable control, or the dialog itself),
 *   and goes back to whatever had it when it closes;
 * - Tab and Shift-Tab stay inside it;
 * - the page behind it doesn't scroll;
 * - Escape closes only the topmost one, so stacked sheets close a layer at a
 *   time.
 */
import { useEffect, useRef, type RefObject } from 'react'

const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])', 'select:not([disabled])',
  'textarea:not([disabled])', 'summary', '[tabindex]:not([tabindex="-1"])',
].join(',')

/** Open modals, oldest first; only the last one answers Escape and Tab. */
const stack: symbol[] = []
let lockedScroll: { overflow: string; paddingRight: string } | undefined

function lockScroll() {
  if (lockedScroll) return
  const body = document.body
  lockedScroll = { overflow: body.style.overflow, paddingRight: body.style.paddingRight }
  // Keep the page from shifting when its scrollbar goes away.
  const scrollbar = window.innerWidth - document.documentElement.clientWidth
  if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`
  body.style.overflow = 'hidden'
}

function unlockScroll() {
  if (!lockedScroll || stack.length > 0) return
  document.body.style.overflow = lockedScroll.overflow
  document.body.style.paddingRight = lockedScroll.paddingRight
  lockedScroll = undefined
}

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement)
}

export interface ModalOptions {
  /** Where focus goes on open: the dialog itself (default — it opens at the top) or its first control. */
  initialFocus?: 'dialog' | 'first'
}

/**
 * Wire a dialog element up as a modal while `open`. Give the element
 * `tabIndex={-1}` so it can hold focus itself.
 */
export function useModal(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void, options: ModalOptions = {}) {
  const close = useRef(onClose)
  close.current = onClose
  const initialFocus = options.initialFocus ?? 'dialog'

  useEffect(() => {
    if (!open) return
    const id = Symbol('modal')
    const previous = document.activeElement as HTMLElement | null
    stack.push(id)
    lockScroll()

    const root = ref.current
    if (root && !root.contains(document.activeElement)) {
      const target = initialFocus === 'first' ? focusables(root)[0] ?? root : root
      target.focus({ preventScroll: true })
    }

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== id) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close.current()
        return
      }
      if (e.key !== 'Tab' || !ref.current) return
      const items = focusables(ref.current)
      if (items.length === 0) {
        e.preventDefault()
        ref.current.focus()
        return
      }
      const first = items[0]!
      const last = items[items.length - 1]!
      const active = document.activeElement
      if (e.shiftKey && (active === first || active === ref.current)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      } else if (!ref.current.contains(active)) {
        e.preventDefault()
        first.focus()
      }
    }
    // Capture, so a modal answers before anything on the page underneath.
    window.addEventListener('keydown', onKey, true)

    return () => {
      window.removeEventListener('keydown', onKey, true)
      const at = stack.indexOf(id)
      if (at >= 0) stack.splice(at, 1)
      unlockScroll()
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true })
    }
  }, [open, ref, initialFocus])
}
