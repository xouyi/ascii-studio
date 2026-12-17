import { computed, reactive, ref, shallowRef, toRaw, watch, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import type { Settings } from '../ascii/settings'
import { codeAt, defaultCode, sanitizeCode, type CodeSpec } from '../ascii/codePanel'
import {
  ANALYSIS_RATE, AudioDecodeError, MAX_CLIPS, MAX_CLIP_SECONDS, MAX_GAIN, MAX_NAME_LENGTH, MAX_RULES, REACTIVE_PRESETS,
  MIN_CLIP_DURATION, analyseAsync, audioEnd, captureAnchors, checkAudioFile, clampClip, decodeAudioFile, defaultAudioSpec, duplicateClip as duplicateClipSpec, hasAudibleSource, mixdown,
  INTENSITY_MAX, INTENSITY_MIN, calmMotion, modulateLayers, newId, originalWindow, pcmDuration, presetRules, sanitizeAudioSpec, sanitizeRule, shapeEnvelopes, shiftedCut, shiftedStart, splitClip as splitClipSpec, uniqueClipId, waveformPeaks,
  type AudioClipSpec, type AudioSpec, type Envelopes, type ModulationLayer, type OriginalSpec, type Pcm, type ReactiveRule, type TrimAnchors,
} from '../ascii/audio'
import {
  DEFAULT_REGION_LENGTH, MAX_REGIONS, MIN_REGION_LENGTH, REGION_LOOK_KEYS, TEXT_REGION_LENGTH, activeRegion, fitFades, lookAt, newTextRegion, overlaysAt, placeRegion, regionEnd, sanitizeTextFields,
  type FxRegion, type FxSettings, type LookRegion, type RegionBase, type RegionKind, type TextRegion,
} from '../ascii/regions'
import type { TextFields } from '../ascii/textStyle'
import { sanitizeSettings } from '../ascii/settings'
import { LIVE_FX_KEY, createLiveAnalyser, createLiveShaper, liveEnvelopes, parseLiveFx, type LiveAnalyser } from '../ascii/audio/live'
import { MIN_LOOP } from '../ascii/loopRange'
import { cleanName } from '../ascii/userPresets'
import { matchingPreset } from '../components/reactive/logic'

// The one shared store for the audio feature (module-level state, like useProjects / useExport). The pure rules
// live in src/ascii/audio/*; this file only holds state, wiring and the single Web Audio call (via decodeAudioFile).
//
// Ownership:
//  - the video player code sets `originalPcm` and `timelineDuration` when a source opens / changes (and null / 0 when it closes);
//  - the timeline editor and the Audio FX tab only call the actions below and read the state;
//  - persistence reads `audioSpec`, `clipFiles`, `revision` and restores with `resetAudio`.
// Never write to `audioSpec` fields from components: use the actions (they clamp). Reading and v-model-free display is fine.
// Watchers here never write what they watch (Vue's production build has no recursion guard).

// ------------------------------------------------------------------ state

/** All editable audio state. Persisted as JSON (see sanitizeAudioSpec). Change it through the actions. */
export const audioSpec = reactive<AudioSpec>(defaultAudioSpec())
/**
 * The current video's own decoded sound IN OUTPUT TIME: the part inside the trim, starting at the first kept frame
 * (null: none or not decoded yet). Set by the app shell (zero-copy views on `originalFull`).
 */
export const originalPcm = shallowRef<Pcm | null>(null)
/** The video's own sound of the WHOLE source file (the timeline draws it behind the cut-off parts). Set by the app shell. */
export const originalFull = shallowRef<Pcm | null>(null)
/**
 * The video's trim as the timeline shows it, in seconds of the whole source. `active` is false when nothing is cut
 * (then start = 0, end = total); `total` is 0 for sources without a timeline. Written by the app shell only; change the
 * trim through `transport.setTrim` / `transport.resetTrim`. Engine times (clips, playhead, `timelineDuration`) are
 * relative to `start`: the engine time t is at `start + t` on the ruler. `loop`: the length the video is extended to by playing the
 * kept range again (null = none; then `timelineDuration` is the kept length), `canLoop`: the open source is one video or GIF that can be.
 * Change it through `transport.setLoopLength`. `loopAuto`: the loop follows the end of the last audio clip (see `audioEndTime`) instead of
 * a length set by hand; `transport.setLoopAuto(true)` turns it on, a hand-set length turns it off.
 */
export const videoTrim = { start: ref(0), end: ref(0), total: ref(0), active: ref(false), loop: ref<number | null>(null), loopAuto: ref(false), canLoop: ref(false) }
/**
 * The still-picture side of the timeline. `still`: the open source is a still image (with or without a clock; the timeline
 * panel shows its slim form until the picture has sound). `manual`: the length the user set by hand, null = it follows the
 * audio. Written by the app shell only; change the length through `transport.setStillLength`. The length itself is `timelineDuration`.
 */
export const stillState = { still: ref(false), manual: ref<number | null>(null) }
/** Decoded audio of every clip, by clip id. Replaced with a new Map on every change, never mutated. */
export const clipPcm = shallowRef<Map<string, Pcm>>(new Map())
/** The original files of the clips, by clip id, for persistence. Plain (non-reactive) Map, mutated by the actions. */
export const clipFiles = new Map<string, File | Blob>()
/** Removed clips' decoded audio and files (by clip id), kept so that undo can bring a clip back with its sound. See `restoreAudioSpec`. */
const graveyard = new Map<string, { pcm: Pcm; file?: File | Blob }>()
const GRAVEYARD_MAX = 32
function bury(id: string): void {
  const pcm = clipPcm.value.get(id)
  if (!pcm) return
  graveyard.delete(id)
  graveyard.set(id, { pcm, file: clipFiles.get(id) })
  while (graveyard.size > GRAVEYARD_MAX) graveyard.delete(graveyard.keys().next().value as string)
}
/** The undo history was reset (or another project opened): removed clips can no longer come back, free their audio. */
export function forgetRemovedClips(): void {
  graveyard.clear()
}
/** Length of the timeline in seconds (the current source's trimmed duration). Set by the player code; 0 = no source. */
export const timelineDuration = ref(0)
/** Where the last audio clip ends, in engine seconds (0 without clips). What a looped video follows while `videoTrim.loopAuto` is on. */
export const audioEndTime = computed(() => audioEnd(audioSpec.clips))
/** Playhead in seconds. Written by the timeline UI / player; only used here as the default drop position of new clips. */
export const playhead = ref(0)
/**
 * Analysis of the current mix at ANALYSIS_RATE (60/s), RAW (not shaped by sensitivity/smoothing). Non-null only
 * after an analysis finished: it runs when reactive is enabled or somebody holds `requestAnalysis()`, and the mix has
 * sound. It lags edits by about 0.3 s (debounce) plus the analysis time; the previous result stays until replaced, and
 * becomes null when analysis is no longer wanted or the mix is silent. Preview/export should use `effectiveSettings`.
 */
export const envelopes = shallowRef<Envelopes | null>(null)
/** Bumped (shortly after) every change to `audioSpec`; NOT bumped by resetAudio / clearAudio. Watch it to autosave. */
export const revision = ref(0)
/** True while a file is being decoded. */
export const busy = ref(false)
/** The last user-facing error from decoding or adding a clip ('' = none). Cleared by the next successful add and by clearError(). */
export const error = ref('')

// Preview volume / mute: what is HEARD while editing, never part of an export. Remembered between visits; the preview
// stage applies them to its AudioPlayer.
const VOLUME_KEY = 'ascii-studio:preview-volume'
const MUTE_KEY = 'ascii-studio:preview-muted'
function loadVolume(): number {
  try {
    const raw = localStorage.getItem(VOLUME_KEY)
    const v = Number(raw)
    if (raw !== null && Number.isFinite(v)) return Math.min(1, Math.max(0, v))
  } catch {
    /* storage may be unavailable */
  }
  return 0.8
}
function loadMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1'
  } catch {
    return false
  }
}
/** 0..1. Setting a value above 0 does not unmute by itself: use setPreviewVolume. */
export const previewVolume = ref(loadVolume())
export const previewMuted = ref(loadMuted())
/** Volume from a slider (unmutes when raised above 0). */
export function setPreviewVolume(v: number): void {
  previewVolume.value = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 1))
  if (previewVolume.value > 0) previewMuted.value = false
}
// Reads the two refs, writes only localStorage.
watch([previewVolume, previewMuted], () => {
  try {
    localStorage.setItem(VOLUME_KEY, String(previewVolume.value))
    localStorage.setItem(MUTE_KEY, previewMuted.value ? '1' : '0')
  } catch {
    /* storage may be unavailable */
  }
})

