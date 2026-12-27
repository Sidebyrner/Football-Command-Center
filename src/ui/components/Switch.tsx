/**
 * A labelled on/off switch — the port of SwiftUI's `Toggle` in switch style.
 * One size everywhere; the input itself is the switch (see `.switch` in
 * components.css), so it keeps native keyboard and form behaviour.
 */
export function Switch({ checked, onChange, label, disabled, className }: {
  checked: boolean
  onChange: (value: boolean) => void
  label: string
  disabled?: boolean
  className?: string
}) {
  return (
    <label className={`switch-label t-meta${disabled ? ' disabled' : ''}${className ? ` ${className}` : ''}`}>
      <input type="checkbox" role="switch" className="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}
