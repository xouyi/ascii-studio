<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElfButton, ElfContextMenu, ElfContextMenuContent, ElfContextMenuItem, ElfContextMenuSeparator, ElfContextMenuShortcut, ElfContextMenuTrigger, ElfDropdownMenu, ElfDropdownMenuContent, ElfDropdownMenuItem, ElfDropdownMenuTrigger, ElfPopover, ElfPopoverContent, ElfPopoverTrigger, ElfSlider, ElfTooltip, ElfTooltipContent, ElfTooltipTrigger } from '@xouyi/elfui'
import { Activity, AudioLines, Drum, ChevronDown, ChevronUp, Film, Image, Music, Palette, Pause, Play, Plus, Repeat, RotateCcw, Type, Volume1, Volume2, VolumeX, ZoomIn, ZoomOut } from '@lucide/vue'
import { MIN_TRIM } from '../../ascii/edit'
import { hasFiles } from '../../ascii/mediaFiles'
import { MAX_CLIPS, MIN_CLIP_DURATION, originalWindow } from '../../ascii/audio/types'
import { pcmDuration } from '../../ascii/audio'
import { checkAudioFile } from '../../ascii/audio/decode'
import { splitClip as splitClipSpec } from '../../ascii/audio/clips'
import { MAX_REGIONS, moveRegion, type RegionKind } from '../../ascii/regions'
import {
  addClipFromFile, addRegion, audioSpec, busy, clearLoopRange, clearRegionSelection, clipAudioLength, duplicateClip, duplicateRegion, editingFxRegion, editingLookRegion, editingTextRegion, effectiveRegionEnd, hasAudio, loopRange, originalPcm, previewMuted,
  previewVolume, removeClip, removeRegion, selectedRegion, selectRegion, setLoopRange, setOriginal, setPreviewVolume, splitClip, splitRegion, updateRegion,
  stillState, timelineDuration, transport, updateClip, videoTrim,
} from '../../composables/useAudioTimeline'
import { isTyping, overlayOpen, takesArrows, takesLetters } from '../../composables/keys'
import { settingsTab } from '../../composables/useSettingsTab'
import { sequenceActions, sequenceState } from '../../composables/useSequence'
import { beats, beatsOn, toggleBeats, useBeatAnalysis } from '../../composables/useBeats'
import { ACCEPT } from '../../constants'
import ClipInspector from './ClipInspector.vue'
import ClipWaveform from './ClipWaveform.vue'
import FxRegionInspector from './FxRegionInspector.vue'
import LookRegionInspector from './LookRegionInspector.vue'
import TextRegionInspector from './TextRegionInspector.vue'
import MultiInspector from './MultiInspector.vue'
import RegionClip from './RegionClip.vue'
import SequenceInspector from './SequenceInspector.vue'
import SequenceTrack from './SequenceTrack.vue'
import SoundClip from './SoundClip.vue'
import SoundInspector from './SoundInspector.vue'
import StillClip from './StillClip.vue'
import StillInspector from './StillInspector.vue'
import TimelineClip from './TimelineClip.vue'
import TimelineClock from './TimelineClock.vue'
import TimelinePlayhead from './TimelinePlayhead.vue'
import TimelineRuler from './TimelineRuler.vue'
import TimelineScrub from './TimelineScrub.vue'
import TipButton from './TipButton.vue'
import VideoClip from './VideoClip.vue'
import VideoInspector from './VideoInspector.vue'
import { snapGuide } from './snapGuide'
import { assignLanes, formatTime, fromRuler, laneCount, limitGroupDelta, nudgeStart, nudgeTrimHandle } from './timelineMath'
import { useTimelineView } from './useTimelineView'

// The one transport and editor under the preview: play, time, scrubbing, volume, trimming the video and its sound,
// and the added audio. The ruler shows the WHOLE source; the kept part (the video's trim) is the bright part, the rest is
// dimmed. Engine times (clips, playhead, durations) start at the first kept frame: they are drawn at `origin + t`.
// Everything it changes goes through the actions of useAudioTimeline (clips, sound, transport.setTrim).

/** Length of the kept range (what plays and is exported). */
const kept = timelineDuration
/** Where the kept range starts on the ruler. */
const origin = computed(() => videoTrim.start.value)
/**
 * A still picture: the video lane is one block as long as the picture lasts (no trim), and the panel is the slim
 * header (just "Audio") until the picture has a length.
 */
const still = computed(() => stillState.still.value)
const slim = computed(() => kept.value <= 0)
/**
 * The ruler keeps its scale while a clip or the picture's edge is dragged: a still's length follows what is dragged, so a
 * scale that followed it too would move the pointer's own reference (a runaway). Null when nothing is dragged.
 */
const frozenTotal = ref<number | null>(null)
/** Length of the whole source file. */
const srcTotal = computed(() => (videoTrim.total.value > 0 ? videoTrim.total.value : kept.value))
/** The video's kept range: one pass of the loop (engine seconds). */
const keptLen = computed(() => (videoTrim.total.value > 0 ? videoTrim.end.value - videoTrim.start.value : kept.value))
/** The kept range plays again until `kept` (the timeline length): the video track shows the repeats. */
const looping = computed(() => !still.value && !seqActive.value && videoTrim.loop.value !== null && kept.value > keptLen.value + 0.005)
/** Room (px) at the right end of the lanes for the loop grip, while the video can be looped. */
const gripPad = computed(() => (videoTrim.canLoop.value && !still.value && !seqActive.value ? 16 : 0))
/** The ruler's range: the whole source, or as far as the loop reaches. */
const total = computed(() => frozenTotal.value ?? (looping.value ? Math.max(srcTotal.value, origin.value + kept.value) : srcTotal.value))
/** Where clips may start at the latest: a still's clips can extend its length, so it is the length as it is now. */
const clipEnd = computed(() => (still.value ? kept.value : looping.value ? Math.max(srcTotal.value - origin.value, kept.value) : total.value - origin.value))
const clips = computed(() => audioSpec.clips)
const lookRegions = computed(() => audioSpec.lookRegions)
const fxRegions = computed(() => audioSpec.fxRegions)
const textRegions = computed(() => audioSpec.textRegions)
/** The picture track is a sequence of clips: one block per clip, no trim of the whole. */
const seqActive = sequenceState.active
const extent = computed(() => clips.value.reduce((m, c) => Math.max(m, origin.value + c.start + c.duration), Math.max(total.value, origin.value + kept.value)))
const locked = transport.locked

// ------------------------------------------------------------ collapsed (remembered)
const KEY = 'ascii-studio.timeline.collapsed'
/** Without a remembered choice the panel starts collapsed on phones (below lg) and open from lg up; read once, not watched. */
function defaultCollapsed(): boolean {
  return typeof matchMedia === 'function' ? !matchMedia('(min-width: 1024px)').matches : false
}
function loadCollapsed(): boolean {
  try {
    const v = localStorage.getItem(KEY)
    return v === null ? defaultCollapsed() : v === '1'
  } catch {
    return defaultCollapsed()
  }
}
const collapsed = ref(loadCollapsed())
function toggleCollapsed() {
  collapsed.value = !collapsed.value
  try {
    localStorage.setItem(KEY, collapsed.value ? '1' : '0')
  } catch {
    /* storage unavailable: the panel just forgets */
  }
}

// ------------------------------------------------------------ view (zoom / scroll)
const scrollEl = ref<HTMLElement | null>(null)
const view = useTimelineView(scrollEl, total, extent, origin, gripPad)
const { pps, contentW, visFrom, visTo } = view

// Playback follow: reads the time, only scrolls the container (nothing this watcher depends on).
const dragging = ref(false)
watch(
  () => transport.time.value,
  (t) => {
    if (!collapsed.value && transport.playing.value && !dragging.value) view.follow(origin.value + t)
  },
)

