import { onBeforeUnmount } from 'vue'
import { clearSnapGuide } from './snapGuide'

export const START_PX = 3
export const SNAP_PX = 8

export interface DragBase {
  pid: number
  el: HTMLElement
  x0: number
  lastX: number
  y0: number
  lastY: number
  alt: boolean
  moved: boolean
}

/**
 * The plumbing every block drag shares: pointer capture, one apply per animation frame, a start dead zone, Alt tracking and a
 * capture-phase Escape that reverts. The caller supplies what the drag changes (`apply`), what to do once it really starts
 * (`start`) and how it ends (`end`; `revert` = put the values from the start back). Bind move / up / cancel / lost on the block.
 */
export function usePointerDrag<D extends DragBase>(o: {
  apply: (d: D) => void
  start?: (d: D) => void
  end: (d: D, revert: boolean) => void
  /** Pixels before a press counts as a drag (default START_PX). */
  threshold?: (d: D) => number
  /** Runs after a pointerup has finished the drag. */
  afterUp?: (d: D) => void
  /** Losing the capture (or unmounting) reverts instead of keeping what the drag did so far. */
  discardOnLost?: boolean
}) {
  let drag: D | null = null
  let raf = 0
  const step = (d: D) => {
    if (!d.moved && Math.abs(d.lastX - d.x0) < (o.threshold?.(d) ?? START_PX)) return
    if (!d.moved) {
      d.moved = true
      o.start?.(d)
    }
    o.apply(d)
  }
  const release = (d: D) => {
    try {
      if (d.el.hasPointerCapture?.(d.pid)) d.el.releasePointerCapture(d.pid)
    } catch {
      /* already released */
    }
  }
  function finish(revert: boolean) {
    const d = drag
    if (!d) return
    drag = null
    if (raf) cancelAnimationFrame(raf)
    raf = 0
    window.removeEventListener('keydown', onEsc, true)
    clearSnapGuide()
    o.end(d, revert)
  }
  // Escape during a drag puts the values from its start back; the capture phase and stopPropagation keep the timeline's own Escape (deselect) out of it.
  function onEsc(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !drag) return
    e.preventDefault()
    e.stopPropagation()
    const d = drag
    finish(true)
    release(d)
  }
  /** Captures the pointer on `el` and starts a drag record (the caller has already checked it may start). */
  function begin(e: PointerEvent, el: HTMLElement, extra: Omit<D, keyof DragBase>) {
    try {
      el.setPointerCapture(e.pointerId)
    } catch {
      /* pointer already gone */
    }
    drag = { pid: e.pointerId, el, x0: e.clientX, lastX: e.clientX, y0: e.clientY, lastY: e.clientY, alt: e.altKey, moved: false, ...extra } as D
    window.addEventListener('keydown', onEsc, true)
  }
  function move(e: PointerEvent) {
    const d = drag
    if (!d || e.pointerId !== d.pid) return
    d.lastX = e.clientX
    d.lastY = e.clientY
    d.alt = e.altKey
    if (!raf) {
      raf = requestAnimationFrame(() => {
        raf = 0
        if (drag) step(drag)
      })
    }
  }
  function up(e: PointerEvent) {
    const d = drag
    if (!d || e.pointerId !== d.pid) return
    d.lastX = e.clientX
    d.lastY = e.clientY
    d.alt = e.altKey
    if (raf) cancelAnimationFrame(raf)
    raf = 0
    step(d)
    release(d)
    finish(false)
    o.afterUp?.(d)
  }
  function cancel(e: PointerEvent) {
    const d = drag
    if (!d || e.pointerId !== d.pid) return
    release(d)
    finish(true)
  }
  // Capture lost without up / cancel (the element went away, the browser took the pointer).
  function lost(e: PointerEvent) {
    if (drag && e.pointerId === drag.pid) finish(!!o.discardOnLost)
  }
  onBeforeUnmount(() => finish(!!o.discardOnLost))
  return { begin, move, up, cancel, lost, active: () => drag !== null }
}
