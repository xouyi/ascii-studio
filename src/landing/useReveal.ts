import { onBeforeUnmount, onMounted, type Ref } from 'vue'

/** Adds `is-in` once to each `.reveal` child of the container when it scrolls into view. */
export function useReveal(root: Ref<HTMLElement | null>) {
  let io: IntersectionObserver | null = null
  onMounted(() => {
    const el = root.value
    if (!el) return
    const items = Array.from(el.querySelectorAll<HTMLElement>('.reveal'))
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) {
      for (const it of items) it.classList.add('is-in')
      return
    }
    io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          // Also reveal what a fast scroll or jump has already carried above the viewport.
          if (!e.isIntersecting && e.boundingClientRect.top >= 0) continue
          e.target.classList.add('is-in')
          io?.unobserve(e.target)
        }
      },
      { threshold: 0.15, rootMargin: '0px 0px -5% 0px' },
    )
    for (const it of items) io.observe(it)
  })
  onBeforeUnmount(() => io?.disconnect())
}