const decoding = ref(0)
/** Bumped by resetAudio: a decode that started before a project switch must not add its clip to the new project. */
let resetEpoch = 0
export const resetCount = (): number => resetEpoch
watch(decoding, (n) => {
  busy.value = n > 0
})
export function clearError(): void {
  error.value = ''
}

// ------------------------------------------------------------------ derived

/** True when something would be heard: unmuted original with sound, or an unmuted clip with audio, and master > 0. */
export const hasAudio = computed(() => hasAudibleSource(audioSpec, originalPcm.value, clipPcm.value, timelineDuration.value > 0 ? timelineDuration.value : undefined))

/** Changes (a new object) exactly when something that affects the mix changes: not on reactive-rule edits. */
const mixSignature = computed(() => ({
  o: originalPcm.value,
  c: clipPcm.value,
  d: timelineDuration.value,
  key: JSON.stringify([audioSpec.masterGain, audioSpec.original, audioSpec.clips]),
}))

let mixCache: { sig: typeof mixSignature.value; pcm: Pcm | null } | null = null
/**
 * The stereo 48 kHz mix of the current state for [0, timelineDuration), or null when nothing is audible or the
 * duration is 0. Memoised: the same object is returned until something audible changes (do not mutate it).
 */
export function currentMix(): Pcm | null {
  const sig = mixSignature.value
  const c = mixCache?.sig // an undo hands back equal content in a new object: compare the fields
  if (mixCache && c && c.key === sig.key && c.o === sig.o && c.c === sig.c && c.d === sig.d) return mixCache.pcm
  const d = timelineDuration.value
  const pcm = d > 0 && hasAudio.value ? mixdown(toRaw(audioSpec), originalPcm.value, clipPcm.value, d) : null
  mixCache = { sig, pcm }
  return pcm
}

// ---- Live Audio FX (VJ mode): the microphone drives `liveFx` instead of the precomputed envelopes. Preview only, see previewSettings.
export type LiveMic = 'off' | 'starting' | 'on'
export const liveMic = ref<LiveMic>('off')
/** The one Audio FX settings object of Live mode; saved in localStorage. */
export const liveFx = reactive<FxSettings>(parseLiveFx(readLiveFx()))
function readLiveFx(): string | null {
  try {
    return localStorage.getItem(LIVE_FX_KEY)
  } catch {
    return null
  }
}
// Reads liveFx, writes only localStorage.
watch(liveFx, () => {
  try {
    localStorage.setItem(LIVE_FX_KEY, JSON.stringify(liveFx))
  } catch {
    /* storage may be unavailable */
  }
}, { deep: true })
/** The latest shaped live values (one-value envelopes), replaced every animation frame while the microphone is on. */
const liveFrame = shallowRef<Envelopes | null>(null)
const liveOn = () => liveMic.value === 'on'
let liveAnalyser: LiveAnalyser | null = null
let liveRaf = 0

/** Starts the microphone. False (and off again) when it is not available or was stopped meanwhile; no-op unless off. */
export async function startLiveMic(): Promise<boolean> {
  if (liveMic.value !== 'off') return liveOn()
  liveMic.value = 'starting'
  const a = createLiveAnalyser()
  liveAnalyser = a
  try {
    await a.start(stopLiveMic)
  } catch {
    if (liveAnalyser === a) stopLiveMic()
    return false
  }
  if (liveAnalyser !== a) return false // switched off while the permission prompt was open
  const shape = createLiveShaper()
  let last = 0
  const tick = (ms: number) => {
    liveRaf = requestAnimationFrame(tick) // the one loop: it ends in stopLiveMic
    const dt = last ? Math.min(0.1, (ms - last) / 1000) : 1 / 60
    last = ms
    liveFrame.value = liveEnvelopes(shape(a.read(ms / 1000), liveFx, dt))
  }
  liveMic.value = 'on'
  liveRaf = requestAnimationFrame(tick)
  return true
}
/** Releases the microphone and ends the loop. Safe at any time. */
export function stopLiveMic(): void {
  cancelAnimationFrame(liveRaf)
  liveRaf = 0
  liveAnalyser?.stop()
  liveAnalyser = null
  liveFrame.value = null
  liveMic.value = 'off'
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', stopLiveMic)

/** `envelopes` with sensitivity and smoothing applied; what the modulator reads. */
export const shapedEnvelopes = computed<Envelopes | null>(() => {
  if (liveMic.value === 'on' && liveFrame.value) return liveFrame.value // a new object every frame: this is also what makes the preview redraw
  const env = envelopes.value
  const fx = activeFx.value
  return env ? shapeEnvelopes(env, { sensitivity: fx?.sensitivity ?? 50, smoothing: fx?.smoothing ?? 40 }) : null
})

// ---- regions: the base look blended with the look region at t, then the Audio FX region at t applied on top.
// There is no global Audio FX any more (`audioSpec.reactive` only survives in old saves, see migrateGlobalFx).

type ShapedFor = (sensitivity: number, smoothing: number) => Envelopes | null
/** Reusable layer slot: modulateLayers reads it synchronously, so no allocation per frame. */
const layerRegion: ModulationLayer = { spec: { intensity: 100, rules: [] }, env: null, weight: 0 }
const layerOne: ModulationLayer[] = [layerRegion]

/** The look at t from base, look regions and Audio FX regions. Pure: `shaped` supplies envelopes per sensitivity / smoothing. */
function resolveLookFx(
  base: Settings, lookRegions: readonly LookRegion[], fxRegions: readonly FxRegion[], shaped: ShapedFor, t: number, timelineEnd?: number,
): Settings {
  const settings = lookRegions.length ? lookAt(base, lookRegions, t, timelineEnd) : base
  const a = fxRegions.length ? activeRegion(fxRegions, t, timelineEnd) : null
  if (!a) return settings
  layerRegion.spec = a.region.fx
  layerRegion.env = shaped(a.region.fx.sensitivity, a.region.fx.smoothing)
  layerRegion.weight = a.weight
  const out = modulateLayers(settings, layerOne, t)
  layerRegion.env = null // do not keep envelopes alive
  return out
}

/** `resolveLookFx` plus the caption active at t (`texts`, on a copy: the look itself never holds it). */
function resolveSettings(
  base: Settings, lookRegions: readonly LookRegion[], fxRegions: readonly FxRegion[], textRegions: readonly TextRegion[], shaped: ShapedFor, t: number, timelineEnd?: number, codeSpec?: CodeSpec | null,
): Settings {
  const s = resolveLookFx(base, lookRegions, fxRegions, shaped, t, timelineEnd)
  const texts = textRegions.length ? overlaysAt(textRegions, t, timelineEnd) : []
  const code = timelineEnd ? codeAt(codeSpec, t, timelineEnd) : null
  return texts.length || code ? { ...s, ...(texts.length ? { texts } : {}), ...(code ? { code } : {}) } : s
}

let shapeRaw: Envelopes | null = null
const shapeCache = new Map<string, Envelopes>()
/** Envelopes of the current analysis shaped for a sensitivity / smoothing pair, cached until a new analysis arrives. */
const liveShaped: ShapedFor = (sensitivity, smoothing) => {
  const env = envelopes.value
  if (!env) return null
  if (env !== shapeRaw) {
    shapeCache.clear()
    shapeRaw = env
  }
  const key = `${sensitivity}|${smoothing}`
  let e = shapeCache.get(key)
  if (!e && shapeCache.size > 8) shapeCache.clear()
  if (!e) shapeCache.set(key, (e = shapeEnvelopes(env, { sensitivity, smoothing })))
  return e
}

/**
 * The look at timeline time `t` (s): the base look with the active look region blended in, then the audio-reactive rules
 * applied (the Audio FX region at t, see resolveSettings). Returns `settings`
 * ITSELF (same object) when no region is active, it has no rules, or no analysis is available yet;
 * otherwise a modified shallow copy. Cheap enough for every frame. The exporter must call it with the same analysis
 * for identical output.
 */
export function effectiveSettings(settings: Settings, t: number): Settings {
  return resolveSettings(settings, audioSpec.lookRegions, audioSpec.fxRegions, audioSpec.textRegions, liveShaped, t, liveEnd(), audioSpec.code)
}
/** The timeline length for `toEnd` regions; undefined while it is unknown (0 during a rebuild): such regions then keep applying. */
function liveEnd(): number | undefined {
  return timelineDuration.value > 0 ? timelineDuration.value : undefined
}

/** True when an enabled Audio FX region has rules to follow (the sound must then be analysed). */
function fxRegionsReact(): boolean {
  return audioSpec.fxRegions.some((r) => r.enabled && r.fx.rules.length > 0)
}
const fxWanted = fxRegionsReact
/**
 * True when an export needs a per-frame look (`captureSettingsAt`): any enabled look region
 * exists, any enabled text region exists, the code panel is on with code, or any enabled Audio FX region has rules.
 */
export function timeVarying(): boolean {
  return fxWanted() || audioSpec.lookRegions.some((r) => r.enabled) || audioSpec.textRegions.some((r) => r.enabled) || !!audioSpec.code?.on
}

const reducedMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null

/**
 * `effectiveSettings` for the LIVE preview: with the system's reduced-motion preference on, zoom, shake and flashes
 * are scaled down to a quarter. Same object as `effectiveSettings` otherwise. Exports use effectiveSettings /
 * captureSettingsAt and are never softened.
 */
export function previewSettings(settings: Settings, t: number): Settings {
  // Live mic on: look and text regions as usual, but liveFx with the live values IN PLACE OF the Audio FX regions.
  const s = liveOn() && liveFrame.value
    ? modulateLayers(resolveSettings(settings, audioSpec.lookRegions, [], audioSpec.textRegions, liveShaped, t, liveEnd(), audioSpec.code), [{ spec: liveFx, env: liveFrame.value, weight: 1 }], t)
    : effectiveSettings(settings, t)
  return reducedMotion?.matches ? calmMotion(s) : s
}

/**
 * For exports: resolves true when the Audio FX of this moment can be applied exactly: either nothing reacts
 * (reactive off and no Audio FX region with rules, or nothing audible to react to) or the analysis of the CURRENT mix is ready (it is
 * run now when it is not, without the 0.3 s debounce). Resolves false when the analysis failed or kept being
 * outdated by edits. Do not export unmodulated when this is false.
 */
export async function ensureAnalysis(): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!fxWanted()) return true
    const mix = currentMix()
    if (!mix) return true
    if (envelopes.value && analysedMix === mix) return true
    cancelAnalysis()
    await runAnalysis()
    if (envelopes.value && analysedMix === currentMix()) return true
  }
  return false
}

