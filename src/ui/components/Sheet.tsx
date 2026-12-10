/**
 * A sheet: rises from the bottom on a phone, centred on a wide screen. Closes
 * with Escape, its close button or a tap outside; see `useModal` for focus,
 * Tab and scrolling.
 */
import { useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { useModal, type ModalOptions } from './useModal'
import './sheet.css'

export function Sheet({
  onClose, label, labelledBy, className, closeLabel = 'Close', initialFocus, children,
}: {
  onClose: () => void
  /** An accessible name, when no visible heading names the sheet. */
  label?: string
  /** The id of the heading that names the sheet. */
  labelledBy?: string
  className?: string
  closeLabel?: string
  initialFocus?: ModalOptions['initialFocus']
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useModal(ref, true, onClose, { initialFocus })
  return (
    <div className="sheet-scrim" onClick={onClose}>
      <div
        ref={ref} tabIndex={-1} className={`sheet${className ? ` ${className}` : ''}`}
        role="dialog" aria-modal="true" aria-label={label} aria-labelledby={labelledBy}
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" className="icon-button sheet-close" onClick={onClose} aria-label={closeLabel}><X size={18} aria-hidden /></button>
        {children}
      </div>
    </div>
  )
}