// Beat markers: the analysis is held while they are on and there is audio (useBeatAnalysis releases it on unmount).
useBeatAnalysis()
/** The beats inside the visible part of the kept range (engine seconds); cheap to scan, so it also feeds the snap targets. */
const visBeats = computed<number[]>(() => {
  const all = beats.value
  if (all.length === 0 || pps.value <= 0) return []
  const lo = Math.max(0, visFrom.value / pps.value - origin.value)
  const hi = Math.min(kept.value, visTo.value / pps.value - origin.value)
  let a = 0
  let b = all.length
  while (a < b) {
    const m = (a + b) >> 1
    if (all[m]! < lo) a = m + 1
    else b = m
  }
  const out: number[] = []
  for (let i = a; i < all.length && all[i]! <= hi; i++) out.push(all[i]!)
  return out
})

const LANE = 40
/** The Look and Audio FX lanes. */
const REGION_LANE = 32
/** Audio lanes are taller so the waveform reads. */
const AUDIO_LANE = 64
const px = (s: number) => s * pps.value
const keptLeft = computed(() => px(origin.value))
const keptRight = computed(() => px(origin.value + kept.value))
const trimmed = computed(() => videoTrim.active.value)
/** Left edge (px) of the first gap in the base bar, between the look regions, that fits the "Base look" label; null when none does. */
const baseLabelLeft = computed(() => {
  const MIN_GAP = 64
  const spans = lookRegions.value.map((r) => [px(origin.value + r.start), px(origin.value + effectiveRegionEnd(r))]).sort((a, b) => a[0] - b[0])
  let x = keptLeft.value
  for (const [s, e] of [...spans, [keptRight.value, keptRight.value]]) {
    if (Math.min(s, keptRight.value) - x >= MIN_GAP) return x + 8
    x = Math.max(x, e)
  }
  return null
})

// ------------------------------------------------------------ selection and lanes
const VIDEO = '@video'
const SOUND = '@sound'
const rawSelectedId = ref<string | null>(null)
/** The selected clip, video or sound. Selecting any of them (or nothing) also drops the region selection. */
const selectedId = computed<string | null>({
  get: () => rawSelectedId.value,
  set: (v) => {
    rawSelectedId.value = v
    extraIds.value = []
    clearRegionSelection()
  },
})
/** More selected clips besides the primary one (`rawSelectedId`), all of the primary's kind; empty for a single selection. */
const extraIds = ref<string[]>([])
const selectedClip = computed(() => clips.value.find((c) => c.id === selectedId.value) ?? null)
const selectedSeq = computed(() => (seqActive.value ? (sequenceState.clips.value.find((c) => c.id === selectedId.value) ?? null) : null))

/** What a selected id is: an audio clip or a picture-track clip (null for anything else, or an id that is gone). */
function kindOf(id: string | null): 'audio' | 'seq' | null {
  if (!id) return null
  if (clips.value.some((c) => c.id === id)) return 'audio'
  return seqActive.value && sequenceState.clips.value.some((c) => c.id === id) ? 'seq' : null
}
/** Every selected clip of the primary's kind (the primary last); the primary alone when it is a single selection. */
const selectedAll = computed<string[]>(() => {
  const p = rawSelectedId.value
  const k = kindOf(p)
  if (!p || !k) return p ? [p] : []
  return [...extraIds.value.filter((id) => id !== p && kindOf(id) === k), p]
})
const multiKind = computed(() => (selectedAll.value.length > 1 ? kindOf(rawSelectedId.value) : null))
const EMPTY: string[] = []
const selectedSeqIds = computed(() => (kindOf(rawSelectedId.value) === 'seq' ? selectedAll.value : EMPTY))
const audioGroup = computed(() => (multiKind.value === 'audio' ? selectedAll.value : EMPTY))
const isSelected = (id: string) => selectedAll.value.includes(id)
/** Shift / Ctrl / Cmd click on an audio or picture-track clip: adds or removes it; across kinds it is a plain select. */
function toggleSelect(id: string) {
  const k = kindOf(id)
  const cur = rawSelectedId.value
  if (!k || !cur || kindOf(cur) !== k || selectedRegion.value) {
    selectedId.value = id
    return
  }
  const all = selectedAll.value
  if (all.includes(id)) {
    const rest = all.filter((x) => x !== id)
    if (rest.length === 0) {
      selectedId.value = null
      return
    }
    rawSelectedId.value = rest[rest.length - 1]!
    extraIds.value = rest.slice(0, -1)
  } else {
    extraIds.value = all
    rawSelectedId.value = id
  }
}
const onSelect = (id: string, toggle: boolean) => (toggle ? toggleSelect(id) : (selectedId.value = id))
/** Selects several ids of one kind (the last becomes the primary). */
function selectMany(ids: string[]) {
  if (ids.length === 0) return
  selectedId.value = ids[ids.length - 1]!
  extraIds.value = ids.slice(0, -1)
}
// Ids that no longer exist drop out; when the primary is gone the most recent survivor takes over.
watch(
  () => `${clips.value.map((c) => c.id).join('|')}#${seqActive.value ? sequenceState.clips.value.map((c) => c.id).join('|') : ''}`,
  () => {
    if (extraIds.value.length === 0) return
    let p = rawSelectedId.value
    let rest = extraIds.value
    if (!kindOf(p)) {
      const last = [...rest].reverse().find((id) => kindOf(id))
      if (!last) {
        extraIds.value = []
        return
      }
      p = rawSelectedId.value = last
    }
    const k = kindOf(p)
    rest = rest.filter((id) => id !== p && kindOf(id) === k)
    extraIds.value = rest
  },
)

let lastLanes: ReadonlyMap<string, number> = new Map()
const frozen = ref<ReadonlyMap<string, number> | null>(null)
const lanes = computed(() => {
  const spans = clips.value.map((c) => ({ id: c.id, start: c.start, end: c.start + c.duration }))
  const f = frozen.value
  // While a clip is being dragged its lane (and everyone's) stays as it was when the drag began.
  const m = f && spans.every((s) => f.has(s.id)) ? f : assignLanes(spans, lastLanes)
  lastLanes = m
  return m
})
const laneRows = computed(() => {
  const n = laneCount(lanes.value)
  const rows = Array.from({ length: n }, () => [] as typeof clips.value)
  for (const c of clips.value) rows[lanes.value.get(c.id) ?? 0]?.push(c)
  return rows
})
function freezeScale(active: boolean) {
  frozenTotal.value = active && (still.value || seqActive.value || videoTrim.canLoop.value) ? total.value : null
}
function onClipDrag(active: boolean) {
  dragging.value = active
  frozen.value = active ? new Map(lanes.value) : null
  freezeScale(active)
}
function onOtherDrag(active: boolean) {
  dragging.value = active
  freezeScale(active)
}
/** Snap targets for the picture's right edge: the ends and starts of the audio clips. */
function stillTargets(): number[] {
  const out: number[] = []
  for (const c of clips.value) out.push(c.start, c.start + c.duration)
  out.push(...visBeats.value)
  return out
}
/** Snap targets in engine seconds for the loop's end: the audio clip ends, the playhead and the source's own end. */
function loopTargets(): number[] {
  return [...stillTargets(), transport.time.value, srcTotal.value - origin.value]
}

/** The video sound's audible window in engine seconds. */
const soundWin = computed(() => originalWindow(audioSpec.original, originalPcm.value ? pcmDuration(originalPcm.value) : 0))

/** Snap targets in engine seconds for a clip or the sound's cuts (their own edges left out by the callers). */
function engineTargets(skipClip: string | null, skipSound: boolean): number[] {
  const out = [0, kept.value, transport.time.value, -origin.value, srcTotal.value - origin.value]
  // The other selected clips move with a dragged one, so they are no targets for it.
  const moving = skipClip && audioGroup.value.includes(skipClip) ? audioGroup.value : EMPTY
  for (const c of clips.value) if (c.id !== skipClip && !moving.includes(c.id)) out.push(c.start, c.start + c.duration)
  if (!skipSound && originalPcm.value) out.push(soundWin.value.from, soundWin.value.to)
  out.push(...visBeats.value)
  return out
}
/** Snap targets in source seconds for a trim handle: playhead, other clips' and the sound's edges, the source's ends. */
function trimTargets(): number[] {
  const o = origin.value
  const out = [0, srcTotal.value, o + transport.time.value]
  for (const c of clips.value) out.push(o + c.start, o + c.start + c.duration)
  if (originalPcm.value) out.push(o + soundWin.value.from, o + soundWin.value.to)
  for (const t of visBeats.value) out.push(o + t)
  return out
}

