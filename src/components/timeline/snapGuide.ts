import { ref } from 'vue'

// The thin vertical line the editor draws while a dragged edge sits on a snap target. One at a time (one drag at a time),
// in ruler seconds; the components that drag set and clear it, TimelineEditor draws it.
export const snapGuide = ref<number | null>(null)

const EPS = 1e-6

export function setSnapGuide(t: number): void {
  if (snapGuide.value !== t) snapGuide.value = t
}
export function clearSnapGuide(): void {
  if (snapGuide.value !== null) snapGuide.value = null
}
/** Shows the guide at the first of `edges` that coincides with a target (both in the same seconds, `offset` turns them into ruler seconds), else clears it. */
export function guideFor(edges: readonly number[], targets: readonly number[], offset = 0): void {
  for (const e of edges) for (const g of targets) if (Math.abs(e - g) < EPS) return setSnapGuide(e + offset)
  clearSnapGuide()
}