/**
 * Freezes the look-over-time of an export: a function `t -> Settings` built from COPIES of `settings`, the look regions,
 * the Audio FX regions, and the shaped envelopes (for every sensitivity / smoothing pair in use)
 * as they are now, so later edits cannot change the export. Returns the same (copied) object for every t where nothing
 * applies. Call it right after ensureAnalysis() resolved, with currentMix(), in the same tick.
 */
export function captureSettingsAt(settings: Settings): (t: number) => Settings {
  const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
  const base = copy(settings)
  const lookRegions = copy(toRaw(audioSpec.lookRegions)) as LookRegion[]
  const fxRegions = copy(toRaw(audioSpec.fxRegions)) as FxRegion[]
  const textRegions = copy(toRaw(audioSpec.textRegions)) as TextRegion[]
  const end = liveEnd() // frozen with the rest
  const codeSpec = copy(toRaw(audioSpec.code ?? null))
  const raw = envelopes.value
  const shaped = new Map<string, Envelopes>()
  if (raw) {
    const pairs: [number, number][] = []
    for (const r of fxRegions) if (r.enabled) pairs.push([r.fx.sensitivity, r.fx.smoothing])
    for (const [sensitivity, smoothing] of pairs) {
      const key = `${sensitivity}|${smoothing}`
      if (!shaped.has(key)) shaped.set(key, shapeEnvelopes(raw, { sensitivity, smoothing }))
    }
  }
  const shapedFor: ShapedFor = (sensitivity, smoothing) => shaped.get(`${sensitivity}|${smoothing}`) ?? null
  return (t) => resolveSettings(base, lookRegions, fxRegions, textRegions, shapedFor, t, end, codeSpec)
}

// Waveform peaks are cached per decoded buffer (weakly) and per request.
const peakCache = new WeakMap<Pcm, Map<string, Float32Array>>()
/**
 * Peaks to draw a waveform of a clip's whole audio (`id`), of the video's own sound inside the trim (`'original'`) or
 * of the video's sound in the whole source file (`'source'`): see waveformPeaks, [min0, max0, min1, max1, ...] for
 * `buckets` slices of [from, to] seconds of that audio (default all of it). Memoised; empty when there is no such audio.
 */
export function peaksFor(id: string | 'original' | 'source', buckets: number, from?: number, to?: number): Float32Array {
  const pcm = id === 'original' ? originalPcm.value : id === 'source' ? originalFull.value : clipPcm.value.get(id)
  if (!pcm) return new Float32Array(0)
  const key = `${buckets}|${from ?? ''}|${to ?? ''}`
  let m = peakCache.get(pcm)
  if (!m) peakCache.set(pcm, (m = new Map()))
  let v = m.get(key)
  if (!v) {
    if (m.size > 24) m.clear()
    m.set(key, (v = waveformPeaks(pcm, buckets, from, to)))
  }
  return v
}

/** Length in seconds of a clip's own audio (0 when unknown). Use it to bound trim handles. */
export function clipAudioLength(id: string): number {
  const p = clipPcm.value.get(id)
  return p ? pcmDuration(p) : 0
}

// ------------------------------------------------------------------ analysis scheduling (debounced, cancellable)

const demand = ref(0)
/** Ask for envelopes even when reactive is off (e.g. to draw a meter). Returns the release function; call it on unmount. */
export function requestAnalysis(): () => void {
  demand.value++
  let released = false
  return () => {
    if (released) return
    released = true
    demand.value--
  }
}
const analysisWanted = computed(() => fxRegionsReact() || demand.value > 0)

let analysisTimer = 0
let analysisToken = 0
function cancelAnalysis(): void {
  clearTimeout(analysisTimer)
  analysisTimer = 0
  analysisToken++
}
/** The mix the current `envelopes` were computed from (identity); null when there are none. */
let analysedMix: Pcm | null = null
async function runAnalysis(): Promise<void> {
  analysisTimer = 0
  const mine = ++analysisToken
  const mix = currentMix()
  if (!mix) {
    envelopes.value = null
    analysedMix = null
    return
  }
  try {
    const env = await analyseAsync(mix, ANALYSIS_RATE, () => mine !== analysisToken)
    if (env && mine === analysisToken) {
      envelopes.value = env
      analysedMix = mix
    }
  } catch (e) {
    console.warn('Audio analysis failed.', e)
  }
}
function scheduleAnalysis(): void {
  cancelAnalysis()
  if (!analysisWanted.value) {
    envelopes.value = null
    analysedMix = null
    return
  }
  analysisTimer = window.setTimeout(() => void runAnalysis(), 300)
}
// Both sources are read-only here; scheduleAnalysis writes `envelopes`, which neither watches.
// Per-source compare (key is a string), so an undo that changes nothing audible does not re-analyse.
watch([() => mixSignature.value.key, originalPcm, clipPcm, timelineDuration], scheduleAnalysis)
watch(analysisWanted, scheduleAnalysis)

// Revision: a string getter, so it only fires when the spec's content really changed.
let lastSpecSig = JSON.stringify(audioSpec)
watch(
  () => JSON.stringify(audioSpec),
  (sig) => {
    if (sig === lastSpecSig) return
    lastSpecSig = sig
    revision.value++
  },
)

// ------------------------------------------------------------------ clip actions

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, Number.isFinite(v) ? v : a))
const findClip = (id: string) => audioSpec.clips.find((c) => c.id === id)
const takenIds = () => new Set(audioSpec.clips.map((c) => c.id))