// ------------------------------------------------------------ regions (Look / Audio FX)
const regionList = (kind: RegionKind) => (kind === 'look' ? lookRegions.value : kind === 'fx' ? fxRegions.value : textRegions.value)
const regionsFull = (kind: RegionKind) => regionList(kind).length >= MAX_REGIONS
/** Selects a region; when the user picked it, the playhead goes into it and the side panel shows its tab. */
function pickRegion(kind: RegionKind, id: string, user = true) {
  rawSelectedId.value = null
  extraIds.value = []
  selectRegion(kind, id)
  const r = regionList(kind).find((x) => x.id === id)
  if (!r || !user) return
  const t = transport.time.value
  if (t < r.start || t > effectiveRegionEnd(r)) transport.seek(r.start)
  settingsTab.value = kind === 'look' ? 'look' : kind === 'fx' ? 'audiofx' : 'text'
}
/** The base look counts as selected while no clip or region is, and the side panel shows the Look or Presets tab. */
const baseSelected = computed(() => !selectedRegion.value && selectedId.value === null && (settingsTab.value === 'look' || settingsTab.value === 'presets'))
/** Clicking the base look bar or an empty part of the Look lane: nothing else selected, the side panel edits the base look. */
function pickBase() {
  selectedId.value = null
  if (settingsTab.value !== 'look' && settingsTab.value !== 'presets') settingsTab.value = 'look'
}
function onBaseKey(e: KeyboardEvent) {
  if (e.target !== e.currentTarget || e.key !== 'Enter') return
  e.preventDefault()
  pickBase()
}
function splitVideo() {
  void sequenceActions.split(null).then((id) => { if (id) selectedId.value = id })
}
function resetVideo() {
  if (videoTrim.active.value) transport.resetTrim()
  transport.setLoopLength(null)
}
function addNewRegion(kind: RegionKind) {
  const id = addRegion(kind)
  if (id) pickRegion(kind, id)
}
const othersOf = (kind: RegionKind, id: string) => () => regionList(kind).filter((r) => r.id !== id).map((r) => ({ start: r.start, end: effectiveRegionEnd(r) }))
/** Snap targets for a region: playhead, 0, the kept length, audio clip edges and the edges of the OTHER kind's regions. */
function regionTargets(kind: RegionKind): number[] {
  const out = [transport.time.value, 0, kept.value]
  for (const c of clips.value) out.push(c.start, c.start + c.duration)
  for (const k of ['look', 'fx', 'text'] as const) if (k !== kind) for (const r of regionList(k)) out.push(r.start, effectiveRegionEnd(r))
  out.push(...visBeats.value)
  return out
}

// ------------------------------------------------------------ adding clips to the picture track
const clipPicker = ref<HTMLInputElement | null>(null)
function onPickClips(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (files.length > 0) sequenceActions.addClips(files)
}

// ------------------------------------------------------------ adding audio
const picker = ref<HTMLInputElement | null>(null)
const full = computed(() => clips.value.length >= MAX_CLIPS)
const looksLikeMedia = (f: File) => checkAudioFile(f) === null
async function addFiles(files: File[]) {
  for (const f of files) {
    if (full.value) break
    const c = await addClipFromFile(f)
    if (c) selectedId.value = c.id
  }
}
function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  void addFiles(files)
}

const over = ref(false)
// Drags over the panel never reach the app's "drop a picture" handler (that one lives on window).
function onDragEnter(e: DragEvent) {
  if (!hasFiles(e)) return
  e.stopPropagation()
  e.preventDefault()
  over.value = true
}
function onDragOver(e: DragEvent) {
  if (!hasFiles(e)) return
  e.stopPropagation()
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = full.value ? 'none' : 'copy'
  over.value = true
}
function onDragLeave(e: DragEvent) {
  if (!hasFiles(e)) return
  e.stopPropagation()
  const root = e.currentTarget as HTMLElement
  if (!(e.relatedTarget instanceof Node) || !root.contains(e.relatedTarget)) over.value = false
}
function onDrop(e: DragEvent) {
  if (!hasFiles(e)) return
  e.stopPropagation()
  e.preventDefault()
  over.value = false
  void addFiles(Array.from(e.dataTransfer?.files ?? []).filter(looksLikeMedia))
}

// ------------------------------------------------------------ keyboard
function clipIdOf(t: EventTarget | null): string | null {
  return t instanceof Element ? (t.closest<HTMLElement>('[data-clip-id]')?.dataset.clipId ?? null) : null
}
/** Plain Space on something that is not in an open menu, dialog or list. */
function spaceHere(e: KeyboardEvent): boolean {
  if (e.key !== ' ' || e.ctrlKey || e.metaKey || e.altKey) return false
  return !(e.target instanceof Element && e.target.closest('[role=menu], [role=dialog], [role=listbox]'))
}
// Firefox clicks a focused button on Space keyup even when keydown was prevented.
function onKeyUp(e: KeyboardEvent) {
  if (!isTyping(e.target) && spaceHere(e)) e.preventDefault()
}
function onKey(e: KeyboardEvent) {
  const t = e.target
  if (e.defaultPrevented || isTyping(t)) return
  // Space plays or pauses anywhere in the panel, even on a clip, the ruler or a button (popovers are teleported out).
  if (spaceHere(e)) {
    e.preventDefault()
    if (!e.repeat) transport.toggle()
    return
  }
  if (t instanceof Element && t.closest('[role=slider], [role=menu], [role=dialog]')) return
  if (e.key === 'Escape') {
    if (selectedId.value || selectedRegion.value) {
      selectedId.value = null
      e.preventDefault()
    }
    return
  }
  const plain0 = !e.ctrlKey && !e.metaKey && !e.altKey
  const rEl = t instanceof Element ? t.closest<HTMLElement>('[data-region-id]') : null
  const sel = selectedRegion.value
  const rk = (rEl?.dataset.regionKind as RegionKind | undefined) ?? (!clipIdOf(t) ? sel?.kind : undefined)
  const rid = rEl?.dataset.regionId ?? (!clipIdOf(t) ? sel?.id : undefined)
  const reg = rk && rid ? regionList(rk).find((r) => r.id === rid) : undefined
  if (rk && reg) {
    if ((e.key === 'Delete' || e.key === 'Backspace') && plain0) {
      e.preventDefault()
      removeRegion(rk, reg.id)
    } else if ((e.key === 's' || e.key === 'S') && plain0 && !e.shiftKey) {
      e.preventDefault()
      const n = splitRegion(rk, reg.id, transport.time.value)
      if (n) pickRegion(rk, reg.id, false)
    } else if ((e.key === 'd' || e.key === 'D') && (e.ctrlKey || e.metaKey) && !e.altKey) {
      e.preventDefault()
      const n = duplicateRegion(rk, reg.id)
      if (n) pickRegion(rk, n, false)
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && plain0 && rEl) {
      e.preventDefault()
      pickRegion(rk, reg.id, false)
      const step = (e.shiftKey ? 1 : 1 / 30) * (e.key === 'ArrowLeft' ? -1 : 1)
      const r = moveRegion({ start: reg.start, end: effectiveRegionEnd(reg) }, step, { others: othersOf(rk, reg.id)(), targets: [], threshold: 0, max: kept.value })
      updateRegion(rk, reg.id, { start: r.start, end: r.end })
    }
    return
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && plain0 && selectedSeq.value && !clipIdOf(t)) {
    e.preventDefault()
    if (!locked.value) {
      const ids = selectedAll.value
      if (ids.length > 1) sequenceActions.removeMany(ids)
      else sequenceActions.remove(selectedSeq.value.id)
      extraIds.value = []
    }
    return
  }
  // Split / duplicate of a picture-track clip; returns so the audio-clip branches below never see the same key.
  const isS = (e.key === 's' || e.key === 'S') && plain0 && !e.shiftKey
  const isDup = (e.key === 'd' || e.key === 'D') && (e.ctrlKey || e.metaKey) && !e.altKey
  if ((isS || isDup) && !clipIdOf(t)) {
    const seq = selectedSeq.value
    if (seq) {
      e.preventDefault()
      if (locked.value) return
      if (isS) void sequenceActions.split(seq.id)
      else void sequenceActions.duplicate(seq.id).then((nid) => { if (nid) selectedId.value = nid })
      return
    }
    if (isS && selectedId.value === VIDEO && !still.value && !seqActive.value) {
      e.preventDefault()
      if (locked.value) return
      void sequenceActions.split(null).then((nid) => { if (nid) selectedId.value = nid })
      return
    }
  }
  const id = clipIdOf(t) ?? selectedId.value
  const clip = id ? clips.value.find((c) => c.id === id) : undefined
  if (!clip) return
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey
  // Several selected audio clips: the action covers all of them (one tick, so one undo step).
  const ids = audioGroup.value.includes(clip.id) ? audioGroup.value : [clip.id]
  if ((e.key === 'Delete' || e.key === 'Backspace') && plain) {
    e.preventDefault()
    deleteAudio(ids)
  } else if ((e.key === 's' || e.key === 'S') && plain && !e.shiftKey) {
    e.preventDefault()
    splitAudio(ids)
  } else if ((e.key === 'd' || e.key === 'D') && (e.ctrlKey || e.metaKey) && !e.altKey) {
    e.preventDefault()
    duplicateAudio(ids)
  } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && plain && clipIdOf(t)) {
    e.preventDefault()
    if (ids.length > 1) {
      const step = (e.shiftKey ? 1 : 1 / 30) * (e.key === 'ArrowLeft' ? -1 : 1)
      const members = clips.value.filter((c) => ids.includes(c.id)).map((c) => ({ id: c.id, start: c.start }))
      const d = limitGroupDelta(members.map((m) => m.start), step, clipEnd.value, -origin.value)
      for (const m of members) updateClip(m.id, { start: m.start + d })
      return
    }
    selectedId.value = clip.id
    const step = (e.shiftKey ? 1 : 1 / 30) * (e.key === 'ArrowLeft' ? -1 : 1)
    updateClip(clip.id, { start: nudgeStart(clip.start, step, clipEnd.value, -origin.value) })
  }
}

