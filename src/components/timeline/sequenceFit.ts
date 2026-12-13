import { layoutSequence, MAX_IMAGE_LENGTH, MIN_IMAGE_LENGTH } from '../../ascii/sequenceTimeline'
import { audioEndTime } from '../../composables/useAudioTimeline'
import { sequenceState, type SeqClipView } from '../../composables/useSequence'

// What "Fit to audio" and "Spread all" would do, shared by the inspector row and the context menu.

/** The picture's length that makes the whole sequence end with the last audio clip; null when there is no audio or it cannot. */
export function fitLengthOf(clip: SeqClipView): number | null {
  if (clip.kind !== 'image' || audioEndTime.value <= 0) return null
  const all = sequenceState.clips.value
  const at = all.findIndex((c) => c.id === clip.id)
  // A longer picture also gets a longer crossfade, so the end moves by less than the length: iterate on the real layout.
  const totalWith = (len: number) => layoutSequence(all.map((c, i) => (i === at ? len : c.length)), sequenceState.transitions.value).total
  let len = clip.length
  for (let i = 0; i < 20; i++) {
    const err = audioEndTime.value - totalWith(len)
    if (Math.abs(err) < 0.001) break
    len += err
  }
  return Math.abs(len - clip.length) < 0.01 || len < MIN_IMAGE_LENGTH || len > MAX_IMAGE_LENGTH ? null : len
}

/** Spread has something to do: audio exists and the pictures differ from `clip` or the end is off. */
export function canSpreadFrom(clip: SeqClipView): boolean {
  const all = sequenceState.clips.value
  const pics = all.filter((c) => c.kind === 'image')
  const allSame = pics.every((c) => Math.abs(c.length - clip.length) < 0.0005)
  const end = all.reduce((m, c) => Math.max(m, c.start + c.length), 0)
  return audioEndTime.value > 0 && pics.length > 0 && (!allSame || Math.abs(end - audioEndTime.value) >= 0.002)
}