function shareBuffer(from: string, to: string): void {
  const pcm = clipPcm.value.get(from)
  if (pcm) clipPcm.value = new Map(clipPcm.value).set(to, pcm)
  const f = clipFiles.get(from)
  if (f) clipFiles.set(to, f)
}

/**
 * Decodes an audio file (or a video's soundtrack) and adds it as a clip at the playhead (or 0), full length, gain 1,
 * no fades. Returns the new clip, or null with `error` set (not audio, undecodable, too large or long, no room: max
 * MAX_CLIPS clips). Sets `busy` while decoding. This is the only function here that uses Web Audio.
 */
export async function addClipFromFile(file: File | Blob): Promise<AudioClipSpec | null> {
  error.value = ''
  if (audioSpec.clips.length >= MAX_CLIPS) {
    error.value = `Up to ${MAX_CLIPS} audio clips can be added.`
    return null
  }
  const name = (file as File).name ?? ''
  const problem = checkAudioFile({ name, type: file.type, size: file.size })
  if (problem) {
    error.value = problem
    return null
  }
  decoding.value++
  const epoch = resetEpoch
  let pcm: Pcm
  try {
    pcm = await decodeAudioFile(file)
  } catch (e) {
    if (epoch === resetEpoch) error.value = e instanceof AudioDecodeError ? e.message : 'The audio could not be read.'
    return null
  } finally {
    decoding.value--
  }
  if (epoch !== resetEpoch) return null // another project was opened meanwhile
  if (audioSpec.clips.length >= MAX_CLIPS) {
    error.value = `Up to ${MAX_CLIPS} audio clips can be added.`
    return null
  }
  const len = pcmDuration(pcm)
  const clip = clampClip(
    {
      id: uniqueClipId(takenIds()),
      name: name.trim().slice(0, MAX_NAME_LENGTH) || 'Audio',
      start: playhead.value,
      offset: 0,
      duration: Math.min(len, MAX_CLIP_SECONDS),
      gain: 1,
      fadeIn: 0,
      fadeOut: 0,
      muted: false,
    },
    len,
  )
  clipPcm.value = new Map(clipPcm.value).set(clip.id, pcm)
  clipFiles.set(clip.id, file)
  audioSpec.clips.push(clip)
  transportHandlers.clipAdded?.()
  return audioSpec.clips[audioSpec.clips.length - 1]!
}

export function removeClip(id: string): void {
  const i = audioSpec.clips.findIndex((c) => c.id === id)
  if (i < 0) return
  audioSpec.clips.splice(i, 1)
  bury(id)
  if (clipPcm.value.has(id)) {
    const m = new Map(clipPcm.value)
    m.delete(id)
    clipPcm.value = m
  }
  clipFiles.delete(id)
}

/**
 * Applies a patch with clamping: start >= 0, offset >= 0, offset + duration <= the clip audio's length, duration >=
 * 0.05 s, gain 0..2, fades 0..duration. `id` cannot change. Returns the clip as stored, or null for an unknown id.
 */
export function updateClip(id: string, patch: Partial<Omit<AudioClipSpec, 'id'>>): AudioClipSpec | null {
  const c = findClip(id)
  if (!c) return null
  const { id: _ignored, ...rest } = patch as Partial<AudioClipSpec>
  void _ignored
  const len = clipPcm.value.has(id) ? pcmDuration(clipPcm.value.get(id)!) : undefined
  const clean: Partial<AudioClipSpec> = {}
  for (const [k, v] of Object.entries(rest)) if (v !== undefined && k in c) (clean as Record<string, unknown>)[k] = v
  if (typeof clean.name === 'string') clean.name = clean.name.slice(0, MAX_NAME_LENGTH) || c.name
  Object.assign(c, clampClip({ ...c, ...clean }, len))
  return c
}

/** Cuts a clip in two at timeline time `t` (s); the pieces sound like the original. Returns the right-hand piece, or null (unknown id, too close to an end, no room). */
export function splitClip(id: string, t: number): AudioClipSpec | null {
  const i = audioSpec.clips.findIndex((c) => c.id === id)
  if (i < 0 || audioSpec.clips.length >= MAX_CLIPS) return null
  const parts = splitClipSpec(audioSpec.clips[i]!, t, uniqueClipId(takenIds()))
  if (!parts) return null
  shareBuffer(id, parts[1].id)
  audioSpec.clips.splice(i, 1, parts[0], parts[1])
  return audioSpec.clips[i + 1]!
}

/** Copies a clip right after itself. Returns the copy, or null (unknown id, no room). Copies share the audio buffer and file. */
export function duplicateClip(id: string): AudioClipSpec | null {
  const i = audioSpec.clips.findIndex((c) => c.id === id)
  if (i < 0 || audioSpec.clips.length >= MAX_CLIPS) return null
  const copy = duplicateClipSpec(audioSpec.clips[i]!, uniqueClipId(takenIds()))
  shareBuffer(id, copy.id)
  audioSpec.clips.splice(i + 1, 0, copy)
  return audioSpec.clips[i + 1]!
}

// ------------------------------------------------------------------ regions

/** The reactive base settings object of the app shell (App.vue sets it once). New look regions start as a copy of it. */
export const baseLook: ShallowRef<Settings | null> = shallowRef(null)
/** The region the side panel edits and the inspector row shows; null = the base look. */
export const selectedRegion: Ref<{ kind: RegionKind; id: string } | null> = ref(null)

type AnyRegion = LookRegion | FxRegion | TextRegion
function regionList(kind: RegionKind): AnyRegion[] {
  return kind === 'look' ? audioSpec.lookRegions : kind === 'fx' ? audioSpec.fxRegions : audioSpec.textRegions
}
/** Fade in / out (s) of a new text: the default animation needs a length. */
const TEXT_FADE = 0.3
const ID_PREFIX: Record<RegionKind, string> = { look: 'lr', fx: 'fr', text: 'tr' }
function findRegion(kind: RegionKind, id: string): AnyRegion | undefined {
  return regionList(kind).find((r) => r.id === id)
}

export function selectRegion(kind: RegionKind, id: string): void {
  selectedRegion.value = findRegion(kind, id) ? { kind, id } : null
}
export function clearRegionSelection(): void {
  selectedRegion.value = null
}
// Reads the selection and the spec, writes the selection only when its region is gone (then the source turns false: it stops).
watch(
  () => !!selectedRegion.value && !findRegion(selectedRegion.value.kind, selectedRegion.value.id),
  (gone) => {
    if (gone) selectedRegion.value = null
  },
  { flush: 'sync' },
)

/** The selected look region (the reactive object inside audioSpec), or null. Its `.look` is what the Look / Presets tab edits. */
export const editingLookRegion: ComputedRef<LookRegion | null> = computed(() => {
  const s = selectedRegion.value
  return s && s.kind === 'look' ? (audioSpec.lookRegions.find((r) => r.id === s.id) ?? null) : null
})
export const editingTextRegion: ComputedRef<TextRegion | null> = computed(() => {
  const s = selectedRegion.value
  return s && s.kind === 'text' ? (audioSpec.textRegions.find((r) => r.id === s.id) ?? null) : null
})
export const editingFxRegion: ComputedRef<FxRegion | null> = computed(() => {
  const s = selectedRegion.value
  return s && s.kind === 'fx' ? (audioSpec.fxRegions.find((r) => r.id === s.id) ?? null) : null
})
/** The Audio FX region the playhead is inside (start <= t < end; the very end of the timeline counts for the last one), or null. */
function fxRegionAt(t: number): FxRegion | null {
  const end = timelineDuration.value
  return audioSpec.fxRegions.find((r) => {
    const e = endOf(r)
    return t >= r.start && (t < e || (t <= e && e >= end - 1e-6))
  }) ?? null
}
/** What the Audio FX tab edits: the selected FX region's `fx`, else the FX region under the playhead, else null (no Audio FX there). */
export const activeFx: ComputedRef<FxSettings | null> = computed(() => (liveOn() ? liveFx : (editingFxRegion.value ?? fxRegionAt(transport.time.value))?.fx ?? null))
/** The Audio FX region `activeFx` belongs to (selected, else under the playhead), or null. Read by the side panel banner. */
export const activeFxRegion: ComputedRef<FxRegion | null> = computed(() => (liveOn() ? null : (editingFxRegion.value ?? fxRegionAt(transport.time.value))))

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(toRaw(v))) as T
/** Region end limit: the timeline's length (before a source is open, any time). */
const regionMax = () => (timelineDuration.value > 0 ? timelineDuration.value : Infinity)
/** Where a region ends now: the timeline's end for a `toEnd` region (its stored end while the length is unknown), else its own end. */
export const effectiveRegionEnd = (r: { end: number; toEnd: boolean }): number => endOf(r)
const endOf = (r: { end: number; toEnd: boolean }): number => regionEnd(r, timelineDuration.value > 0 ? timelineDuration.value : r.end)
/** Within this many seconds of the timeline's end counts as "at the end". */
const END_TOL = 0.02
const atEnd = (end: number): boolean => timelineDuration.value > 0 && Math.abs(end - timelineDuration.value) < END_TOL
/** An edit of a region happened: the one-time `toEnd` migration of an old save must not run after this. */
function touched(): void {
  legacyToEnd = false
}
/** Fades fitted to the region as it is now (a `toEnd` region: up to the timeline's end). */
function fitRegion(r: AnyRegion): void {
  const v = { start: r.start, end: Math.max(endOf(r), r.start + MIN_REGION_LENGTH), fadeIn: r.fadeIn, fadeOut: r.fadeOut }
  fitFades(v)
  r.fadeIn = v.fadeIn
  r.fadeOut = v.fadeOut
}