// Actions on audio clips, for the keys and the context menu; `ids` is one clip or the whole selection.
function deleteAudio(ids: string[]) {
  for (const id of ids) removeClip(id)
  extraIds.value = []
}
function splitAudio(ids: string[]) {
  const t = transport.time.value
  for (const id of ids) splitClip(id, t)
}
function duplicateAudio(ids: string[]) {
  const copies: string[] = []
  for (const id of ids) {
    const c = duplicateClip(id)
    if (c) copies.push(c.id)
  }
  selectMany(copies)
}
function muteAudio(ids: string[]) {
  const list = clips.value.filter((c) => ids.includes(c.id))
  const m = !list.every((c) => c.muted)
  for (const c of list) updateClip(c.id, { muted: m })
}
/** The clips a menu on audio clip `id` acts on: the whole selection when it is part of it. */
const menuIds = (id: string) => (audioGroup.value.includes(id) ? audioGroup.value : [id])
const canSplitAudio = (ids: string[]) => {
  const t = transport.time.value
  return clips.value.length < MAX_CLIPS && clips.value.some((c) => ids.includes(c.id) && t >= c.start + MIN_CLIP_DURATION && t <= c.start + c.duration - MIN_CLIP_DURATION && splitClipSpec(c, t, 'x') !== null)
}
const allMutedAudio = (ids: string[]) => clips.value.filter((c) => ids.includes(c.id)).every((c) => c.muted)

// ------------------------------------------------------------ loop range (preview only)
/** The span of the selection in engine seconds, or 4 s from the playhead when nothing with a span is selected. */
function selectionSpan(): { start: number; end: number } {
  const spans: { start: number; end: number }[] = []
  const sel = selectedRegion.value
  if (sel) {
    const r = regionList(sel.kind).find((x) => x.id === sel.id)
    if (r) spans.push({ start: r.start, end: effectiveRegionEnd(r) })
  } else {
    for (const id of selectedAll.value) {
      const c = clips.value.find((x) => x.id === id)
      const q = seqActive.value ? sequenceState.clips.value.find((x) => x.id === id) : undefined
      if (c) spans.push({ start: c.start, end: c.start + c.duration })
      else if (q) spans.push({ start: q.start, end: q.start + q.length })
    }
  }
  if (spans.length === 0) {
    const t = Math.min(transport.time.value, Math.max(0, kept.value - 0.1))
    return { start: t, end: t + 4 }
  }
  return { start: Math.min(...spans.map((x) => x.start)), end: Math.max(...spans.map((x) => x.end)) }
}
/** Clears the loop range, or sets it to the selection's span. */
function toggleLoop() {
  if (loopRange.value) return clearLoopRange()
  const r = selectionSpan()
  setLoopRange(r.start, r.end)
}

/** Home / End, trim to the playhead and zoom keys from anywhere outside fields and overlays (the section's onKey does not use them). */
function onWindowKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target) || overlayOpen() || slim.value) return
  if (e.key === 'Home' || e.key === 'End') {
    if (takesArrows(e.target)) return
    e.preventDefault()
    transport.seek(e.key === 'Home' ? 0 : kept.value)
    return
  }
  if ((e.key === 'l' || e.key === 'L') && !e.shiftKey && !e.repeat && !takesLetters(e.target)) {
    e.preventDefault()
    toggleLoop()
    return
  }
  const left = e.code === 'BracketLeft' || e.key === '['
  const right = e.code === 'BracketRight' || e.key === ']'
  if (left || right) {
    if (e.repeat || still.value || seqActive.value || locked.value || videoTrim.total.value <= 0) return
    // Only inside the first pass: a looped repeat has no source time of its own.
    if (transport.time.value > keptLen.value + 0.005) return
    e.preventDefault()
    const edge = left ? 'start' : 'end'
    const at = videoTrim.start.value + transport.time.value
    const cur = { start: videoTrim.start.value, end: videoTrim.end.value }
    const r = nudgeTrimHandle(cur, edge, at - cur[edge], videoTrim.total.value, MIN_TRIM)
    transport.trimBegin()
    transport.setTrim(r.start, r.end, edge)
    transport.trimEnd()
    return
  }
  if (collapsed.value) return
  if (e.key === '+' || e.key === '=') {
    e.preventDefault()
    view.zoomBy(1.5)
  } else if (e.key === '-') {
    e.preventDefault()
    view.zoomBy(1 / 1.5)
  } else if (e.key === '0') {
    e.preventDefault()
    view.zoomFit()
  }
}
onMounted(() => window.addEventListener('keydown', onWindowKey))

/** Click on empty lane space: deselect (as before) and move the playhead there. Touch only scrolls. */
function seekLane(e: PointerEvent) {
  if (e.pointerType === 'touch' || e.button !== 0) return
  const r = (e.clientX - (e.currentTarget as HTMLElement).getBoundingClientRect().left) / pps.value
  transport.seek(fromRuler(r, origin.value, kept.value))
}
function laneDown(e: PointerEvent) {
  selectedId.value = null
  seekLane(e)
}
function lookDown(e: PointerEvent) {
  pickBase()
  seekLane(e)
}

// ------------------------------------------------------------ small bits
const originalPct = computed(() => Math.round(audioSpec.original.gain * 100))
const volumePct = computed(() => Math.round(previewVolume.value * 100))
const silent = computed(() => previewMuted.value || previewVolume.value === 0)
function toggleMute() {
  previewMuted.value = !previewMuted.value
}
const setOrig = (v?: number[]) => {
  if (v?.[0] !== undefined) setOriginal({ gain: v[0] / 100 })
}
const setVolume = (v?: number[]) => {
  if (v?.[0] !== undefined) setPreviewVolume(v[0] / 100)
}
const status = computed(() => {
  if (looping.value) return `Length ${formatTime(kept.value, 1)}, loop of ${formatTime(keptLen.value, 1)}`
  return trimmed.value ? `Kept ${formatTime(kept.value, 1)} of ${formatTime(srcTotal.value, 1)}` : `Length ${formatTime(srcTotal.value, 1)}`
})

