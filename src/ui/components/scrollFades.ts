import { useCallback, useRef } from 'react'

/**
 * Fades the edge of a sideways-scrolling row where more is hidden, so a chip
 * cut off at the edge reads as "scroll for more". Sets `data-fade` to
 * `start`, `end` or `both`; the mask lives in components.css.
 */
export function useScrollFades<T extends HTMLElement>(): (node: T | null) => void {
  const cleanup = useRef<() => void>(undefined)
  return useCallback((node: T | null) => {
    cleanup.current?.()
    cleanup.current = undefined
    if (!node) return
    const update = () => {
      const max = node.scrollWidth - node.clientWidth
      const start = node.scrollLeft > 1
      const end = max - node.scrollLeft > 1
      const fade = start && end ? 'both' : start ? 'start' : end ? 'end' : ''
      if (fade) node.dataset.fade = fade
      else delete node.dataset.fade
    }
    update()
    node.addEventListener('scroll', update, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
    observer?.observe(node)
    cleanup.current = () => { node.removeEventListener('scroll', update); observer?.disconnect() }
  }, [])
}