function insertSorted(kind: RegionKind, r: AnyRegion): AnyRegion {
  const list = regionList(kind)
  let i = list.findIndex((x) => x.start > r.start)
  if (i < 0) i = list.length
  list.splice(i, 0, r as never)
  return list[i]!
}
const takenRegionIds = () => new Set<string>([...audioSpec.lookRegions, ...audioSpec.fxRegions, ...audioSpec.textRegions].map((r) => r.id))

function freshRules(rules: readonly Omit<ReactiveRule, 'id'>[]): ReactiveRule[] {
  const taken = new Set<string>()
  const out: ReactiveRule[] = []
  for (const x of rules) {
    if (out.length >= MAX_RULES) break
    const clean = sanitizeRule({ ...x, id: 'x' })
    if (!clean) continue
    clean.id = newId('r', taken)
    taken.add(clean.id)
    out.push(clean)
  }
  return out
}

/**
 * New region at `at` (default: the playhead), DEFAULT_REGION_LENGTH long or as long as the free gap allows (moved to the next
 * free gap when `at` is inside a region). A look region starts as a copy of the base look, an FX region has the 'club' preset's
 * rules. Returns the id, or null (no room, MAX_REGIONS, no timeline). Does not select it.
 */
export function addRegion(kind: RegionKind, at: number = transport.time.value): string | null {
  const max = timelineDuration.value
  if (!(max > 0) || regionList(kind).length >= MAX_REGIONS) return null
  const span = placeRegion(regionList(kind).map((r) => ({ start: r.start, end: endOf(r) })), at, kind === 'text' ? TEXT_REGION_LENGTH : DEFAULT_REGION_LENGTH, max)
  if (!span) return null
  const id = newId(ID_PREFIX[kind], takenRegionIds())
  const base: RegionBase = { id, name: '', start: span.start, end: span.end, fadeIn: 0, fadeOut: 0, enabled: true, toEnd: atEnd(span.end) }
  if (kind === 'text') base.fadeIn = base.fadeOut = TEXT_FADE
  fitFades(base)
  touched()
  if (kind === 'look') {
    return insertSorted('look', { ...base, look: sanitizeSettings(baseLook.value) } satisfies LookRegion) ? id : null
  }
  if (kind === 'text') insertSorted('text', newTextRegion(base))
  else insertSorted('fx', { ...base, fx: clubFx() } satisfies FxRegion)
  return id
}

/** Changes text fields of a text region (mode, text, position, style); everything is validated like a saved one. */
export function updateText(id: string, patch: Partial<TextFields>): void {
  const r = audioSpec.textRegions.find((x) => x.id === id)
  if (!r) return
  touched()
  Object.assign(r, sanitizeTextFields({ ...r, ...patch }))
}

/** Changes the code panel (validated like a saved one). The history settles 450 ms after the last change, so a typing burst is one undo step. */
export function updateCode(patch: Partial<CodeSpec>): void {
  audioSpec.code = sanitizeCode({ ...(audioSpec.code ?? defaultCode()), ...patch })
}

/** The starting Audio FX of a region made with a button: the 'club' preset. */
function clubFx(): FxSettings {
  const club = REACTIVE_PRESETS.find((p) => p.id === 'club')
  return { intensity: 100, sensitivity: club?.sensitivity ?? 50, smoothing: club?.smoothing ?? 40, rules: freshRules(club?.rules ?? []) }
}

/** The free gap around `t` in a list of regions: from the end of the one before to the start of the one after (or the timeline's end). */
function gapAround(list: readonly { start: number; end: number }[], t: number, max: number): { start: number; end: number } {
  let lo = 0
  let hi = max
  for (const x of list) {
    if (x.end <= t) lo = Math.max(lo, x.end)
    else if (x.start > t) hi = Math.min(hi, x.start)
  }
  return { start: lo, end: hi }
}

/**
 * Creates an Audio FX region that fills the whole free gap around the playhead (the whole timeline when there is none yet),
 * with `fx` (default: no rules), selects it and returns its id. Null when there is no timeline, no room or MAX_REGIONS.
 */
function createFxRegionHere(fx?: FxSettings): string | null {
  const max = timelineDuration.value
  if (!(max > 0) || audioSpec.fxRegions.length >= MAX_REGIONS) return null
  const gap = gapAround(audioSpec.fxRegions.map((x) => ({ start: x.start, end: endOf(x) })), Math.min(Math.max(0, transport.time.value), max), max)
  if (gap.end - gap.start < MIN_REGION_LENGTH - 1e-9) return null
  const id = newId('fr', takenRegionIds())
  const r: FxRegion = {
    id, name: '', start: gap.start, end: gap.end, fadeIn: 0, fadeOut: 0, enabled: true, toEnd: atEnd(gap.end),
    fx: fx ?? { intensity: 100, sensitivity: 50, smoothing: 40, rules: [] },
  }
  touched()
  insertSorted('fx', r)
  selectRegion('fx', id)
  return id
}

/** "Add Audio FX region" of the Audio FX tab: fills the free gap around the playhead, starts as the 'club' preset, is selected. */
export function addFxRegionHere(): string | null {
  return createFxRegionHere(clubFx())
}

/**
 * The Audio FX region an edit without a selected region goes to: the selected one, else the one under the playhead, else a NEW
 * one that fills the free gap around the playhead (the whole timeline when there are none). It is selected. Null when no region
 * can exist (no timeline, no room, MAX_REGIONS). Creates the region as an empty one: the caller fills it.
 */
export function fxTargetForEdit(): string | null {
  const have = activeFxRegion.value
  if (have) {
    if (!editingFxRegion.value) selectRegion('fx', have.id)
    return have.id
  }
  return createFxRegionHere()
}

/**
 * Clamped: no overlap with neighbours, inside [0, timelineDuration], min length, fades fitted. `toEnd` follows the edit: an end
 * (typed, dragged or moved) on the timeline's end sets it, any other end clears it; `toEnd` in the patch wins (true only when
 * the region can reach the end without overlapping). Only a direct edit of this region ever changes its stored start / end.
 */