// ------------------------------------------------------------ resizable height (lg and up, remembered)
const HEIGHT_KEY = 'ascii-studio.timeline.height'
const MIN_H = 144
const maxH = () => Math.max(MIN_H, window.innerHeight * 0.7)
function loadHeight(): number | null {
  try {
    const v = Number(localStorage.getItem(HEIGHT_KEY))
    return Number.isFinite(v) && v >= MIN_H ? v : null
  } catch {
    return null
  }
}
function saveHeight() {
  try {
    if (customH.value === null) localStorage.removeItem(HEIGHT_KEY)
    else localStorage.setItem(HEIGHT_KEY, String(Math.round(customH.value)))
  } catch {
    /* storage unavailable: the height is just not remembered */
  }
}
/** The lanes' own max height in px; null = the default (class) height. Applied through a CSS variable so it only acts from lg up. */
const customH = ref<number | null>(loadHeight())
const resizing = ref(false)
let rz: { pid: number; el: HTMLElement; y0: number; h0: number; lastY: number } | null = null
let rzRaf = 0
function rzFrame() {
  rzRaf = 0
  if (rz) customH.value = Math.min(maxH(), Math.max(MIN_H, rz.h0 - (rz.lastY - rz.y0)))
}
function rzDown(e: PointerEvent) {
  if (rz || (e.pointerType === 'mouse' && e.button !== 0) || !scrollEl.value) return
  const el = e.currentTarget as HTMLElement
  const cs = parseFloat(getComputedStyle(scrollEl.value).maxHeight)
  const h0 = Number.isFinite(cs) ? cs : scrollEl.value.getBoundingClientRect().height
  try {
    el.setPointerCapture(e.pointerId)
  } catch {
    /* pointer already gone */
  }
  rz = { pid: e.pointerId, el, y0: e.clientY, h0, lastY: e.clientY }
  resizing.value = true
  e.preventDefault()
}
function rzMove(e: PointerEvent) {
  if (!rz || e.pointerId !== rz.pid) return
  rz.lastY = e.clientY
  if (!rzRaf) rzRaf = requestAnimationFrame(rzFrame)
}
function rzEnd(e: PointerEvent) {
  if (!rz || e.pointerId !== rz.pid) return
  if (rzRaf) cancelAnimationFrame(rzRaf)
  rzRaf = 0
  if (e.type === 'pointerup') rzFrame()
  const r = rz
  rz = null
  resizing.value = false
  try {
    if (r.el.hasPointerCapture?.(r.pid)) r.el.releasePointerCapture(r.pid)
  } catch {
    /* already released */
  }
  saveHeight()
}
/** ArrowUp grows the lanes, ArrowDown shrinks them, 16 px a step. */
function rzKey(e: KeyboardEvent) {
  if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || !scrollEl.value) return
  e.preventDefault()
  e.stopPropagation() // the panel's own key handler must not also act on it
  const h0 = customH.value ?? scrollEl.value.getBoundingClientRect().height
  customH.value = Math.min(maxH(), Math.max(MIN_H, h0 + (e.key === 'ArrowUp' ? 16 : -16)))
  saveHeight()
}
function rzReset() {
  customH.value = null
  saveHeight()
}

onBeforeUnmount(() => {
  if (rzRaf) cancelAnimationFrame(rzRaf)
  window.removeEventListener('keydown', onWindowKey)
  frozen.value = null
  frozenTotal.value = null
})
</script>

<template>
  <section
    v-if="kept > 0 || still"
    class="relative shrink-0 overflow-hidden rounded-lg border border-border bg-card text-card-foreground outline-none"
    :class="over ? 'ring-2 ring-primary' : ''"
    aria-label="Timeline"
    @keydown="onKey"
    @keyup="onKeyUp"
    @dragenter="onDragEnter"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <div
      v-if="!slim && !collapsed"
      class="absolute inset-x-0 top-0 z-40 hidden h-1.5 cursor-row-resize touch-none border-t transition-colors lg:block"
      :class="resizing ? 'border-primary' : 'border-transparent hover:border-primary/70'"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize timeline"
      tabindex="0"
      :aria-valuemin="MIN_H"
      :aria-valuenow="Math.round(customH ?? MIN_H)"
      @keydown="rzKey"
      @pointerdown="rzDown"
      @pointermove="rzMove"
      @pointerup="rzEnd"
      @pointercancel="rzEnd"
      @dblclick="rzReset"
    />
    <!-- header: transport | volume | add clip / audio ... zoom | collapse -->
    <div class="flex min-h-10 flex-wrap items-center gap-x-1 gap-y-1 px-2 py-1">
      <span v-if="slim" class="mx-1.5 text-xs font-medium">Timeline</span>
      <template v-else>
        <TipButton :label="transport.playing.value ? 'Pause' : 'Play'" :tip="`${transport.playing.value ? 'Pause' : 'Play'} (Space)`" @click="transport.toggle()">
          <Pause v-if="transport.playing.value" class="size-4" />
          <Play v-else class="size-4" />
        </TipButton>
        <TimelineClock :duration="kept" class="mx-1.5" />
        <TipButton label="Loop range" tip="Loop range (L)" :pressed="!!loopRange" @click="toggleLoop"><Repeat class="size-4" /></TipButton>
        <span class="mx-1 h-4 w-px bg-border" aria-hidden="true" />
      </template>
      <ElfPopover v-if="!slim">
        <ElfTooltip>
          <ElfTooltipTrigger as-child>
            <ElfPopoverTrigger as-child>
              <ElfButton size="icon" variant="ghost" class="size-7 max-lg:size-9" :aria-label="silent ? 'Volume, muted' : 'Volume'">
                <VolumeX v-if="silent" class="size-4" />
                <Volume1 v-else-if="volumePct < 50" class="size-4" />
                <Volume2 v-else class="size-4" />
              </ElfButton>
            </ElfPopoverTrigger>
          </ElfTooltipTrigger>
          <ElfTooltipContent>Volume (listening only, not exported)</ElfTooltipContent>
        </ElfTooltip>
        <ElfPopoverContent class="flex w-60 items-center gap-2 p-3">
          <ElfButton size="icon" variant="ghost" class="size-7 shrink-0 max-lg:size-9" :aria-label="previewMuted ? 'Unmute' : 'Mute'" :aria-pressed="previewMuted" @click="toggleMute()">
            <VolumeX v-if="silent" class="size-4" />
            <Volume2 v-else class="size-4" />
          </ElfButton>
          <ElfSlider :model-value="[volumePct]" :min="0" :max="100" :step="1" aria-label="Volume" @update:model-value="setVolume" />
          <output class="w-9 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{{ previewMuted ? 'Mute' : `${volumePct}%` }}</output>
        </ElfPopoverContent>
      </ElfPopover>
      <ElfTooltip v-if="sequenceState.canAdd.value">
        <ElfTooltipTrigger as-child>
          <span class="inline-flex max-sm:hidden">
            <ElfButton variant="subtle" size="sm" class="h-7 gap-1 px-2 text-xs max-lg:h-9" :disabled="sequenceState.full.value || locked" aria-label="Add clip" @click="clipPicker?.click()">
              <Plus class="size-3.5" />
              <span>Clip</span>
            </ElfButton>
          </span>
        </ElfTooltipTrigger>
        <ElfTooltipContent>{{ sequenceState.full.value ? 'Up to 12 clips' : 'Add pictures, GIFs or videos to the picture track' }}</ElfTooltipContent>
      </ElfTooltip>
      <input v-if="sequenceState.canAdd.value" ref="clipPicker" type="file" class="hidden" :accept="ACCEPT" multiple tabindex="-1" aria-hidden="true" @change="onPickClips" />
      <ElfTooltip>
        <ElfTooltipTrigger as-child>
          <span class="inline-flex max-sm:hidden">
            <ElfButton variant="subtle" size="sm" class="h-7 gap-1 px-2 text-xs max-lg:h-9" :loading="busy" :disabled="full" aria-label="Add audio" @click="picker?.click()">
              <Plus class="size-3.5" />
              <span>Audio</span>
            </ElfButton>
          </span>
        </ElfTooltipTrigger>
        <ElfTooltipContent>{{ full ? `Up to ${MAX_CLIPS} clips` : 'Add audio or the sound of a video' }}</ElfTooltipContent>
      </ElfTooltip>
      <input ref="picker" type="file" class="hidden" accept="audio/*,video/*" multiple tabindex="-1" aria-hidden="true" @change="onPick" />
      <template v-if="!slim">
        <ElfTooltip>
          <ElfTooltipTrigger as-child>
            <span class="inline-flex max-sm:hidden">
              <ElfButton variant="subtle" size="sm" class="h-7 gap-1 px-2 text-xs text-track-look max-lg:h-9" :disabled="regionsFull('look')" aria-label="Add look region" @click="addNewRegion('look')">
                <Plus class="size-3.5" />
                <span>Look</span>
              </ElfButton>
            </span>
          </ElfTooltipTrigger>
          <ElfTooltipContent>{{ regionsFull('look') ? `Up to ${MAX_REGIONS} look regions` : 'Add a look region: its own look between two times' }}</ElfTooltipContent>
        </ElfTooltip>
        <ElfTooltip>
          <ElfTooltipTrigger as-child>
            <span class="inline-flex max-sm:hidden">
              <ElfButton variant="subtle" size="sm" class="h-7 gap-1 px-2 text-xs text-track-fx max-lg:h-9" :disabled="regionsFull('fx')" aria-label="Add audio FX region" @click="addNewRegion('fx')">
                <Plus class="size-3.5" />
                <span>FX</span>
              </ElfButton>
            </span>
          </ElfTooltipTrigger>
          <ElfTooltipContent>{{ regionsFull('fx') ? `Up to ${MAX_REGIONS} audio FX regions` : 'Add an audio FX region: its own sound reactions between two times' }}</ElfTooltipContent>
        </ElfTooltip>
        <ElfTooltip>
          <ElfTooltipTrigger as-child>
            <span class="inline-flex max-sm:hidden">
              <ElfButton variant="subtle" size="sm" class="h-7 gap-1 px-2 text-xs text-info max-lg:h-9" :disabled="regionsFull('text')" aria-label="Add text region" @click="addNewRegion('text')">
                <Plus class="size-3.5" />
                <span>Text</span>
              </ElfButton>
            </span>
          </ElfTooltipTrigger>
          <ElfTooltipContent>{{ regionsFull('text') ? `Up to ${MAX_REGIONS} text regions` : 'Add a text region: a caption written into the picture' }}</ElfTooltipContent>
        </ElfTooltip>
      </template>
            <!-- below sm the five add buttons collapse into one menu so the toolbar stays one row -->
      <ElfDropdownMenu>
        <ElfDropdownMenuTrigger as-child>
          <ElfButton variant="subtle" size="sm" class="h-7 gap-1 px-2 text-xs max-lg:h-9 sm:hidden" aria-label="Add">
            <Plus class="size-3.5" />
          </ElfButton>
        </ElfDropdownMenuTrigger>
        <ElfDropdownMenuContent align="start">
          <ElfDropdownMenuItem v-if="sequenceState.canAdd.value" :disabled="sequenceState.full.value || locked" @select="clipPicker?.click()"><Image class="size-4" />Clip</ElfDropdownMenuItem>
          <ElfDropdownMenuItem :disabled="full || busy" @select="picker?.click()"><Music class="size-4" />Audio</ElfDropdownMenuItem>
          <template v-if="!slim">
            <ElfDropdownMenuItem class="text-track-look" :disabled="regionsFull('look')" @select="addNewRegion('look')"><Palette class="size-4" />Look region</ElfDropdownMenuItem>
            <ElfDropdownMenuItem class="text-track-fx" :disabled="regionsFull('fx')" @select="addNewRegion('fx')"><Activity class="size-4" />Audio FX region</ElfDropdownMenuItem>
            <ElfDropdownMenuItem class="text-info" :disabled="regionsFull('text')" @select="addNewRegion('text')"><Type class="size-4" />Text</ElfDropdownMenuItem>
          </template>
        </ElfDropdownMenuContent>
      </ElfDropdownMenu>
