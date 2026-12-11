import { ref, shallowRef } from 'vue'
import type { SeqKind, SeqMotion, TransitionKind } from '../ascii/sequenceTimeline'

// The picture track's clips as the timeline shows them (module-level state, like useAudioTimeline). The app shell owns the
// sequence and writes this state (see syncSeqState in App.vue); the timeline only reads it and calls the actions, which the
// shell answers through `sequenceHandlers`. Plain data, replaced as a whole on every change.

export interface SeqClipView {
  id: string
  name: string
  kind: SeqKind
  /** Where the clip begins on the timeline and how long it plays (s). */
  start: number
  length: number
  /** The file's own length (s); 0 for a picture. */
  native: number
  /** The kept part of a GIF or video (s of the file); the whole file when not trimmed. */
  trimStart: number
  trimEnd: number
  trimmed: boolean
  /** Pictures: the slow movement. */
  motion: SeqMotion
}
export interface SeqTransitionView {
  /** Between clip `index` and `index + 1`. */
  index: number
  kind: TransitionKind
  /** The wanted length (s) and the one used after limiting it to half the shorter neighbour (0 = it acts as a cut). */
  duration: number
  effective: number
  /** Timeline time of the boundary. */
  at: number
}

export const sequenceState = {
  /** The picture track is a sequence (2 or more clips): the timeline draws one block per clip. */
  active: ref(false),
  clips: shallowRef<SeqClipView[]>([]),
  transitions: shallowRef<SeqTransitionView[]>([]),
  /** Clips can be added: a file project is open (not the demo scene or the camera). */
  canAdd: ref(false),
  /** The most clips are in. */
  full: ref(false),
}

export const sequenceHandlers: {
  addClips?: (files: File[]) => void
  move?: (id: string, dir: -1 | 1) => void
  moveTo?: (id: string, index: number) => void
  duplicate?: (id: string) => Promise<string | null>
  split?: (id: string | null) => Promise<string | null>
  remove?: (id: string) => void
  removeMany?: (ids: string[]) => void
  setLengths?: (ids: string[], seconds: number) => void
  setLength?: (id: string, seconds: number) => void
  setTrim?: (id: string, start: number, end: number) => void
  setTransition?: (index: number, kind: TransitionKind, duration: number) => void
  spreadToAudio?: () => void
  setAllLengths?: (seconds: number) => void
  setMotion?: (id: string, motion: SeqMotion) => void
  setAllMotions?: (motion: SeqMotion) => void
  cutOnBeats?: (every: number, beats: number[]) => void
  setAllTransitions?: (kind: TransitionKind, duration: number) => void
  /** Resolves when the sound of the open source is decoded / built (exports wait for it). */
  soundReady?: () => Promise<void>
  /** The loaded file of a clip (null = the single open file); null when there is none. */
  fileOf?: (id: string | null) => File | null
} = {}

export const sequenceActions = {
  addClips(files: File[]): void {
    sequenceHandlers.addClips?.(files)
  },
  move(id: string, dir: -1 | 1): void {
    sequenceHandlers.move?.(id, dir)
  },
  /** Reorders to a final index in one step. */
  moveTo(id: string, index: number): void {
    sequenceHandlers.moveTo?.(id, index)
  },
  /** A second clip of the same file right after it; resolves to its id (null when it could not be made). */
  async duplicate(id: string): Promise<string | null> {
    return (await sequenceHandlers.duplicate?.(id)) ?? null
  },
  /** Splits the clip at the playhead (null = the single open video or GIF); resolves to the second half's id. */
  async split(id: string | null): Promise<string | null> {
    return (await sequenceHandlers.split?.(id)) ?? null
  },
  remove(id: string): void {
    sequenceHandlers.remove?.(id)
  },
  /** Removes several clips in one step (the first clip stays when all are given). */
  removeMany(ids: string[]): void {
    sequenceHandlers.removeMany?.(ids)
  },
  /** One length for the given pictures (one undo step). */
  setLengths(ids: string[], seconds: number): void {
    sequenceHandlers.setLengths?.(ids, seconds)
  },
  /** A picture's length in seconds. */
  setLength(id: string, seconds: number): void {
    sequenceHandlers.setLength?.(id, seconds)
  },
  /** The kept part of a GIF or video, seconds of the file (the handler fits it). */
  setTrim(id: string, start: number, end: number): void {
    sequenceHandlers.setTrim?.(id, start, end)
  },
  setTransition(index: number, kind: TransitionKind, duration: number): void {
    sequenceHandlers.setTransition?.(index, kind, duration)
  },
  /** Every picture gets one length so the whole sequence ends where the audio ends (one undo step). */
  spreadToAudio(): void {
    sequenceHandlers.spreadToAudio?.()
  },
  /** Every picture gets this length (one undo step). */
  setAllLengths(seconds: number): void {
    sequenceHandlers.setAllLengths?.(seconds)
  },
  /** A picture's slow movement. */
  setMotion(id: string, motion: SeqMotion): void {
    sequenceHandlers.setMotion?.(id, motion)
  },
  /** Every picture gets this movement (one undo step). */
  setAllMotions(motion: SeqMotion): void {
    sequenceHandlers.setAllMotions?.(motion)
  },
  /** Pictures change on the beat, `every` beats per picture (engine seconds in `beats`; one undo step). */
  cutOnBeats(every: number, beats: number[]): void {
    sequenceHandlers.cutOnBeats?.(every, beats)
  },
  /** Every boundary gets this transition (one undo step). */
  setAllTransitions(kind: TransitionKind, duration: number): void {
    sequenceHandlers.setAllTransitions?.(kind, duration)
  },
  /** The loaded file of a clip (null = the single open file), for thumbnails; null when unset. */
  fileOf(id: string | null): File | null {
    return sequenceHandlers.fileOf?.(id) ?? null
  },
}

/** Resolves once the sound of the open source is ready (immediately when nothing is being decoded). */
export async function whenSoundReady(): Promise<void> {
  await sequenceHandlers.soundReady?.()
}
