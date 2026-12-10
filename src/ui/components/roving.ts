import type { KeyboardEvent } from 'react'

/**
 * Arrow keys, Home and End for a row of options where one is chosen (a tab
 * list or radio group): the keys choose the neighbouring option and move focus
 * to it. Pair with `tabIndex={chosen ? 0 : -1}` so Tab enters and leaves the
 * row in one stop.
 */
export function rovingKeyDown<T>(options: readonly T[], value: T, onChange: (option: T) => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    const at = options.indexOf(value)
    let next: number
    switch (e.key) {
      case 'ArrowRight': case 'ArrowDown': next = (at + 1) % options.length; break
      case 'ArrowLeft': case 'ArrowUp': next = (at - 1 + options.length) % options.length; break
      case 'Home': next = 0; break
      case 'End': next = options.length - 1; break
      default: return
    }
    e.preventDefault()
    onChange(options[next]!)
    const buttons = e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"], [role="radio"]')
    buttons[next]?.focus()
  }
}