export function updateRegion(kind: RegionKind, id: string, patch: Partial<Pick<RegionBase, 'name' | 'start' | 'end' | 'fadeIn' | 'fadeOut' | 'enabled' | 'toEnd'>>): void {
  const r = findRegion(kind, id)
  if (!r) return
  touched()
  if (patch.name !== undefined) r.name = cleanName(patch.name)
  if (patch.enabled !== undefined) r.enabled = patch.enabled === true
  if (patch.start !== undefined || patch.end !== undefined || patch.toEnd !== undefined) {
    const cur = endOf(r)
    // The free gap the region sits in.
    const mid = (r.start + cur) / 2
    let lo = 0
    let hi = regionMax()
    for (const x of regionList(kind)) {
      if (x === r) continue
      const xe = endOf(x)
      if ((x.start + xe) / 2 <= mid) lo = Math.max(lo, xe)
      else hi = Math.min(hi, x.start)
    }
    hi = Math.max(hi, lo + MIN_REGION_LENGTH)
    let start = r.start
    let end = cur
    if (patch.start !== undefined && Number.isFinite(patch.start)) start = clamp(patch.start, lo, patch.end !== undefined ? hi - MIN_REGION_LENGTH : Math.max(lo, cur - MIN_REGION_LENGTH))
    if (patch.end !== undefined && Number.isFinite(patch.end)) end = clamp(patch.end, start + MIN_REGION_LENGTH, hi)
    if (end - start < MIN_REGION_LENGTH) end = start + MIN_REGION_LENGTH
    let toEnd = patch.start !== undefined || patch.end !== undefined ? atEnd(end) : r.toEnd
    if (patch.toEnd === false) toEnd = false
    else if (patch.toEnd === true && timelineDuration.value > 0 && hi >= timelineDuration.value - END_TOL && timelineDuration.value - start >= MIN_REGION_LENGTH - 1e-9) {
      toEnd = true
      end = timelineDuration.value
    }
    r.start = start
    r.end = toEnd && timelineDuration.value > 0 ? Math.max(timelineDuration.value, start + MIN_REGION_LENGTH) : end
    r.toEnd = toEnd
  }
  if (patch.fadeIn !== undefined) r.fadeIn = Number.isFinite(patch.fadeIn) ? Math.max(0, patch.fadeIn) : r.fadeIn
  if (patch.fadeOut !== undefined) r.fadeOut = Number.isFinite(patch.fadeOut) ? Math.max(0, patch.fadeOut) : r.fadeOut
  fitRegion(r)
}

/** Sets a region's length (s): end = start + length, within the free gap and the timeline. */
export function setRegionLength(kind: RegionKind, id: string, length: number): void {
  const r = findRegion(kind, id)
  if (r && Number.isFinite(length)) updateRegion(kind, id, { end: r.start + length })
}

export function removeRegion(kind: RegionKind, id: string): void {
  const list = regionList(kind)
  const i = list.findIndex((r) => r.id === id)
  if (i < 0) return
  touched()
  list.splice(i, 1)
  const s = selectedRegion.value
  if (s && s.kind === kind && s.id === id) selectedRegion.value = null
}

/** Copy placed in the next free gap after the region (shorter when the gap is). Null when no room. */
export function duplicateRegion(kind: RegionKind, id: string): string | null {
  const r = findRegion(kind, id)
  const max = timelineDuration.value
  if (!r || !(max > 0) || regionList(kind).length >= MAX_REGIONS) return null
  const span = placeRegion(regionList(kind).map((x) => ({ start: x.start, end: endOf(x) })), endOf(r), endOf(r) - r.start, max)
  if (!span) return null
  touched()
  const copy = clone(r) as AnyRegion
  copy.id = newId(ID_PREFIX[kind], takenRegionIds())
  copy.start = span.start
  copy.end = span.end
  copy.toEnd = atEnd(span.end)
  fitRegion(copy)
  insertSorted(kind, copy)
  return copy.id
}

/** Cuts at t (engine seconds): the region keeps [start, t), a new one gets [t, end). Null when t is not inside (MIN_REGION_LENGTH on both sides). */
export function splitRegion(kind: RegionKind, id: string, t: number): string | null {
  const r = findRegion(kind, id)
  if (!r || !Number.isFinite(t) || regionList(kind).length >= MAX_REGIONS) return null
  const end = endOf(r)
  if (t - r.start < MIN_REGION_LENGTH - 1e-9 || end - t < MIN_REGION_LENGTH - 1e-9) return null
  touched()
  const right = clone(r) as AnyRegion
  right.id = newId(ID_PREFIX[kind], takenRegionIds())
  right.start = t
  right.end = end // inherits `toEnd` from the original
  right.fadeIn = 0
  fitRegion(right)
  r.end = t
  r.toEnd = false
  r.fadeOut = 0
  fitRegion(r)
  insertSorted(kind, right)
  return right.id
}

/** Replaces the look of a look region (only REGION_LOOK_KEYS are taken) and optionally its name. */
export function setRegionLook(id: string, look: Settings, name?: string): void {
  const r = audioSpec.lookRegions.find((x) => x.id === id)
  if (!r) return
  const clean = sanitizeSettings(look) as unknown as Record<string, unknown>
  const target = r.look as unknown as Record<string, unknown>
  for (const k of REGION_LOOK_KEYS) target[k] = clean[k]
  if (name !== undefined) r.name = cleanName(name)
}

/**
 * Replaces the rules (and sensitivity / smoothing / intensity when given) of an FX region, or of the GLOBAL Audio FX when
 * regionId is null (then see fxTargetForEdit). `name` (regions only) becomes the region's name.
 */
export function applyFxTo(
  regionId: string | null,
  p: { rules: readonly Omit<ReactiveRule, 'id'>[]; sensitivity?: number; smoothing?: number; intensity?: number },
  name?: string,
): void {
  const id = regionId ?? (liveOn() ? null : fxTargetForEdit())
  const region = id === null ? null : audioSpec.fxRegions.find((x) => x.id === id)
  if (!region && !(regionId === null && liveOn())) return
  const target: FxSettings = region ? region.fx : liveFx
  target.rules.splice(0, target.rules.length, ...freshRules(p.rules))
  if (p.sensitivity !== undefined) target.sensitivity = clamp(p.sensitivity, 0, 100)
  if (p.smoothing !== undefined) target.smoothing = clamp(p.smoothing, 0, 100)
  if (p.intensity !== undefined) target.intensity = clamp(p.intensity, INTENSITY_MIN, INTENSITY_MAX)
  if (name !== undefined && region) region.name = cleanName(name)
}

// ---- one model: no global Audio FX. Old saves with the global switch on become Audio FX regions.

/**
 * An old project whose global Audio FX are on (with rules) gets them as Audio FX regions filling every free gap of the timeline
 * (one region over the whole timeline when there are no regions), named after the matching built-in preset, then the global
 * switch is turned off for good: that flag is what makes it run once, so a region the user deletes later is never brought back.
 * Needs the timeline's length, so it runs when a project is restored and when `timelineDuration` becomes known.
 */
export function migrateGlobalFx(): void {
  const g = audioSpec.reactive
  const max = timelineDuration.value
  if (!(max > 0) || !g.enabled || g.rules.length === 0) return
  const presetId = matchingPreset(g.rules, REACTIVE_PRESETS)
  const name = REACTIVE_PRESETS.find((p) => p.id === presetId)?.label ?? ''
  touched()
  const gaps: { start: number; end: number }[] = []
  let cursor = 0
  for (const x of [...audioSpec.fxRegions].sort((a, b) => a.start - b.start)) {
    if (x.start > cursor) gaps.push({ start: cursor, end: Math.min(x.start, max) })
    cursor = Math.max(cursor, endOf(x))
  }
  if (cursor < max) gaps.push({ start: cursor, end: max })
  for (const gap of gaps) {
    if (audioSpec.fxRegions.length >= MAX_REGIONS) break
    if (gap.end - gap.start < MIN_REGION_LENGTH - 1e-9) continue
    insertSorted('fx', {
      id: newId('fr', takenRegionIds()), name: cleanName(name), start: gap.start, end: gap.end, fadeIn: 0, fadeOut: 0, enabled: true, toEnd: atEnd(gap.end),
      fx: { intensity: g.intensity, sensitivity: g.sensitivity, smoothing: g.smoothing, rules: freshRules(g.rules) },
    } satisfies FxRegion)
  }
  g.enabled = false
}

/** True from loading an old save (regions without `toEnd`) until the one-time migration ran or the user edited a region. */
let legacyToEnd = false
/**
 * Old saves have no `toEnd`: once the timeline's length is known, the last region of each kind that ends on it (within 0.05 s)
 * becomes `toEnd`. Runs once per load (the flag is cleared here, by any region edit and by undo / redo).
 */