<span v-if="!slim" class="ml-auto flex items-center gap-0.5">
        <span v-if="!collapsed" class="flex items-center gap-0.5 max-sm:hidden">
          <span class="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <TipButton v-if="hasAudio" label="Beat markers" :pressed="beatsOn" @click="toggleBeats"><Drum class="size-4" /></TipButton>
          <TipButton label="Zoom out" :disabled="!view.canZoomOut.value" @click="view.zoomBy(1 / 1.5)"><ZoomOut class="size-4" /></TipButton>
          <TipButton label="Zoom in" :disabled="!view.canZoomIn.value" @click="view.zoomBy(1.5)"><ZoomIn class="size-4" /></TipButton>
          <ElfButton variant="subtle" size="sm" class="h-7 px-2 text-xs max-lg:h-9" aria-label="Fit to width" :disabled="view.isFit.value" @click="view.zoomFit()">Fit</ElfButton>
        </span>
        <span class="mx-1 h-4 w-px bg-border" aria-hidden="true" />
        <TipButton :label="collapsed ? 'Expand timeline' : 'Collapse timeline'" :pressed="!collapsed" @click="toggleCollapsed">
          <ChevronDown v-if="collapsed" class="size-4" />
          <ChevronUp v-else class="size-4" />
        </TipButton>
      </span>
    </div>

    <TimelineScrub v-if="!slim && collapsed" :duration="kept" />

    <template v-else-if="!slim">
      <div
        ref="scrollEl"
        class="relative max-h-[clamp(9rem,34dvh,18rem)] overflow-auto max-lg:max-h-[30dvh] border-t border-border [scrollbar-color:color-mix(in_oklab,currentColor_30%,transparent)_transparent] [scrollbar-width:thin]"
        :class="customH !== null ? 'lg:max-h-[min(var(--tl-h),70dvh)]' : ''"
        :style="customH !== null ? { '--tl-h': `${customH}px` } : undefined"
      >
        <div class="relative w-max min-w-full">
          <!-- ruler: 0:00 is the left edge of the lanes below -->
          <div class="sticky top-0 z-30 flex h-6 border-b border-border bg-card">
            <div data-th class="sticky left-0 z-30 w-9 shrink-0 border-r border-border bg-card sm:w-36" />
            <div class="relative h-full shrink-0 overflow-hidden" :style="{ width: `${contentW}px` }">
              <TimelineRuler :pps="pps" :duration="Math.max(total, contentW / pps)" :width="contentW" :vis-from="visFrom" :vis-to="visTo" :origin="origin" :kept="kept" :beats="visBeats" />
              <div v-if="trimmed || looping" class="pointer-events-none absolute bottom-0 h-0.5 bg-primary/70" :style="{ left: `${keptLeft}px`, width: `${keptRight - keptLeft}px` }" aria-hidden="true" />
              <TimelinePlayhead :pps="pps" :duration="kept" :origin="origin" />
            </div>
          </div>

          <!-- Look lane: the base look as one bar over the whole timeline, the look regions on top of it -->
          <div class="flex border-b border-border" :style="{ height: `${REGION_LANE}px` }">
            <div class="sticky left-0 z-30 flex w-9 shrink-0 cursor-default items-center gap-1.5 border-r border-border bg-card px-1.5 text-[11px] text-muted-foreground sm:w-36">
              <Palette class="mx-auto size-4 shrink-0 text-track-look sm:mx-0" />
              <span class="hidden min-w-0 flex-1 truncate sm:inline">Look</span>
            </div>
            <div class="relative shrink-0 bg-muted/30" :style="{ width: `${contentW}px` }" @pointerdown.self="lookDown">
              <div
                class="absolute top-1 cursor-pointer rounded-md border text-[10px] leading-4 font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-track-look"
                :class="baseSelected ? 'border-track-look bg-track-look/20' : 'border-dashed border-track-look/50 bg-track-look/10'"
                :style="{ left: `${keptLeft}px`, width: `${keptRight - keptLeft}px`, height: `${REGION_LANE - 8}px` }"
                role="button"
                tabindex="0"
                aria-label="Base look"
                :aria-pressed="baseSelected"
                @pointerdown="pickBase"
                @keydown="onBaseKey"
              >
                <span v-if="baseLabelLeft !== null" class="absolute flex h-full items-center whitespace-nowrap" :style="{ left: `${baseLabelLeft - keptLeft}px` }">Base look</span>
              </div>
              <RegionClip
                v-for="r in lookRegions"
                :key="r.id"
                :region="r"
                kind="look"
                :pps="pps"
                :height="REGION_LANE"
                :selected="selectedRegion?.kind === 'look' && selectedRegion.id === r.id"
                :origin="origin"
                :end="effectiveRegionEnd(r)"
                :max="kept"
                :targets="() => regionTargets('look')"
                :others="othersOf('look', r.id)"
                @select="pickRegion"
                @drag="onOtherDrag"
              />
            </div>
          </div>
          <div v-if="hasAudio || fxRegions.length > 0" class="flex border-b border-border" :style="{ height: `${REGION_LANE}px` }">
            <div class="sticky left-0 z-30 flex w-9 shrink-0 cursor-default items-center gap-1.5 border-r border-border bg-card px-1.5 text-[11px] text-muted-foreground sm:w-36">
              <Activity class="mx-auto size-4 shrink-0 text-track-fx sm:mx-0" />
              <span class="hidden min-w-0 flex-1 truncate sm:inline">Audio FX</span>
            </div>
            <div class="relative shrink-0 bg-muted/30" :style="{ width: `${contentW}px` }" @pointerdown.self="laneDown">
              <ElfButton v-if="fxRegions.length === 0" variant="ghost" size="sm" class="sticky left-9 top-1 m-1 h-7 gap-1 border border-dashed border-border px-2 text-xs text-muted-foreground sm:left-36" aria-label="Add Audio FX region" @click="addNewRegion('fx')">
                <Plus class="size-3.5" />
                Add Audio FX
              </ElfButton>
              <RegionClip
                v-for="r in fxRegions"
                :key="r.id"
                :region="r"
                kind="fx"
                :pps="pps"
                :height="REGION_LANE"
                :selected="selectedRegion?.kind === 'fx' && selectedRegion.id === r.id"
                :origin="origin"
                :end="effectiveRegionEnd(r)"
                :max="kept"
                :targets="() => regionTargets('fx')"
                :others="othersOf('fx', r.id)"
                @select="pickRegion"
                @drag="onOtherDrag"
              />
            </div>
          </div>

          <div class="flex border-b border-border" :style="{ height: `${REGION_LANE}px` }">
            <div class="sticky left-0 z-30 flex w-9 shrink-0 cursor-default items-center gap-1.5 border-r border-border bg-card px-1.5 text-[11px] text-muted-foreground sm:w-36">
              <Type class="mx-auto size-4 shrink-0 text-info sm:mx-0" />
              <span class="hidden min-w-0 flex-1 truncate sm:inline">Text</span>
            </div>
            <div class="relative shrink-0 bg-muted/30" :style="{ width: `${contentW}px` }" @pointerdown.self="laneDown">
              <RegionClip
                v-for="r in textRegions"
                :key="r.id"
                :region="r"
                kind="text"
                :pps="pps"
                :height="REGION_LANE"
                :selected="selectedRegion?.kind === 'text' && selectedRegion.id === r.id"
                :origin="origin"
                :end="effectiveRegionEnd(r)"
                :max="kept"
                :targets="() => regionTargets('text')"
                :others="othersOf('text', r.id)"
                @select="pickRegion"
                @drag="onOtherDrag"
              />
            </div>
          </div>

          <!-- video: the whole source dimmed, the kept range bright with a handle on each side -->
          <div class="flex border-b border-border" :style="{ height: `${LANE}px` }">
            <div class="sticky left-0 z-30 flex w-9 shrink-0 cursor-default items-center gap-1.5 border-r border-border bg-card px-1.5 text-[11px] text-muted-foreground sm:w-36" @click="selectedId = VIDEO">
              <Image v-if="still || seqActive" class="mx-auto size-4 shrink-0 sm:mx-0" />
              <Film v-else class="mx-auto size-4 shrink-0 sm:mx-0" />
              <span class="hidden min-w-0 flex-1 truncate sm:inline">{{ still || seqActive ? 'Picture' : 'Video' }}</span>
              <span v-if="trimmed && !seqActive" class="hidden shrink-0 sm:inline-flex">
                <TipButton label="Reset trim" tip="Keep the whole video" small :disabled="locked" @click.stop="transport.resetTrim()">
                  <RotateCcw class="size-3.5" />
                </TipButton>
              </span>
            </div>
            <div class="relative shrink-0 bg-muted/30" :style="{ width: `${contentW}px` }" @pointerdown.self="laneDown">
              <div class="pointer-events-none absolute inset-y-1 left-0 rounded-md border border-dashed border-border bg-muted/60" :style="{ width: `${px(total)}px` }" />
              <SequenceTrack
                v-if="seqActive"
                :pps="pps"
                :height="LANE"
                :selected-ids="selectedSeqIds"
                :locked="locked"
                :targets="() => [...stillTargets(), transport.time.value]"
                @select="onSelect"
                @drag="onOtherDrag"
              />
              <StillClip
                v-else-if="still"
                :pps="pps"
                :length="kept"
                :label="transport.label.value || 'Picture'"
                :selected="selectedId === VIDEO"
                :locked="locked"
                :height="LANE"
                :targets="stillTargets"
                @select="selectedId = VIDEO"
                @drag="onOtherDrag"
              />
              <ElfContextMenu v-else>
              <!-- display: contents keeps VideoClip's own layout and drag code as they are; the menu catches the bubbled right click -->
              <ElfContextMenuTrigger as-child>
              <div class="contents" @contextmenu="selectedId = VIDEO">
              <VideoClip
                :pps="pps"
                :start="videoTrim.start.value"
                :end="videoTrim.end.value"
                :total="srcTotal"
                :loop="looping ? kept : null"
                :loop-targets="loopTargets"
                :label="transport.label.value || 'Video'"
                :selected="selectedId === VIDEO"
                :locked="locked"
                :height="LANE"
                :targets="trimTargets"
                @select="selectedId = VIDEO"
                @drag="onOtherDrag"
              />
              </div>
              </ElfContextMenuTrigger>
              <ElfContextMenuContent class="w-52">
                <ElfContextMenuItem :disabled="locked" @select="splitVideo">Split at playhead<ElfContextMenuShortcut>S</ElfContextMenuShortcut></ElfContextMenuItem>
                <ElfContextMenuItem :disabled="(!trimmed && videoTrim.loop.value === null) || locked" @select="resetVideo">Reset trim</ElfContextMenuItem>
              </ElfContextMenuContent>
              </ElfContextMenu>
            </div>
          </div>

          <!-- the video's own sound: cut and faded on its own, in step with the picture -->
          <div v-if="originalPcm" class="flex border-b border-border" :style="{ height: `${AUDIO_LANE}px` }">
            <div class="sticky left-0 z-30 flex w-9 shrink-0 cursor-default items-center gap-1.5 border-r border-border bg-card px-1.5 text-[11px] text-muted-foreground sm:w-36" @click="selectedId = SOUND">
              <AudioLines class="mx-auto size-4 shrink-0 sm:mx-0" />
              <span class="hidden min-w-0 flex-1 truncate sm:inline" title="Video sound">Sound</span>
              <span class="hidden shrink-0 items-center sm:flex">
                <TipButton :label="audioSpec.original.muted ? 'Unmute video sound' : 'Mute video sound'" :tip="audioSpec.original.muted ? 'Unmute video sound' : 'Mute video sound'" :pressed="audioSpec.original.muted" small @click.stop="setOriginal({ muted: !audioSpec.original.muted })">
                  <VolumeX v-if="audioSpec.original.muted" class="size-3.5" />
                  <Volume2 v-else class="size-3.5" />
                </TipButton>
                <ElfPopover>
                  <ElfTooltip>
                    <ElfTooltipTrigger as-child>
                      <ElfPopoverTrigger as-child>
                        <ElfButton variant="ghost" size="sm" class="h-6 w-10 px-0 text-[10px] tabular-nums" aria-label="Video sound volume" @click.stop>{{ originalPct }}%</ElfButton>
                      </ElfPopoverTrigger>
                    </ElfTooltipTrigger>
                    <ElfTooltipContent>Video sound volume</ElfTooltipContent>
                  </ElfTooltip>
                  <ElfPopoverContent class="flex w-56 items-center gap-3 p-3">
                    <ElfSlider :model-value="[originalPct]" :min="0" :max="200" :step="1" aria-label="Video sound volume" @update:model-value="setOrig" />
                    <output class="w-10 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{{ originalPct }}%</output>
                  </ElfPopoverContent>
                </ElfPopover>
              </span>
            </div>
            <div class="relative shrink-0 bg-muted/30" :style="{ width: `${contentW}px` }" @pointerdown.self="laneDown">
              <!-- the whole sound, faint: what the cuts leave out stays visible -->
              <div class="pointer-events-none absolute inset-y-1 left-0 overflow-hidden rounded-md border border-dashed border-border" :class="audioSpec.original.muted ? 'opacity-40' : ''" :style="{ width: `${px(srcTotal)}px` }">
                <ClipWaveform class="text-chart-2/55" source="source" :from="0" :to="srcTotal" :width="px(srcTotal)" :height="AUDIO_LANE - 10" :x="0" :vis-from="visFrom" :vis-to="visTo" />
              </div>
              <SoundClip
                :pps="pps"
                :origin="origin"
                :from="soundWin.from"
                :to="soundWin.to"
                :duration="keptLen"
                :height="AUDIO_LANE"
                :selected="selectedId === SOUND"
                :vis-from="visFrom"
                :vis-to="visTo"
                :targets="() => engineTargets(null, true)"
                @select="selectedId = SOUND"
                @drag="onOtherDrag"
              />
            </div>
          </div>

          <!-- added audio: empty drop target, or one row per lane -->
          <div v-if="clips.length === 0" class="flex" :style="{ height: `${AUDIO_LANE}px` }">
            <div class="sticky left-0 z-30 flex w-9 shrink-0 items-center gap-1.5 border-r border-border bg-card px-1.5 text-[11px] text-muted-foreground sm:w-36">
              <Music class="mx-auto size-4 shrink-0 sm:mx-0" />
              <span class="hidden min-w-0 flex-1 truncate sm:inline">Audio</span>
            </div>
            <div class="relative shrink-0 bg-muted/30" :style="{ width: `${contentW}px` }">
              <ElfButton variant="ghost" size="sm" class="sticky left-9 top-1 m-1 h-7 gap-1 border border-dashed border-border px-2 text-xs text-muted-foreground sm:left-36" :disabled="full" @click="picker?.click()">
                <Plus class="size-3.5" />
                Add audio
              </ElfButton>
            </div>
          </div>
          <div v-for="(row, i) in laneRows" :key="i" class="flex border-b border-border last:border-b-0" :style="{ height: `${AUDIO_LANE}px` }">
            <div class="sticky left-0 z-30 flex w-9 shrink-0 items-center gap-1.5 border-r border-border bg-card px-1.5 text-[11px] text-muted-foreground sm:w-36">
              <Music class="mx-auto size-4 shrink-0 sm:mx-0" />
              <span class="hidden min-w-0 flex-1 truncate sm:inline">Audio {{ i + 1 }}</span>
            </div>
            <div class="relative shrink-0 bg-muted/30" :style="{ width: `${contentW}px` }" @pointerdown.self="laneDown">
              <ElfContextMenu v-for="c in row" :key="c.id">
              <ElfContextMenuTrigger as-child>
              <TimelineClip
                :clip="c"
                :pps="pps"
                :height="AUDIO_LANE"
                :selected="isSelected(c.id)"
                :group="audioGroup"
                :audio-len="clipAudioLength(c.id)"
                :origin="origin"
                :timeline-end="clipEnd"
                :min-start="-origin"
                :vis-from="visFrom"
                :vis-to="visTo"
                :targets="() => engineTargets(c.id, false)"
                @select="onSelect"
                @drag="onClipDrag"
              />
              </ElfContextMenuTrigger>
              <ElfContextMenuContent class="w-52">
                <ElfContextMenuItem :disabled="!canSplitAudio(menuIds(c.id))" @select="splitAudio(menuIds(c.id))">Split at playhead<ElfContextMenuShortcut>S</ElfContextMenuShortcut></ElfContextMenuItem>
                <ElfContextMenuItem :disabled="full" @select="duplicateAudio(menuIds(c.id))">Duplicate<ElfContextMenuShortcut>Ctrl+D</ElfContextMenuShortcut></ElfContextMenuItem>
                <ElfContextMenuItem @select="muteAudio(menuIds(c.id))">{{ allMutedAudio(menuIds(c.id)) ? 'Unmute' : 'Mute' }}</ElfContextMenuItem>
                <ElfContextMenuSeparator />
                <ElfContextMenuItem variant="destructive" @select="deleteAudio(menuIds(c.id))">Delete<ElfContextMenuShortcut>Del</ElfContextMenuShortcut></ElfContextMenuItem>
              </ElfContextMenuContent>
              </ElfContextMenu>
            </div>
          </div>

          <!-- over the lanes (not the ruler, which has its own playhead): the cut-off parts dimmed, then the playhead -->
          <div class="pointer-events-none absolute inset-y-0 left-9 top-6 z-20 overflow-hidden sm:left-36" :style="{ width: `${contentW}px` }" aria-hidden="true">
            <div v-if="keptLeft > 0.5" class="absolute inset-y-0 left-0 bg-background/60" :style="{ width: `${keptLeft}px` }" />
            <div v-if="contentW > keptRight + 0.5" class="absolute inset-y-0 bg-background/60" :style="{ left: `${keptRight}px`, right: 0 }" />
            <div v-if="loopRange" class="absolute inset-y-0 bg-primary/[0.08]" :style="{ left: `${(origin + loopRange.start) * pps}px`, width: `${(loopRange.end - loopRange.start) * pps}px` }" />
            <div v-if="snapGuide !== null" class="absolute inset-y-0 w-px bg-primary" :style="{ left: `${snapGuide * pps}px` }" />
            <TimelinePlayhead :pps="pps" :duration="kept" :origin="origin" :knob="false" />
          </div>
        </div>
      </div>

      <!-- one row for whatever is selected, always there so nothing below jumps -->
      <div class="min-h-12 min-w-0 border-t border-border bg-card">
        <MultiInspector v-if="multiKind" :kind="multiKind" :ids="selectedAll" />
        <LookRegionInspector v-else-if="editingLookRegion" :region="editingLookRegion" @select="pickRegion('look', $event, false)" />
        <FxRegionInspector v-else-if="editingFxRegion" :region="editingFxRegion" @select="pickRegion('fx', $event, false)" />
        <TextRegionInspector v-else-if="editingTextRegion" :region="editingTextRegion" @select="pickRegion('text', $event, false)" />
        <SequenceInspector v-else-if="selectedSeq" :clip="selectedSeq" @select="selectedId = $event" />
        <VideoInspector v-else-if="selectedId === VIDEO && !still && !seqActive" @select="selectedId = $event" />
        <SoundInspector v-else-if="selectedId === SOUND && originalPcm" />
        <ClipInspector v-else-if="selectedClip" :clip="selectedClip" @select="selectedId = $event" />
        <StillInspector v-else-if="still" />
        <div v-else class="flex h-full items-center px-2 text-xs tabular-nums text-muted-foreground">{{ status }}</div>
      </div>
    </template>
  </section>
</template>
