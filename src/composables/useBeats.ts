import { computed, onScopeDispose, ref, watch } from 'vue'
import { beatTimes } from '../ascii/audio/analysis'
import { envelopes, hasAudio, requestAnalysis } from './useAudioTimeline'

// Beat markers: onset times of the current mix (engine seconds), shown on the timeline's ruler and used as snap targets.

const KEY = 'ascii-studio.timeline.beats'
function load(): boolean {
  try {
    return localStorage.getItem(KEY) !== '0'
  } catch {
    return true
  }
}
export const beatsOn = ref(load())
export function toggleBeats(): void {
  beatsOn.value = !beatsOn.value
  try {
    localStorage.setItem(KEY, beatsOn.value ? '1' : '0')
  } catch {
    /* storage unavailable: the choice is just not remembered */
  }
}

/** Engine seconds of every beat; empty when markers are off or the analysis is not there (yet). */
export const beats = computed<number[]>(() => {
  const env = envelopes.value
  return beatsOn.value && env ? beatTimes(env) : []
})

/** Call from a component's setup: holds the analysis while markers are on and there is audio; released on unmount. */
export function useBeatAnalysis(): void {
  let release: (() => void) | null = null
  const drop = () => {
    release?.()
    release = null
  }
  watch(
    () => beatsOn.value && hasAudio.value,
    (want) => {
      if (want && !release) release = requestAnalysis()
      else if (!want) drop()
    },
    { immediate: true },
  )
  onScopeDispose(drop)
}