export function migrateToEnd(): void {
  const max = timelineDuration.value
  if (!legacyToEnd || !(max > 0)) return
  legacyToEnd = false
  for (const list of [audioSpec.lookRegions, audioSpec.fxRegions, audioSpec.textRegions] as AnyRegion[][]) {
    const last = list[list.length - 1]
    if (last && Math.abs(last.end - max) < 0.05) last.toEnd = true
  }
}

// Reads the length only; writes `audioSpec`, which it does not watch. No region is ever shortened by a length change: `toEnd`
// regions read the length when evaluated.
watch(timelineDuration, () => {
  migrateGlobalFx()
  migrateToEnd()
})

// ------------------------------------------------------------------ mix / reactive actions

/** Length (s) of the video's own sound in output time (0 without one). */
function soundLength(): number {
  return originalPcm.value ? pcmDuration(originalPcm.value) : Math.max(0, timelineDuration.value)
}
/** Gain (clamped to 0..2), mute and fades (clamped to the audible length) of the video's own sound. The cuts have setOriginalCut. */
export function setOriginal(patch: Partial<Pick<OriginalSpec, 'gain' | 'muted' | 'fadeIn' | 'fadeOut'>>): void {
  const o = audioSpec.original
  if (patch.gain !== undefined) o.gain = clamp(patch.gain, 0, MAX_GAIN)
  if (patch.muted !== undefined) o.muted = patch.muted === true
  const w = originalWindow(o, soundLength())
  const len = Math.max(0, w.to - w.from)
  if (patch.fadeIn !== undefined) o.fadeIn = clamp(patch.fadeIn, 0, len)
  if (patch.fadeOut !== undefined) o.fadeOut = clamp(patch.fadeOut, 0, len)
}
/**
 * Where the video's own sound is audible, in seconds of the timeline: `null` = from the start / to the end. A cut at an
 * end is stored as null, the sound keeps at least MIN_CLIP_DURATION, fades are limited to what is left.
 */
export function setOriginalCut(from: number | null, to: number | null): void {
  const dur = soundLength()
  let f = from === null || !Number.isFinite(from) || from <= 1e-3 ? null : clamp(from, 0, dur)
  let t = to === null || !Number.isFinite(to) || to >= dur - 1e-3 ? null : clamp(to, 0, dur)
  const a = f ?? 0
  const b = t ?? dur
  if (b - a < MIN_CLIP_DURATION) {
    if (t !== null) t = Math.min(dur, a + MIN_CLIP_DURATION)
    else f = Math.max(0, b - MIN_CLIP_DURATION)
  }
  const o = audioSpec.original
  o.from = f
  o.to = t
  const w = originalWindow(o, dur)
  const len = Math.max(0, w.to - w.from)
  o.fadeIn = Math.min(o.fadeIn, len)
  o.fadeOut = Math.min(o.fadeOut, len)
}

/** Where every clip and the sound's cut are now: take it when a trim gesture starts, hand it to shiftAudio on every step. */
export function anchorAudio(): TrimAnchors {
  const anchors = captureAnchors(toRaw(audioSpec))
  regionAnchors.set(anchors, {
    look: audioSpec.lookRegions.map((r) => ({ id: r.id, start: r.start, end: r.end })),
    fx: audioSpec.fxRegions.map((r) => ({ id: r.id, start: r.start, end: r.end })),
    text: audioSpec.textRegions.map((r) => ({ id: r.id, start: r.start, end: r.end })),
  })
  return anchors
}
/** Where the regions were when a trim gesture started (kept beside the clip anchors, which have no room for them). */
const regionAnchors = new WeakMap<TrimAnchors, { look: { id: string; start: number; end: number }[]; fx: { id: string; start: number; end: number }[]; text: { id: string; start: number; end: number }[] }>()
/** Regions follow the picture like clips: start/end - delta, from the anchors, start >= 0, never overlapping, kept (min length). A `toEnd` region keeps ending with the timeline. */
function shiftRegions<T extends RegionBase>(list: T[], anchors: { id: string; start: number; end: number }[], delta: number, newDuration: number): void {
  const at = new Map(anchors.map((a) => [a.id, a]))
  let cursor = 0
  for (const r of list) {
    const a = at.get(r.id)
    if (!a) continue
    r.start = Math.max(a.start - delta, cursor)
    r.end = Math.max(r.toEnd && newDuration > 0 ? newDuration : a.end - delta, r.start + MIN_REGION_LENGTH)
    cursor = r.end
    fitFades(r)
  }
}
/**
 * The video's first kept frame moved by `delta` s (later = positive) and the kept range now lasts `newDuration`: every clip
 * and the sound's cut stay on the same picture (start - delta; see shiftedStart / shiftedCut). Always computed from the
 * anchors, so a handle dragged back lands exactly where things were. One coherent write; no watcher is involved.
 */
export function shiftAudio(anchors: TrimAnchors, delta: number, newDuration: number): void {
  const starts = new Map(anchors.clips.map((c) => [c.id, c.start]))
  for (const c of audioSpec.clips) {
    const s = starts.get(c.id)
    if (s !== undefined) c.start = shiftedStart(s, delta)
  }
  const cut = shiftedCut(anchors.from, anchors.to, delta, newDuration)
  audioSpec.original.from = cut.from
  audioSpec.original.to = cut.to
  const ra = regionAnchors.get(anchors)
  if (ra) {
    shiftRegions(audioSpec.lookRegions, ra.look, delta, newDuration)
    shiftRegions(audioSpec.fxRegions, ra.fx, delta, newDuration)
    shiftRegions(audioSpec.textRegions, ra.text, delta, newDuration)
  }
}

/** intensity (0..300) / sensitivity (0..100) / smoothing (0..100) of the Audio FX region being edited (see fxTargetForEdit). Rules have their own actions. */
export function setReactive(patch: Partial<Pick<FxSettings, 'intensity' | 'sensitivity' | 'smoothing'>>): void {
  const r = fxForEdit()
  if (!r) return
  if (patch.intensity !== undefined) r.intensity = clamp(patch.intensity, INTENSITY_MIN, INTENSITY_MAX)
  if (patch.sensitivity !== undefined) r.sensitivity = clamp(patch.sensitivity, 0, 100)
  if (patch.smoothing !== undefined) r.smoothing = clamp(patch.smoothing, 0, 100)
}

/** The `fx` of the region fxTargetForEdit() picks or creates. */
function fxForEdit(): FxSettings | null {
  if (liveOn()) return liveFx
  const id = fxTargetForEdit()
  return id === null ? null : (audioSpec.fxRegions.find((r) => r.id === id)?.fx ?? null)
}

/** Adds a rule (amount clamped to -100..100) to the Audio FX region being edited. Returns it, or null when invalid, full or no region can exist. */
export function addRule(rule: Omit<ReactiveRule, 'id'>): ReactiveRule | null {
  const rules = fxForEdit()?.rules
  if (!rules) return null
  if (rules.length >= MAX_RULES) return null
  const clean = sanitizeRule({ ...rule, id: 'x' })
  if (!clean) return null
  clean.id = newId('r', new Set(rules.map((r) => r.id)))
  rules.push(clean)
  return rules[rules.length - 1]!
}
export function updateRule(id: string, patch: Partial<Omit<ReactiveRule, 'id'>>): ReactiveRule | null {
  const r = activeFx.value?.rules.find((x) => x.id === id)
  if (!r) return null
  const clean = sanitizeRule({ ...r, ...patch })
  if (!clean) return r
  r.band = clean.band
  r.target = clean.target
  r.amount = clean.amount
  return r
}
export function removeRule(id: string): void {
  const rules = activeFx.value?.rules
  if (!rules) return
  const i = rules.findIndex((r) => r.id === id)
  if (i >= 0) rules.splice(i, 1)
}
/**
 * Replaces the rules of the Audio FX region being edited (see fxTargetForEdit) with a REACTIVE_PRESETS entry (by id or label)
 * and applies its sensitivity/smoothing. False when unknown or when no region can exist.
 */
export function applyReactivePreset(name: string): boolean {
  const key = name.trim().toLowerCase()
  const p = REACTIVE_PRESETS.find((x) => x.id === key || x.label.toLowerCase() === key)
  if (!p) return false
  const r = fxForEdit()
  if (!r) return false
  r.rules.splice(0, r.rules.length, ...presetRules(p))
  if (p.sensitivity !== undefined) r.sensitivity = p.sensitivity
  if (p.smoothing !== undefined) r.smoothing = p.smoothing
  return true
}

