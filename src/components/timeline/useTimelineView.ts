import { computed, nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { transport } from '../../composables/useAudioTimeline'
import { fitPps, maxZoom } from './timelineMath'

const QUANT = 512
/** Lowest zoom: the timeline takes a fifth of the width, leaving room to stretch things past its end. */
const MIN_ZOOM = 0.2

/**
 * Zoom / scroll state of the timeline. `scrollEl` is the one scrolling container (it holds the track headers as
 * sticky cells; `[data-th]` marks a header cell so its width can be subtracted). `duration` is the length of the whole
 * source in seconds, `origin` where the kept (trimmed) part starts in it, and `extent` the furthest end of any clip (>= duration), which widens the scrollable area.
 * `pad`: pixels kept free at the right end (room for the loop grip), not part of the scale.
 * Listeners exist only while `scrollEl` is set (the panel is expanded).
 */
export function useTimelineView(scrollEl: Ref<HTMLElement | null>, duration: Ref<number>, extent: Ref<number>, origin?: Ref<number>, pad?: Ref<number>) {
  /** 1 = the whole timeline fits the visible width; below 1 it takes only part of it. */
  const zoom = ref(1)
  /** Visible lane width in px (container width minus the header column). */
  const viewW = ref(0)
  const scrollX = ref(0)

  const fit = computed(() => fitPps(viewW.value - (pad?.value ?? 0), duration.value))
  const pps = computed(() => Math.max(fit.value * zoom.value, 0.0001))
  const contentW = computed(() => Math.max(Math.ceil(Math.max(extent.value, duration.value) * pps.value - 1e-6) + (pad?.value ?? 0), viewW.value))
  const zoomMax = computed(() => maxZoom(fit.value))
  const canZoomIn = computed(() => zoom.value < zoomMax.value - 1e-6)
  const canZoomOut = computed(() => zoom.value > MIN_ZOOM + 1e-6)
  const isFit = computed(() => Math.abs(zoom.value - 1) < 1e-6)
  /** Visible range in content px, widened and rounded to QUANT so dependants redraw only now and then. */
  const visFrom = computed(() => Math.floor(Math.max(0, scrollX.value - QUANT) / QUANT) * QUANT)
  const visTo = computed(() => Math.ceil((scrollX.value + viewW.value + QUANT) / QUANT) * QUANT)

  /** When the user last scrolled / grabbed the view themselves (performance.now()); playback-follow keeps off for a while. */
  let userAt = -1e9
  const touchedByUser = () => {
    userAt = performance.now()
  }
  const userIsBusy = () => performance.now() - userAt < 2500

  function measure() {
    const el = scrollEl.value
    if (!el) return
    const th = el.querySelector<HTMLElement>('[data-th]')?.offsetWidth ?? 0
    const w = Math.max(0, el.clientWidth - th)
    if (w !== viewW.value) viewW.value = w
  }
  function onScroll() {
    const el = scrollEl.value
    if (el) scrollX.value = el.scrollLeft
  }

  /** Re-scale keeping `anchorT` at the same screen position (`anchorPx` from the lane's left edge; default the centre). */
  function zoomTo(next: number, anchorT?: number, anchorPx?: number) {
    const el = scrollEl.value
    const z = Math.min(zoomMax.value, Math.max(MIN_ZOOM, next))
    if (!el || Math.abs(z - zoom.value) < 1e-9) return
    const t = anchorT ?? (el.scrollLeft + viewW.value / 2) / pps.value
    const at = anchorPx ?? t * pps.value - el.scrollLeft
    zoom.value = z
    void nextTick(() => {
      const e = scrollEl.value
      if (!e) return
      e.scrollLeft = z <= 1 ? 0 : Math.max(0, t * pps.value - at)
      scrollX.value = e.scrollLeft
    })
  }
  /** Zoom in/out buttons: around the playhead when it is on screen, else the view centre. */
  function zoomBy(factor: number) {
    const el = scrollEl.value
    if (!el) return
    const at = (origin?.value ?? 0) + transport.time.value
    const x = at * pps.value - el.scrollLeft
    if (x >= 0 && x <= viewW.value) zoomTo(zoom.value * factor, at, x)
    else zoomTo(zoom.value * factor)
  }
  const zoomFit = () => zoomTo(1)

  function onWheel(e: WheelEvent) {
    touchedByUser()
    if (!(e.ctrlKey || e.metaKey)) return
    e.preventDefault()
    const el = scrollEl.value
    if (!el) return
    const th = el.querySelector<HTMLElement>('[data-th]')?.offsetWidth ?? 0
    const px = Math.max(0, e.clientX - el.getBoundingClientRect().left - th)
    zoomTo(zoom.value * Math.exp(-e.deltaY * 0.002), (el.scrollLeft + px) / pps.value, px)
  }

  /** Playback follow: when the playhead leaves the visible part, page the view so it sits near the left. */
  let followAt = -1e9
  function follow(t: number) {
    const el = scrollEl.value
    if (!el || zoom.value <= 1 + 1e-6 || userIsBusy()) return
    // A smooth scroll takes a while: do not restart it on every transport tick.
    if (performance.now() - followAt < 500) return
    const x = t * pps.value
    if (x < el.scrollLeft || x > el.scrollLeft + viewW.value - 24) {
      followAt = performance.now()
      const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
      el.scrollTo({ left: Math.max(0, x - viewW.value * 0.15), behavior: reduce ? 'auto' : 'smooth' })
    }
  }

  // Middle-button drag pans the view both ways (the browser's own autoscroll is switched off).
  let pan: { pid: number; x: number; y: number } | null = null
  function onPanDown(e: PointerEvent) {
    const el = scrollEl.value
    if (e.button !== 1 || !el || pan) return
    e.preventDefault()
    touchedByUser()
    try {
      el.setPointerCapture(e.pointerId)
    } catch {
      /* pointer already gone */
    }
    pan = { pid: e.pointerId, x: e.clientX, y: e.clientY }
    el.style.cursor = 'grabbing'
  }
  function onPanMove(e: PointerEvent) {
    const el = scrollEl.value
    if (!pan || !el || e.pointerId !== pan.pid) return
    touchedByUser()
    el.scrollLeft -= e.clientX - pan.x
    el.scrollTop -= e.clientY - pan.y
    pan.x = e.clientX
    pan.y = e.clientY
  }
  function onPanEnd(e: PointerEvent) {
    if (!pan || e.pointerId !== pan.pid) return
    const el = scrollEl.value
    pan = null
    if (el) {
      el.style.cursor = ''
      if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId)
    }
  }
  /** Middle-button mousedown / auxclick would start autoscroll or follow a link: stop them. */
  function onMiddle(e: MouseEvent) {
    if (e.button === 1) e.preventDefault()
  }

  let ro: ResizeObserver | null = null
  let bound: HTMLElement | null = null
  function detach() {
    if (bound) {
      bound.removeEventListener('scroll', onScroll)
      bound.removeEventListener('wheel', onWheel)
      bound.removeEventListener('pointerdown', touchedByUser, true)
      bound.removeEventListener('touchstart', touchedByUser, true)
      bound.removeEventListener('pointerdown', onPanDown)
      bound.removeEventListener('pointermove', onPanMove)
      bound.removeEventListener('pointerup', onPanEnd)
      bound.removeEventListener('pointercancel', onPanEnd)
      bound.removeEventListener('mousedown', onMiddle)
      bound.removeEventListener('auxclick', onMiddle)
      bound.style.cursor = ''
    }
    pan = null
    ro?.disconnect()
    ro = null
    bound = null
  }
  // Reads the element ref and writes only viewW / scrollX, which this watcher does not watch.
  watch(
    scrollEl,
    (el) => {
      detach()
      if (!el) return
      bound = el
      el.addEventListener('scroll', onScroll, { passive: true })
      el.addEventListener('wheel', onWheel, { passive: false })
      el.addEventListener('pointerdown', touchedByUser, true)
      el.addEventListener('touchstart', touchedByUser, { capture: true, passive: true })
      el.addEventListener('pointerdown', onPanDown)
      el.addEventListener('pointermove', onPanMove)
      el.addEventListener('pointerup', onPanEnd)
      el.addEventListener('pointercancel', onPanEnd)
      el.addEventListener('mousedown', onMiddle)
      el.addEventListener('auxclick', onMiddle)
      ro = new ResizeObserver(measure)
      ro.observe(el)
      measure()
      scrollX.value = el.scrollLeft
    },
    { flush: 'post' },
  )
  onBeforeUnmount(detach)

  return { zoom, viewW, scrollX, fit, pps, contentW, zoomMax, canZoomIn, canZoomOut, isFit, visFrom, visTo, zoomTo, zoomBy, zoomFit, follow, touchedByUser, measure }
}