// ------------------------------------------------------------------ reset

/** True when a raw (unsanitised) spec has a region without the `toEnd` field. */
function hasLegacyRegions(spec: unknown): boolean {
  const o = spec && typeof spec === 'object' ? (spec as Record<string, unknown>) : {}
  return [o.lookRegions, o.fxRegions].some((l) => Array.isArray(l) && l.some((r) => r && typeof r === 'object' && typeof (r as Record<string, unknown>).toEnd !== 'boolean'))
}

/**
 * Project switch / restore: replaces the spec with `sanitizeAudioSpec(spec)` (defaults when omitted), the clip audio
 * with `buffers` and the files with `files` (both by clip id; entries without a clip are dropped; clips are clamped
 * to their audio's length). Does not touch `originalPcm`, `timelineDuration` or `playhead`, and does not bump `revision`.
 */
export function resetAudio(spec?: unknown, buffers?: Map<string, Pcm>, files?: Map<string, Blob>): void {
  resetEpoch++
  clearLoopRange()
  cancelAnalysis()
  forgetRemovedClips()
  const clean = sanitizeAudioSpec(spec)
  legacyToEnd = hasLegacyRegions(spec)
  const bufs = new Map<string, Pcm>()
  clipFiles.clear()
  clean.clips = clean.clips.map((c) => {
    const b = buffers?.get(c.id)
    if (b) bufs.set(c.id, b)
    const f = files?.get(c.id)
    if (f) clipFiles.set(c.id, f)
    return b ? clampClip(c, pcmDuration(b)) : c
  })
  Object.assign(audioSpec, clean)
  if (selectedRegion.value && !findRegion(selectedRegion.value.kind, selectedRegion.value.id)) selectedRegion.value = null
  clipPcm.value = bufs
  migrateGlobalFx() // when the length is already known; else the timelineDuration watcher does it
  migrateToEnd()
  lastSpecSig = JSON.stringify(audioSpec)
  error.value = ''
  // Edits made before this call must not leave a stale analysis behind: the watchers re-run it if wanted.
  envelopes.value = null
  analysedMix = null
}

/**
 * Undo / redo: replaces the whole spec with a snapshot of it. Unlike resetAudio the decoded audio is kept: clips that leave go to the
 * graveyard (with their file) and come back from it when a later snapshot has them again (also from `clipPcm` when they are still
 * there). A clip whose audio is nowhere is dropped. `revision` IS bumped (the project is saved again), the selection clears by itself
 * when its region is gone, and regions are not moved by the timeline length change that may come with the restore.
 */
export function restoreAudioSpec(snapshot: AudioSpec): void {
  const clean = sanitizeAudioSpec(JSON.parse(JSON.stringify(snapshot)))
  const wanted = new Set(clean.clips.map((c) => c.id))
  for (const id of new Set([...audioSpec.clips.map((c) => c.id), ...clipPcm.value.keys()])) if (!wanted.has(id)) bury(id)
  const bufs = new Map<string, Pcm>()
  const files = new Map<string, File | Blob>()
  clean.clips = clean.clips.filter((c) => {
    const dead = graveyard.get(c.id)
    const pcm = clipPcm.value.get(c.id) ?? dead?.pcm
    if (!pcm) return false
    bufs.set(c.id, pcm)
    const f = clipFiles.get(c.id) ?? dead?.file
    if (f) files.set(c.id, f)
    graveyard.delete(c.id)
    return true
  })
  clean.clips = clean.clips.map((c) => clampClip(c, pcmDuration(bufs.get(c.id)!)))
  legacyToEnd = false // a restore never re-runs the migration
  clipFiles.clear()
  for (const [id, f] of files) clipFiles.set(id, f)
  clipPcm.value = bufs
  Object.assign(audioSpec, clean)
}

// ---------------------------------------------------------------- loop range
/** Preview-only: while set, playback repeats inside it (engine seconds). Never exported, saved or undone. */
export const loopRange = ref<{ start: number; end: number } | null>(null)
export function clearLoopRange(): void {
  if (loopRange.value) loopRange.value = null
}
/** Orders and clamps the two times to the timeline; a range shorter than MIN_LOOP clears instead. */
export function setLoopRange(start: number, end: number): void {
  const max = timelineDuration.value
  if (!Number.isFinite(start) || !Number.isFinite(end) || !(max > 0)) return clearLoopRange()
  const a = Math.min(max, Math.max(0, Math.min(start, end)))
  const b = Math.min(max, Math.max(0, Math.max(start, end)))
  if (b - a < MIN_LOOP - 1e-9) return clearLoopRange()
  const cur = loopRange.value
  if (!cur || cur.start !== a || cur.end !== b) loopRange.value = { start: a, end: b }
}
// A shorter timeline clamps the range (or clears it); nothing is written when it still fits.
watch(timelineDuration, (max) => {
  const r = loopRange.value
  if (r && r.end > max) setLoopRange(r.start, r.end)
})

// ---------------------------------------------------------------- transport
// The link between the timeline UI and whatever plays the current source. The app shell keeps
// `time`, `playing`, `label`, `canSeek` and `locked` up to date and installs the handlers; UI code only reads
// the refs and calls `seek` / `toggle`. Nothing here plays anything by itself.

export const transport = {
  /** Current position on the timeline in seconds (updated a few times a second while playing, and on every seek). */
  time: ref(0),
  playing: ref(false),
  /** Name shown on the video track (the file or project name); empty when no source is open. */
  label: ref(''),
  /** False for plain stills (no sound, no length) and live feeds: there is nothing to scrub. */
  canSeek: ref(false),
  /** True while an export or a recording runs: the picture is moved by it, so trim and seeking are off. */
  locked: ref(false),
  /** Moves the playhead. Clamped to the timeline by the handler. */
  seek(t: number): void {
    transportHandlers.seek?.(t)
  },
  /** Play or pause. */
  toggle(): void {
    transportHandlers.toggle?.()
  },
  /** A trim gesture starts: the clips' and the sound's positions are remembered so the gesture can shift them from there. */
  trimBegin(): void {
    transportHandlers.trimBegin?.()
  },
  /**
   * Sets the kept range (seconds of the whole source; the handler fits it: minimum length, GIF frames). `handle` is the
   * end that moved: playback pauses and the picture shows that end. Clips and the sound's cut follow the start (see shiftAudio).
   */
  setTrim(start: number, end: number, handle?: 'start' | 'end'): void {
    transportHandlers.setTrim?.(start, end, handle)
  },
  /** The gesture is over: the shown state is final. */
  trimEnd(): void {
    transportHandlers.trimEnd?.()
  },
  /** Keeps the whole clip again. */
  resetTrim(): void {
    transportHandlers.resetTrim?.()
  },
  /** A still picture's length in seconds (clamped by the handler); null = follow the audio again. No effect on other sources. */
  setStillLength(seconds: number | null): void {
    transportHandlers.setStillLength?.(seconds)
  },
  /** A single video or GIF: the length the project lasts (it plays again from its start up to it); null or <= the kept length = no loop. Clamped by the handler. */
  setLoopLength(seconds: number | null): void {
    transportHandlers.setLoopLength?.(seconds)
  },
  /** A single video or GIF: true = the length follows the end of the last audio clip from now on (see `videoTrim.loopAuto`). A hand-set length turns it off. */
  setLoopAuto(on: boolean): void {
    transportHandlers.setLoopAuto?.(on)
  },
}

/** Installed by the app shell (seek / toggle / trim: also by the preview stage); left empty there is simply no reaction. */
export const transportHandlers: {
  seek?: (t: number) => void
  toggle?: () => void
  trimBegin?: () => void
  setTrim?: (start: number, end: number, handle?: 'start' | 'end') => void
  trimEnd?: () => void
  resetTrim?: () => void
  setStillLength?: (seconds: number | null) => void
  setLoopLength?: (seconds: number | null) => void
  setLoopAuto?: (on: boolean) => void
  /** An audio clip was just added (called by addClipFromFile after it is in the spec). */
  clipAdded?: () => void
} = {}
