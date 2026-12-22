<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import {
  ElfBadge, ElfButton, ElfConfigProvider, ElfDropdownMenu, ElfDropdownMenuContent, ElfDropdownMenuItem, ElfDropdownMenuSeparator, ElfDropdownMenuShortcut, ElfDropdownMenuTrigger, ElfSheet, ElfSheetContent, ElfSheetDescription, ElfSheetHeader, ElfSheetTitle, ElfSpinner, ElfToaster, ElfTooltip, ElfTooltipContent, ElfTooltipProvider, ElfTooltipTrigger, toast,
} from '@xouyi/elfui'
import { Camera, ChevronDown, CircleCheck, Clapperboard, FolderOpen, House, Keyboard, LoaderCircle, MonitorUp, PanelLeft, QrCode, Redo2, TriangleAlert, Undo2 } from '@lucide/vue'
import { APP_NAME, APP_AUTHOR, ACCEPT, IMAGE_ACCEPT } from './constants'
import { loadSettings, presetSettings, PRESETS, saveSettings, type Settings } from './ascii/settings'
import { AsciiPipeline } from './ascii/pipeline'
import type { QrMade, QrMode, QrParams } from './ascii/qr'
import { createDemoPictures } from './ascii/demoPictures'
import { HANDOFF_PARAM, takeHandoff } from './ascii/handoff'
import { cleanLoop } from './ascii/loopSource'
import { createDemoSource, loadSource, SourceError, StillClipSource, type FrameSource } from './ascii/source'
import { applyEdit, canLoop, cleanCrop, cloneEdit, cropRect, defaultEdit, fitEdit, fitTrim, freeCropOf, freeRect, isStillImage, ratioCropAround, type CropRatio, type CropSpec, type EditSpec } from './ascii/edit'
import { presetOf } from './ascii/frames'
import EmptyState from './components/EmptyState.vue'
import PreviewStage from './components/PreviewStage.vue'
import SettingsPanel from './components/SettingsPanel.vue'
import RecentList from './components/RecentList.vue'
import FirstRunTip from './components/FirstRunTip.vue'
import QuickExport from './components/QuickExport.vue'
import ImageSetStrip from './components/ImageSetStrip.vue'
import { MAX_BATCH } from './ascii/batch'
import { editMode, imageSet, type EditMode } from './composables/useEditMode'
import { hasFiles, mediaKind, selectMediaFiles } from './ascii/mediaFiles'
import { frameCrop, frameHandlers, type FrameChoice } from './composables/useFrame'
import { cameraStarting, cameraSupported, screenSupported, startCamera } from './composables/useCamera'
import { createCameraSource } from './ascii/camera'
import { parseLive } from './ascii/liveParam'
import { applyLinkOnLoad } from './composables/useShareLink'
import { useRecentSidebar } from './composables/useRecentSidebar'
import { fileKeyOf, loadProjectSet, MAX_PROJECT_FILE, saveProjectSet, type Project, type ProjectKind } from './ascii/projects'
import { currentProjectId, loadAudioFiles, loadClipFiles, loadProjectFile, projects, projectsSupported, refreshProjects, removeProject, renameSaved, saveCurrent, trackFile, type AudioSnapshot, type SequenceSnapshot } from './composables/useProjects'
import { forgetSequenceSound, SequenceSource } from './ascii/sequence'
import { boundaryTime, cleanImageLength, cleanMotion, cleanTransition, clipLength, clipSourceIn, cloneSequence, defaultTransition, layoutSequence, MAX_SEQ_CLIPS, MIN_CLIP_LENGTH, MIN_IMAGE_LENGTH, type SeqClipSpec, type SeqKind, type SeqMotion, type SequenceSpec, type TransitionKind } from './ascii/sequenceTimeline'
import { sequenceHandlers, sequenceState } from './composables/useSequence'
import { exportText } from './ascii/export'
import { cleanStillLength, decodeAudioFile, isAudioFile, newId, stillLength, viewPcm, type Pcm, type TrimAnchors } from './ascii/audio'
import {
  addClipFromFile, addRegion, anchorAudio, audioEndTime, audioSpec, baseLook, clearError, clearLoopRange, editingLookRegion, clipFiles, effectiveSettings, error as audioError, originalFull, originalPcm, playhead, resetAudio, revision, setRegionLook, shiftAudio, stillState, timelineDuration, updateRegion,
  transport, transportHandlers, videoTrim,
} from './composables/useAudioTimeline'
import { isTyping, overlayOpen } from './composables/keys'
import { busy as exportBusy, cancelExport, copyAscii, downloadPng } from './composables/useExport'
import { runBatch } from './composables/useBatch'
import { useProjectHistory } from './composables/useProjectHistory'
import { QR_FREE_KEYS, qrActive, qrHandlers, qrForm, qrParams, qrScan, qrStartLook } from './composables/useQr'
import { settingsTab } from './composables/useSettingsTab'
import { demoRequest, hoverLook } from './composables/useLookPreview'
import { consumed, enterEditor, useBackClose } from './composables/useBackClose'

const settings = reactive(loadSettings())
baseLook.value = settings
/** The loaded file as it is; crop and trim wrap it into `source`, which is what the rest of the app uses. */
// Streamer mode (?live=camera|screen): only the art, filling the window (PreviewStage's full-screen view, started from the URL).
const liveKind = parseLive(location.search)
const liveHash = location.hash
if (liveKind) applyLinkOnLoad(settings) // the side panel that normally does this is not mounted
const liveStart = ref(false)
const liveError = ref('')
const base = shallowRef<FrameSource | null>(null)
const source = shallowRef<FrameSource | null>(null)
// Crop, trim, length and loop belong to the project, not to Settings: they are not in presets (each has its own reset), are saved
// with the project and are part of the project's undo history (see useProjectHistory).
const edit = reactive<EditSpec>(defaultEdit())
let chain: { release(): void } | null = null
/** The clock of a still picture that has sound or a hand-set length (null: a plain still, or not a still). Owned here; the chain wraps it. */
let clock = null as StillClipSource | null
const loading = ref(false)
const loadingName = ref('')
/** The built-in demo that is open ('' otherwise); set after the demo's own setSource, which clears it. */
const demoLabel = ref('')
const shortcutsOpen = ref(false)
// Not needed for the first paint: loaded as their own chunks. The timeline is fetched at idle time right away (it shows as soon
// as a file opens); the shortcuts dialog is only mounted once it has been opened.
const loadTimeline = () => import('./components/timeline/TimelineEditor.vue')
const loadShortcuts = () => import('./components/ShortcutsDialog.vue')
const TimelineEditor = defineAsyncComponent(loadTimeline)
const ShortcutsDialog = defineAsyncComponent(loadShortcuts)
const shortcutsMounted = ref(false)
watch(shortcutsOpen, (v) => { if (v) shortcutsMounted.value = true })
// The QR dialog carries the QR encoder: its chunk is fetched the first time it opens (and at idle time once a code is open).
const QrDialog = defineAsyncComponent(() => import('./components/QrDialog.vue'))
const qrOpen = ref(false)
const qrMounted = ref(false)
watch(qrOpen, (v) => { if (v) qrMounted.value = true })
const { wide, available, columnOpen, sheetOpen, expanded, toggle: toggleRecent } = useRecentSidebar()
if (!liveKind) {
  useBackClose(shortcutsOpen, 'shortcuts')
  useBackClose(qrOpen, 'qr')
  useBackClose(sheetOpen, 'recent')
}
const toastPosition = computed(() => (wide.value ? 'bottom-right' : 'bottom-center') as 'bottom-right' | 'bottom-center')
const stage = ref<InstanceType<typeof PreviewStage>>()
/** The file of the open single-file project (what becomes clip 1 when a clip is added). Declared before the history: its first snapshot reads it. */
let baseFile: File | null = null
/** The clip id the open single file has in the undo history (so undo can turn it into a sequence clip and back). Null until asked, see currentSingleId. */
let singleId: string | null = null
const { canUndo, canRedo, undo, redo, reset: resetHistoryRaw, restoring: undoing } = useProjectHistory(settings, edit, {
  restoreEdit,
  singleId: currentSingleId,
  blocked: () => exportBusy.value !== null || audioRestoring || loading.value,
})
const dragging = ref(false)
const fileInput = ref<HTMLInputElement>()
let dragDepth = 0
let loadToken = 0

// ---- QR code. A generated code is an ordinary picture (see ascii/qr.ts) that opens with a look made for it.
interface QrOpen {
  file: File
  params: QrParams
  mode: QrMode
}
const qr = shallowRef<QrOpen | null>(null)
/** The open project's name for the header: Recent title, QR text, live source, demo, else the file name. */
const projectName = computed(() => {
  const b = base.value
  if (!b) return ''
  if (qr.value) return qrParams.value?.text ?? ''
  const p = projects.value.find((x) => x.id === currentProjectId.value)
  return p ? p.title || p.name : b.live ? b.name : demoLabel.value || b.name
})
/** The user's own look from before a code opened; it is what stays saved, and it is put back when the code is left. */
let qrLookBefore: Settings | null = null
/** True while a new code opens, so replacing one code with another keeps the first look-before. */
let keepQr = false
/** The values of the last code made (the dialog starts from them when no code is open). */
const qrDraft = shallowRef<QrParams | null>(null)
/** The open still picture, offered to the dialog as the picture to use. */
const qrCurrent = shallowRef<File | null>(null)

function leaveQr(restoreLook: boolean) {
  if (!qr.value && !qrLookBefore) return
  if (restoreLook && qrLookBefore) Object.assign(settings, qrLookBefore)
  qrLookBefore = null
  qr.value = null
}

function openQrDialog() {
  const s = source.value
  qrCurrent.value = baseFile && s && s.kind === 'image' && !s.isAnimated && !edit.seq ? baseFile : null
  qrOpen.value = true
}

async function onQrCreated(made: QrMade, params: QrParams) {
  const updating = !!qr.value
  // Updating a code (QR tab) keeps the colours and Finish the user chose; a new code starts from its own look.
  const look: Settings = updating ? { ...made.look, ...Object.fromEntries(QR_FREE_KEYS.map((k) => [k, settings[k]])) } : made.look
  const hadLook = qrLookBefore
  qrLookBefore ??= { ...settings } // before openFile applies the code's look, so nothing saves that look meanwhile
  keepQr = true
  let res: OpenResult
  try {
    res = await openFile(made.file, undefined, false, look)
  } finally {
    keepQr = false
  }
  if (res !== 'ok') {
    qrLookBefore = hadLook
    return
  }
  qrStartLook.value = made.look
  qr.value = { file: made.file, params, mode: made.mode }
  qrDraft.value = params
  if (!updating) settingsTab.value = 'qr'
}
qrHandlers.created = onQrCreated
/** What the panels read: a code is open (they hide what would break it) and what it was made from. */
watch(qr, (c) => {
  qrActive.value = !!c
  qrParams.value = c?.params ?? null
  qrForm.value = c?.params ?? null
  if (!c) qrStartLook.value = null
}, { flush: 'sync' })
const QR_BLOCKED = 'Not available for a QR code.'

// The scan check: the look as it is now is drawn off screen and decoded, a moment after the last change.
let qrTimer = 0
let qrRun = 0
function scheduleQrScan() {
  clearTimeout(qrTimer)
  qrRun++
  if (!qr.value) return
  qrScan.value = 'checking'
  qrTimer = window.setTimeout(runQrScan, 600)
}
async function runQrScan() {
  const code = qr.value
  const src = source.value
  if (!code || !src) return
  const run = ++qrRun
  const { scanCanvas } = await import('./ascii/qrScan')
  if (run !== qrRun) return
  const pipe = new AsciiPipeline(document.createElement('canvas'))
  let ok = false
  try {
    pipe.process(src, settings, 1)
    const r = scanCanvas(pipe.canvas, code.params.text)
    ok = r.full && r.small
  } catch {
    ok = false
  } finally {
    pipe.dispose()
  }
  if (run === qrRun && qr.value === code) qrScan.value = ok ? 'ok' : 'bad'
}
watch([qr, source], scheduleQrScan)
watch(settings, scheduleQrScan, { deep: true })

// ---- Sequence (several pictures and clips on the picture track). `edit.seq` is the saved clip list; this map holds the
// loaded file of every clip. The live SequenceSource (the `base`) owns the sources; a replaced one is only released.
interface SeqEntry {
  file: File
  source: FrameSource
}
let seqRuntime = new Map<string, SeqEntry>()
/**
 * Loaded clips that are not in the sequence now but that an undo / redo step may bring back (removed clips). An id is in at most
 * one of `seqRuntime` / `seqGraveyard`, and a source in use (in `seqRuntime`, or the current `base`) is never in here. Emptied
 * (sources disposed) whenever the history is reset or another source opens.
 */
const seqGraveyard = new Map<string, SeqEntry>()
const SEQ_GRAVEYARD_MAX = 12
/** Counts opened projects: a clip that finished loading after another project opened is thrown away. */
let projectEpoch = 0
/** This project has been a sequence: saves keep its stored clip files consistent (also after it is back to one file). */
let seqTouched = false

// Saved shortly after the last change instead of on every slider tick; flushed when the page goes away.
let saveTimer = 0
function flushSettings() {
  if (!saveTimer) return
  clearTimeout(saveTimer)
  saveTimer = 0
  // While a QR code is open its look is not the user's: their own look stays what is saved (it comes back when the code is left).
  saveSettings(qrLookBefore ?? settings)
}
watch(
  settings,
  () => {
    clearTimeout(saveTimer)
    saveTimer = window.setTimeout(flushSettings, 400)
  },
  { deep: true },
)
function onHide() {
  if (document.visibilityState === 'hidden') {
    flushSettings()
    if (projectTimer) void saveProjectNow()
  }
}
function onPageHide() {
  flushSettings()
  if (projectTimer) void saveProjectNow()
}

// The open project is saved shortly after the last change: its settings and a fresh thumbnail.
let projectTimer = 0
function saveProjectNow(): Promise<void> {
  clearTimeout(projectTimer)
  projectTimer = 0
  // The snapshot is taken in this tick: the next source may reset the audio before the write happens.
  return saveCurrent(settings, stage.value?.canvas(), cloneEdit(edit), audioSnapshot(), sequenceSnapshot())
}
function scheduleProjectSave(delay = 800) {
  if (!currentProjectId.value) return
  clearTimeout(projectTimer)
  projectTimer = window.setTimeout(() => void saveProjectNow(), delay)
}
watch(settings, () => scheduleProjectSave(), { deep: true })
watch(edit, () => scheduleProjectSave(), { deep: true })
// Audio edits (clips, gains, Audio FX) are saved with the project like any other change.
watch(revision, () => scheduleProjectSave())

// ---------------------------------------------------------------- audio: the store follows the shown source
// The timeline store (useAudioTimeline) is fed from here: length, label, seekability and the video's own sound.
const pcmCache = new WeakMap<AudioBuffer, Pcm>()
/** Views on the decoded channels (no copy); the same AudioBuffer always gives the same Pcm object, so crop-only changes cost nothing downstream. */
function toPcm(buf: AudioBuffer): Pcm {
  let p = pcmCache.get(buf)
  if (!p) {
    const channels: Float32Array[] = []
    for (let i = 0; i < Math.min(2, buf.numberOfChannels); i++) channels.push(buf.getChannelData(i))
    pcmCache.set(buf, (p = { sampleRate: buf.sampleRate, channels }))
  }
  return p
}
let feedToken = 0
let fedBase: FrameSource | null = null
/** The whole sound of the loaded file (views on the decoded channels), null while it loads or when there is none. */
let fullPcm: Pcm | null = null
let lastView: { start: number; end: number; pcm: Pcm | null } | null = null
/**
 * `originalPcm` (the sound in output time: the part inside the trim) from the whole sound: views, no copies, so it
 * can run on every step of a trim drag. The same object comes back while the range does not change.
 */
function refreshOriginal() {
  const t = edit.trim
  if (!fullPcm) {
    lastView = null
    if (originalPcm.value) originalPcm.value = null
    return
  }
  const start = t?.start ?? 0
  const end = t?.end ?? Infinity
  if (!lastView || lastView.start !== start || lastView.end !== end) {
    lastView = { start, end, pcm: t ? viewPcm(fullPcm, t.start, t.end) : fullPcm }
  }
  if (originalPcm.value !== lastView.pcm) originalPcm.value = lastView.pcm
}
/** True while the open source's sound is being decoded or built; exports wait for it (see whenSoundReady). */
let soundLoading = false
function setFullPcm(pcm: Pcm | null) {
  fullPcm = pcm
  lastView = null
  originalFull.value = pcm
  refreshOriginal()
}
/** A new file: its whole sound is decoded once; trimming and cropping afterwards never decode or copy it again. */
function loadFullAudio(b: FrameSource) {
  const token = ++feedToken
  clearTimeout(seqSoundTimer)
  fullPcm = null
  lastView = null
  originalFull.value = null
  originalPcm.value = null
  soundLoading = false
  if (!b.audio || b.live) return
  soundLoading = true
  void b
    .audio()
    .then((buf) => {
      if (token !== feedToken) return
      setFullPcm(buf && buf.length > 0 ? toPcm(buf) : null)
    })
    .catch(() => {
      if (token === feedToken) setFullPcm(null)
    })
    .finally(() => {
      if (token === feedToken) soundLoading = false
    })
}
/** After an edit of the sequence: its sound is rebuilt shortly after the last change (the old one plays meanwhile). */
let seqSoundTimer = 0
function scheduleSeqSound(next: SequenceSource) {
  clearTimeout(seqSoundTimer)
  const token = ++feedToken
  soundLoading = true
  seqSoundTimer = window.setTimeout(() => {
    void next
      .audio()
      .then((buf) => {
        if (token === feedToken) setFullPcm(buf && buf.length > 0 ? toPcm(buf) : null)
      })
      .catch(() => {
        if (token === feedToken) setFullPcm(null)
      })
      .finally(() => {
        if (token === feedToken) soundLoading = false
      })
  }, 150)
}
async function soundReady() {
  for (let n = 0; soundLoading && n < 1500; n++) await new Promise((r) => setTimeout(r, 40))
}
// Feeds the timeline store with length, label and seekability (the sound: see loadFullAudio / refreshOriginal).
// Reads `source` / `base`; writes only store refs that nothing in this file watches.
watch(source, (src) => {
  const fresh = base.value !== fedBase
  fedBase = base.value
  const timeline = !!src && src.isAnimated && !src.live
  timelineDuration.value = timeline ? src!.duration : 0
  transport.label.value = src?.name ?? ''
  if (fresh) {
    transport.time.value = 0
    transport.playing.value = false
    playhead.value = 0
    clearLoopRange() // another file: the range belonged to the old one
  }
})
// Decode problems and the like: one toast per message.
watch(audioError, (m) => {
  if (!m) return
  toast.error(m)
  clearError()
})

/** True while a reopened project's clips are being loaded: saves must not overwrite them with the still-empty state. */
let audioRestoring = false
let audioToken = 0
function audioSnapshot(): AudioSnapshot | undefined {
  if (audioRestoring) return undefined
  return { spec: JSON.parse(JSON.stringify(audioSpec)), files: new Map(clipFiles) }
}
/** Loads and decodes a saved project's clips; clips whose file is missing or undecodable are dropped (one toast). */
async function restoreAudio(p: Project, token: number) {
  try {
    const spec = p.audio!
    const files = await loadAudioFiles(p)
    const decoded = new Map<Blob, Pcm | null>()
    const bufs = new Map<string, Pcm>()
    const kept = new Map<string, Blob>()
    for (const c of spec.clips) {
      const blob = files.get(c.id)
      if (!blob) continue
      if (!decoded.has(blob)) {
        decoded.set(blob, await decodeAudioFile(blob).catch(() => null))
        if (token !== audioToken) return
      }
      const pcm = decoded.get(blob)
      if (pcm) {
        bufs.set(c.id, pcm)
        kept.set(c.id, blob)
      }
    }
    if (token !== audioToken) return
    const clips = spec.clips.filter((c) => bufs.has(c.id))
    resetAudio({ ...spec, clips }, bufs, kept)
    if (clips.length > 0) editMode.value = 'video' // a picture with sound is a video
    const lost = spec.clips.length - clips.length
    if (lost > 0) toast.warning(lost === 1 ? '1 audio clip could not be restored.' : `${lost} audio clips could not be restored.`, { description: 'The file is missing or cannot be decoded. The other clips are back.' })
  } finally {
    if (token === audioToken) {
      audioRestoring = false
      // The restored clips are the project as it was left: the history starts here, and a following video lasts as long as the sound again.
      resetHistory()
      applyAutoLoop()
    }
  }
}

let awaitingFirstFrame = false
/** The loadToken of a built-in scene waiting for its first frame; any other open bumps loadToken and drops it. */
let demoToken = -1
function onShown() {
  if (demoToken === loadToken) {
    demoToken = -1
    loading.value = false
  }
  if (!awaitingFirstFrame) return
  awaitingFirstFrame = false
  scheduleProjectSave(400)
}
/** Before another source takes over, pending changes go to the project they belong to. */
async function closeProject() {
  if (projectTimer) await saveProjectNow()
  currentProjectId.value = null
}

/** Hands the rest of the app a fresh wrapper chain for the current edit (new objects, so everything reacts). */
function rebuild() {
  const b = base.value
  frameCrop.value = { ...edit.crop } // the Export tab and header menu read the frame from here
  const old = chain
  if (!b) {
    clock?.release()
    clock = null
    chain = null
    source.value = null
  } else {
    const made = applyEdit(b, edit, syncClock(b), source.value?.time)
    chain = made
    source.value = made.top
    // The length can change without a new source (see applyStill), so the store gets it from the clock directly as well.
    if (clock) timelineDuration.value = clock.duration
  }
  old?.release()
  syncTrimState()
  refreshOriginal()
  syncStillState()
  syncSeqState()
}

// ---- A still picture with sound. Its clock (StillClipSource) exists exactly while the length rule gives a length > 0:
// the end of the last audio clip (floor 1 s, capped), or the length set by hand. The clock outlives edits of the crop; its
// length is changed in place (no new source) so editing clips never rebuilds the chain; only gaining or losing the clock does.
/** What the length rule gives for the open file: 0 for anything but a still, and for a still without sound or hand-set length. */
const wantedLength = computed(() => {
  const b = base.value
  return b && isStillImage(b) ? stillLength(audioSpec.clips, edit.length) : 0
})
/** Makes `clock` match the length rule and returns it (null: none wanted). Writes only `clock`. */
function syncClock(b: FrameSource): StillClipSource | null {
  const want = isStillImage(b) ? stillLength(audioSpec.clips, edit.length) : 0
  if (want <= 0) {
    clock?.release()
    clock = null
    return null
  }
  if (!clock || clock.inner !== b) {
    clock?.release()
    clock = new StillClipSource(b, want)
  } else {
    clock.duration = want
  }
  return clock
}
function playClock() {
  clock?.play()
}
function syncStillState() {
  const b = base.value
  const still = !!b && isStillImage(b)
  stillState.still.value = still
  stillState.manual.value = still ? edit.length : null
}
/**
 * The one function behind every length change (clips added, moved, trimmed or removed; the length typed or dragged):
 * the picture gains or loses its clock (a new source, starts playing) or the clock gets the new length in place.
 * Idempotent: the watcher below and the direct calls may both run. Reads the clips and `edit.length`, writes the
 * source and the store, none of which the length rule reads.
 */
function applyStill() {
  const b = base.value
  syncStillState()
  if (!b || !isStillImage(b)) return
  const want = wantedLength.value
  if (want > 0 !== !!clock) {
    rebuild()
    playClock()
  } else if (clock && clock.duration !== want) {
    clock.duration = want
    timelineDuration.value = want
  }
}
watch(wantedLength, applyStill)
/** The timeline's length control: seconds, or null to follow the audio again. */
function setStillLength(seconds: number | null) {
  const b = base.value
  if (!b || !isStillImage(b) || exportBusy.value !== null) return
  edit.length = seconds === null ? null : cleanStillLength(seconds)
  applyStill()
}

/** The trim as the timeline shows it (whole-source seconds). Called from rebuild(), the one place every edit change goes through. */
function syncTrimState() {
  const b = base.value
  // A sequence has no trim of its own (each clip has one): the timeline shows no source range for it.
  const total = b && b.isAnimated && !b.live && !edit.seq ? b.duration : 0
  videoTrim.total.value = total
  videoTrim.start.value = edit.trim ? edit.trim.start : 0
  videoTrim.end.value = edit.trim ? edit.trim.end : total
  videoTrim.active.value = !!edit.trim
  videoTrim.loop.value = edit.loop
  videoTrim.loopAuto.value = edit.loopAuto
  videoTrim.canLoop.value = !!b && !edit.seq && canLoop(b)
}
/** The kept length of the open video / GIF: what one pass of a loop lasts. */
function keptLength(b: FrameSource): number {
  return edit.trim ? edit.trim.end - edit.trim.start : b.duration
}
/**
 * A single video or GIF lasts `seconds` (> its kept length, at most MAX_MIX_SECONDS): the kept range plays again from its start
 * until then. null, or a value not above the kept length, removes the loop. A length given by hand turns "follows the audio" off.
 */
function setLoopLength(seconds: number | null) {
  const b = base.value
  if (!b || edit.seq || !canLoop(b) || exportBusy.value !== null) return
  const next = typeof seconds === 'number' ? cleanLoop(seconds, keptLength(b)) : null
  if (edit.loopAuto) {
    edit.loopAuto = false
    if (next === edit.loop) syncTrimState()
  }
  commitLoop(next)
}
/** Sets the loop (already clean) and rebuilds the chain (the timeline length follows the new source); the playhead stays where it was, or goes to the start / last frame when it would be past the new end. */
function commitLoop(next: number | null) {
  const b = base.value
  if (!b || next === edit.loop) return
  const t = source.value?.time ?? 0
  edit.loop = next
  rebuild()
  clampPlayhead(t)
}
function clampPlayhead(t: number) {
  const src = source.value
  if (src && t > src.duration) {
    const to = src.playing ? 0 : Math.max(0, src.duration - 1e-3)
    transport.time.value = to
    playhead.value = to
    void src.seek(to)
  }
}

// ---- A video that follows the song: while `edit.loopAuto` is on, the loop is the end of the last audio clip (when later than the
// kept length). The watcher reads only the computed end of the clips; it writes the edit through commitLoop, which the end does not read.
let autoLoopTimer = 0
function applyAutoLoop() {
  clearTimeout(autoLoopTimer)
  autoLoopTimer = 0
  const b = base.value
  if (!edit.loopAuto || !b || edit.seq || !canLoop(b) || audioRestoring) return
  if (exportBusy.value !== null) {
    autoLoopTimer = window.setTimeout(applyAutoLoop, 300)
    return
  }
  commitLoop(cleanLoop(audioEndTime.value, keptLength(b)))
}
// A drag moves the end on every pointer move: the chain is rebuilt once the end has stopped moving for a moment.
watch(audioEndTime, () => {
  if (!edit.loopAuto || undoing()) return
  clearTimeout(autoLoopTimer)
  autoLoopTimer = window.setTimeout(applyAutoLoop, 120)
})
function setLoopAuto(on: boolean) {
  const b = base.value
  if (!b || edit.seq || !canLoop(b) || exportBusy.value !== null) return
  edit.loopAuto = on
  if (on) applyAutoLoop()
  syncTrimState()
}
/** A song was added: a video or GIF without a hand-set length starts following it (one toast; Undo turns that off and removes the loop). */
function onAudioClipAdded() {
  const b = base.value
  if (!b || edit.seq || !canLoop(b) || edit.loop != null || edit.loopAuto || audioRestoring || exportBusy.value !== null) return
  edit.loopAuto = true
  applyAutoLoop()
  syncTrimState()
  if (edit.loop === null) return
  const epoch = projectEpoch
  toast.info('Video loops to fit the audio', {
    action: {
      label: 'Undo',
      onClick: () => {
        if (epoch !== projectEpoch || !edit.loopAuto) return
        edit.loopAuto = false
        commitLoop(null)
        syncTrimState()
      },
    },
  })
}

/** Undo / redo of the edit (crop, trim, length, loop, sequence order and lengths). The audio is restored by the caller (the picture's clock reads it). */
function restoreEdit(next: EditSpec, single: string | null) {
  const b = base.value
  if (!b) return
  const t = source.value?.time ?? 0
  if (edit.seq) {
    const back = single && !next.seq ? (seqRuntime.get(single) ?? seqGraveyard.get(single)) : undefined
    if (single && back) {
      // The step before the sequence existed (or after it collapsed): that clip is the open file again. Take it out of whichever
      // map holds it first (burying can evict), then park the other clips; showSingle releases the old sequence.
      seqRuntime.delete(single)
      seqGraveyard.delete(single)
      for (const [id, e] of [...seqRuntime]) bury(id, e)
      showSingle(single, back, next)
      return
    }
    edit.crop = cleanCrop(next.crop)
    const want = next.seq
    if (want && want.clips.length >= 2 && want.clips.every((c) => seqRuntime.has(c.id) || seqGraveyard.has(c.id))) {
      // Added or removed clips come back too: the runtime holds exactly the wanted clips (the others wait in the graveyard).
      const ids = new Set(want.clips.map((c) => c.id))
      // Back first: burying can evict the oldest graveyard entries, which must not be one that is needed.
      for (const id of ids) {
        const g = seqGraveyard.get(id)
        if (!g) continue
        seqGraveyard.delete(id)
        seqRuntime.set(id, g)
      }
      for (const [id, e] of [...seqRuntime]) {
        if (ids.has(id)) continue
        seqRuntime.delete(id)
        bury(id, e)
      }
      const spec = cloneSequence(want)
      spec.clips = spec.clips.map((c) => fitClip(c, seqRuntime.get(c.id)!.source))
      edit.seq = spec
      commitSequence()
      return
    }
    // Otherwise only the clips' order, lengths, trims and transitions of the same clips come back.
    const same = !!want && want.clips.length === edit.seq.clips.length && want.clips.every((c) => edit.seq!.clips.some((x) => x.id === c.id))
    if (same) edit.seq = cloneSequence(want!)
    commitSequence()
    return
  }
  const want = next.seq
  if (want && want.clips.length >= 2 && baseFile && !b.live && b.kind !== 'demo' && single && single === currentSingleId() && want.clips.some((c) => c.id === single) && want.clips.every((c) => c.id === single || seqGraveyard.has(c.id))) {
    // The step after the file became a sequence: the open file is one of its clips, the others wait in the graveyard.
    const entries = new Map<string, SeqEntry>([[single, { file: baseFile, source: b }]])
    for (const c of want.clips) {
      const g = seqGraveyard.get(c.id)
      if (!g) continue
      seqGraveyard.delete(c.id)
      entries.set(c.id, g)
    }
    seqRuntime = entries
    baseFile = null
    singleId = null
    seqTouched = true
    edit.crop = cleanCrop(next.crop)
    const spec = cloneSequence(want)
    spec.clips = spec.clips.map((c) => fitClip(c, entries.get(c.id)!.source))
    edit.seq = spec
    commitSequence() // clears trim / length / loop like addClips does after convertToSequence
    return
  }
  // A step that belongs to a sequence, or to another file, and could not be rebuilt above (its clips are gone, or two changes
  // settled into one step): its trim and length are not this file's, so nothing is applied.
  if (want || (single && single !== currentSingleId())) return
  const had = !!clock
  Object.assign(edit, fitEdit({ ...next, seq: null }, b))
  rebuild()
  if (clock && !had) playClock()
  clampPlayhead(t)
}

function setSource(next: FrameSource, saved?: EditSpec | null) {
  demoLabel.value = ''
  if (!keepQr) leaveQr(!(next instanceof SequenceSource))
  // An export reads the old source; it has to stop before that source is torn down.
  cancelExport()
  projectEpoch++
  clearTimeout(seqSoundTimer)
  clearGraveyard() // the old project's removed clips are not coming back
  if (!(next instanceof SequenceSource)) {
    seqRuntime = new Map()
    baseFile = null
    seqTouched = false
  }
  singleId = null // a new source: the caller sets baseFile, and the id is made when the history first asks
  const prev = source.value
  chain?.release()
  chain = null
  // The old picture's clock stops; prev.dispose() below frees the picture (once, through the wrapper chain).
  clock?.release()
  clock = null
  // Added audio belongs to the project: another source starts with none (a reopened project restores its own below).
  audioToken++
  audioRestoring = false
  resetAudio()
  if (!prev && !liveKind) enterEditor() // the start screen becomes the editor: one history entry, reused by later opens
  base.value = next
  loadFullAudio(next)
  Object.assign(edit, fitEdit(saved, next))
  // Image = a plain still; anything else (or a still with a set length) is video. Sound and "Make a video" switch it later.
  editMode.value = isStillImage(next) && !edit.seq && edit.length == null ? 'image' : 'video'
  imageSet.value = []
  rebuild()
  prev?.dispose()
  if (next.isAnimated) next.play()
  else playClock() // a still restored with a hand-set length
  if (next.notice) toast.warning(next.notice)
}

/** Browser Back from the editor: the teardown of setSource, with nothing to open afterwards. */
function closeSource() {
  loadToken++ // a file still loading must not open itself afterwards
  loading.value = false
  leaveQr(true)
  cancelExport()
  projectEpoch++
  clearTimeout(seqSoundTimer)
  clearGraveyard()
  seqRuntime = new Map()
  baseFile = null
  seqTouched = false
  singleId = null
  const prev = source.value
  chain?.release()
  chain = null
  clock?.release()
  clock = null
  audioToken++
  audioRestoring = false
  resetAudio()
  base.value = null
  imageSet.value = []
  Object.assign(edit, defaultEdit())
  rebuild()
  prev?.dispose() // also stops a camera / screen stream
  resetHistory()
}

async function onPopState(e: PopStateEvent) {
  if (consumed.has(e) || liveKind || !base.value || e.state?.ascii === 'editor') return
  const tok = ++loadToken
  await closeProject() // pending project changes are saved first
  if (tok === loadToken && base.value) closeSource()
}

let warnedKeep = false
/** 'ok': the file is open. 'failed': it could not be read (the previous project stays). 'stale': another file was opened meanwhile. */
type OpenResult = 'ok' | 'failed' | 'stale'
/** `temporary`: the file is a built-in demo picture, so it is never written to Recent. */
async function openFile(file: File, project?: Project, temporary = false, look?: Settings): Promise<OpenResult> {
  const token = ++loadToken
  loading.value = true
  loadingName.value = file.name
  try {
    const next = await loadSource(file)
    if (token !== loadToken) {
      next.dispose()
      return 'stale'
    }
    await closeProject()
    if (token !== loadToken) {
      next.dispose()
      return 'stale'
    }
    // Opening a file that is already in Recent brings its saved edit, look and sound back together.
    if (!project && !look && !temporary && next.kind !== 'demo') {
      await refreshProjects() // the list may not be loaded yet (a file handed over from the landing page)
      if (token !== loadToken) {
        next.dispose()
        return 'stale'
      }
      project = projects.value.find((p) => p.fileKey === fileKeyOf(file) && !p.edit?.seq)
    }
    setSource(next, project?.edit)
    baseFile = file
    syncSeqState()
    let saved: Project | undefined = project
    resetHistory()
    if (look) {
      // A generated picture comes with the look it needs; the history starts from it.
      Object.assign(settings, look)
      resetHistory()
    }
    if (project) {
      // A saved project comes back with the look it was left with.
      Object.assign(settings, project.settings)
      resetHistory()
      audioRestoring = !!project.audio
      currentProjectId.value = project.id
    } else if (next.kind !== 'demo' && !temporary) {
      audioRestoring = true // saves wait until it is known whether this file already has a saved project with sound
      const id = await trackFile(file, next.kind as ProjectKind, settings, cloneEdit(edit))
      if (token !== loadToken) {
        audioRestoring = false
        return 'stale' // another source took over meanwhile
      }
      if (!id && file.size > MAX_PROJECT_FILE) toast.info('This file is too large to keep in Recent.')
      else if (!id && projectsSupported && !warnedKeep) {
        warnedKeep = true
        toast.info('This file could not be saved to Recent. It stays in this session only.')
      }
      currentProjectId.value = id
      saved = id ? projects.value.find((p) => p.id === id) : undefined
      audioRestoring = !!saved?.audio
    }
    if (saved?.audio && token === loadToken) void restoreAudio(saved, audioToken)
    // The first thumbnail is taken once the new picture is actually on screen.
    awaitingFirstFrame = true
    return 'ok'
  } catch (e) {
    if (token !== loadToken) return 'stale'
    const message = e instanceof SourceError ? e.message : 'The file could not be read.'
    toast.error('Could not load the file.', { description: message })
    return 'failed'
  } finally {
    if (token === loadToken) loading.value = false
  }
}

type DemoName = 'night' | 'looks' | 'sequence' | 'picture'
const DEMO_NAMES: readonly string[] = ['night', 'looks', 'sequence', 'picture']

/** The night scene (the procedural demo source). Never saved to Recent. */
function openNight(name = 'Night scene') {
  const token = ++loadToken
  demoToken = token
  loading.value = true
  loadingName.value = name
  // Safety net: a preview that never shows a frame must not leave the overlay on.
  setTimeout(() => {
    if (demoToken === token && token === loadToken) {
      demoToken = -1
      loading.value = false
    }
  }, 8000)
  void closeProject()
  setSource(createDemoSource())
  demoLabel.value = name
  resetHistory()
}

/** The night scene with four Look regions on the timeline (built with the same functions the timeline's buttons use). */
async function openLooks() {
  openNight('Look changes')
  await nextTick() // the timeline store learns the scene's length from the source watcher
  if (!(timelineDuration.value > 0)) return
  const looks: { preset: string; start: number; end: number }[] = [
    { preset: 'crtgreen', start: 0.4, end: 2 },
    { preset: 'vaporwave', start: 2.4, end: 4 },
    { preset: 'neoncity', start: 4.4, end: 6 },
    { preset: 'paper', start: 6.4, end: 8 },
  ]
  for (const l of looks) {
    const preset = PRESETS.find((p) => p.id === l.preset)
    const id = preset ? addRegion('look', l.start) : null
    if (!preset || !id) continue
    setRegionLook(id, presetSettings(preset, settings), preset.label)
    updateRegion('look', id, { start: l.start, end: l.end, fadeIn: 0.4, fadeOut: 0.4 })
  }
  resetHistory()
}

/** Five generated pictures through the normal sequence path: 1.8 s each, crossfades and fades, a different motion per picture. */
async function openPictureSequence() {
  const token = loadToken + 1 // openFile below takes this token; anything that opens something else meanwhile bumps it
  loading.value = true
  loadingName.value = 'Picture sequence'
  let files: File[]
  try {
    files = await createDemoPictures()
  } catch {
    if (token === loadToken + 1) loading.value = false
    toast.error('The demo could not be drawn.')
    return
  }
  if (token !== loadToken + 1) return // another source was opened while the pictures were drawn
  if ((await openFile(files[0]!, undefined, true)) !== 'ok') return
  await addClips(files.slice(1))
  if (!(base.value instanceof SequenceSource)) return
  const motions: SeqMotion[] = ['zoom-in', 'pan-left', 'zoom-out', 'pan-right', 'zoom-in']
  const kinds: TransitionKind[] = ['crossfade', 'fade', 'crossfade', 'crossfade']
  const spec = edit.seq!
  spec.clips.forEach((c, i) => {
    c.length = cleanImageLength(i % 2 ? 1.6 : 2)
    const m = motions[i] ?? 'none'
    if (m === 'none') delete c.motion
    else c.motion = m
    if (i < spec.clips.length - 1) c.after = cleanTransition({ kind: kinds[i] ?? 'crossfade', duration: 0.5 })
  })
  commitSequence()
  resetHistory()
  const seq = base.value
  if (seq instanceof SequenceSource) {
    demoLabel.value = 'Picture sequence'
    await seq.seek(0)
    seq.play()
  }
}

/** One generated picture in Image mode; temporary, so it never reaches Recent. */
async function openSamplePicture() {
  const token = loadToken + 1
  loading.value = true
  loadingName.value = 'Sample picture'
  try {
    const files = await createDemoPictures()
    if (token !== loadToken + 1) return // another source was opened while it was drawn
    await openFile(files[0]!, undefined, true)
  } catch {
    toast.error('The demo could not be drawn.')
  } finally {
    if (token === loadToken) loading.value = false // openFile clears it itself; this covers a draw error
  }
}

// Mobile settings sheet: a handle toggles peek / full; a drag on it up or down sets it directly.
const sheetFull = ref(false)
let handleY = 0
function onHandleDown(e: PointerEvent) {
  handleY = e.clientY
}
function onHandleUp(e: PointerEvent) {
  const dy = e.clientY - handleY
  if (Math.abs(dy) < 12) return // a tap: the click handler toggles
  sheetFull.value = dy < 0
  consumedDrag = true
}
let consumedDrag = false
function onHandleClick() {
  if (consumedDrag) consumedDrag = false
  else sheetFull.value = !sheetFull.value
}

function openDemo(name: DemoName = 'night') {
  if (name === 'picture') void openSamplePicture()
  else if (name === 'looks') void openLooks()
  else if (name === 'sequence') void openPictureSequence()
  else openNight()
}

// The start screen highlights the mode used last.
// Also on every open: a picture opened while the mode already was 'image' does not change editMode.
watch([editMode, base], ([m, b]) => {
  if (!b) return
  try {
    localStorage.setItem('ascii-studio:last-mode', m)
  } catch {
    /* storage unavailable */
  }
})

// The Presets tab asks for the night scene when there is no source yet (the applied look stays: openNight does not touch settings).
watch(demoRequest, (d) => {
  if (!d) return
  demoRequest.value = null
  openDemo(d)
})

/** A source that is not a file (camera): shown as is, never saved to Recent. */
async function openSource(next: FrameSource) {
  loadToken++
  loading.value = false
  await closeProject()
  // A camera that is unplugged or loses permission freezes on its last frame; say why.
  if (next.live) (next as FrameSource & { onended?: () => void }).onended = () => toast.warning(next.notice ?? 'The camera was disconnected.')
  setSource(next)
  resetHistory()
}

/** Starts the live source of streamer mode; a refusal for lack of a gesture or permission leaves a Start button. */
async function startLive() {
  liveStart.value = false
  liveError.value = ''
  try {
    await openSource(await createCameraSource(liveKind!))
  } catch (e) {
    const err = e as { name?: string; message?: string }
    if (err?.name === 'NotAllowedError') liveStart.value = true
    else liveError.value = err?.message || err?.name || 'Could not start.'
  }
}

/** The header's camera button: starts the camera while a file is open. */
async function useCamera() {
  if (loading.value) return
  const next = await startCamera()
  if (next) await openSource(next)
}

async function shareScreen() {
  if (loading.value) return
  const next = await startCamera('screen')
  if (next) await openSource(next)
}

/** A finished camera recording opens like any picked video, which also saves it to Recent. */
async function onRecorded(file: File) {
  await openFile(file)
  if (source.value?.name === file.name) toast.success('Recording opened.', { description: 'Saved to Recent. Save it as video or GIF from the Export tab.' })
}

async function openProject(p: Project) {
  sheetOpen.value = false
  if (p.id === currentProjectId.value) return
  if (p.edit?.seq) {
    await openSequenceProject(p)
    return
  }
  const file = await loadProjectFile(p)
  if (!file) {
    toast.error('The saved file is no longer available.')
    await removeProject(p.id)
    return
  }
  if ((await openFile(file, p)) !== 'ok' || !p.set?.length) return
  // An image set: its other pictures come back with it (the shown picture is the first).
  const rest = await loadProjectSet(p).catch(() => [])
  if (rest.length > 0 && currentProjectId.value === p.id) imageSet.value = [file, ...rest]
}


// ================================================================ sequence
// Rules: `edit.seq` (2 or more clips) is the truth and is what gets saved. Every change to it goes through commitSequence(),
// which builds a new SequenceSource over the already loaded clips, hands it to the rest of the app and releases the old one.
// With one clip left the project is a plain single file again (collapseToSingle), with its trim / length back in `edit`.

function disposeEntries(list: { source: FrameSource }[]) {
  for (const e of list) {
    forgetSequenceSound(e.source)
    e.source.dispose()
  }
}

/** Disposes every graveyard source (nothing in the graveyard is in use). */
function clearGraveyard() {
  const list = [...seqGraveyard.values()]
  seqGraveyard.clear()
  disposeEntries(list)
}
/** A removed clip waits here for an undo; the oldest ones are disposed beyond the cap. */
function bury(id: string, e: SeqEntry) {
  seqGraveyard.delete(id)
  seqGraveyard.set(id, e)
  const out: SeqEntry[] = []
  for (const k of seqGraveyard.keys()) {
    if (seqGraveyard.size <= SEQ_GRAVEYARD_MAX) break
    out.push(seqGraveyard.get(k)!)
    seqGraveyard.delete(k)
  }
  disposeEntries(out)
}
/** The history starts over: what it could have brought back is gone, so are the sources kept for it. */
function resetHistory() {
  clearGraveyard()
  resetHistoryRaw()
}
const freshClipId = () => newId('s', { has: (id) => id === singleId || seqRuntime.has(id) || seqGraveyard.has(id) })
/** The open single file's history id (made on first use); null for a sequence or when no file is open. */
function currentSingleId(): string | null {
  if (edit.seq || !baseFile) return null
  singleId ??= freshClipId()
  return singleId
}

function buildSequence(): SequenceSource {
  const spec = cloneSequence(edit.seq!)
  const first = spec.clips[0]!.name.replace(/\.[^.]+$/, '') || 'clips'
  return new SequenceSource(
    spec.clips.map((c) => ({ spec: c, source: seqRuntime.get(c.id)!.source })),
    `${first}-sequence`,
  )
}

/** The timeline's view of the clips (positions come from the live sequence, so they are exactly what plays). */
function syncSeqState() {
  const b = base.value
  const spec = edit.seq
  sequenceState.canAdd.value = !!b && !b.live && b.kind !== 'demo' && (!!spec || !!baseFile)
  sequenceState.full.value = !!spec && spec.clips.length >= MAX_SEQ_CLIPS
  if (!spec || !(b instanceof SequenceSource)) {
    sequenceState.active.value = false
    sequenceState.clips.value = []
    sequenceState.transitions.value = []
    return
  }
  const L = b.layout
  sequenceState.clips.value = spec.clips.map((c, i) => {
    const native = seqRuntime.get(c.id)?.source.duration ?? 0
    return {
      id: c.id,
      name: c.name,
      kind: c.kind,
      start: L.starts[i]!,
      length: L.lens[i]!,
      native,
      trimStart: c.trim?.start ?? 0,
      trimEnd: c.trim?.end ?? native,
      trimmed: !!c.trim,
      motion: c.motion ?? 'none',
    }
  })
  sequenceState.transitions.value = L.d.map((d, i) => ({ index: i, kind: spec.clips[i]!.after.kind, duration: spec.clips[i]!.after.duration, effective: d, at: boundaryTime(L, i) }))
  sequenceState.active.value = true
}

/** What a save writes: the clip list and the files, or (back to one file) the lone file. Undefined for projects that never were a sequence. */
function sequenceSnapshot(): SequenceSnapshot | undefined {
  const spec = edit.seq
  if (!spec) return seqTouched ? { spec: null, files: new Map(), main: baseFile } : undefined
  const files = new Map<string, Blob>()
  for (const c of spec.clips) {
    const e = seqRuntime.get(c.id)
    if (e) files.set(c.id, e.file)
  }
  return { spec: cloneSequence(spec), files, main: null }
}

/** A clip spec made valid for the file that was really loaded (its kind and length). */
function fitClip(c: SeqClipSpec, source: FrameSource): SeqClipSpec {
  const kind = source.kind as SeqKind
  const trim = kind !== 'image' && c.trim ? fitTrim(c.trim, source) : null
  const out: SeqClipSpec = { ...c, kind, trim, length: kind === 'image' ? c.length : null }
  if (kind !== 'image') delete out.motion
  return out
}

/** The sequence changed (edit.seq and the loaded clips are final): builds the new source, or goes back to one file. */
function commitSequence() {
  const spec = edit.seq
  if (!spec) return
  if (spec.clips.length < 2) {
    collapseToSingle()
    return
  }
  const old = base.value
  const keep = source.value?.time ?? 0
  const next = buildSequence()
  if (old instanceof SequenceSource) old.release()
  // The timeline keeps the playhead (a new base would reset it, see the watcher on `source`).
  fedBase = next
  base.value = next
  edit.trim = null
  edit.length = null
  edit.loop = null
  edit.loopAuto = false
  rebuild()
  void next.seek(Math.min(keep, next.duration))
  scheduleSeqSound(next)
}

/** One clip left: it is the project's file again, with its trim / length in `edit`. */
function collapseToSingle() {
  const spec = edit.seq!
  const c = spec.clips[0]!
  const entry = seqRuntime.get(c.id)
  if (!entry) return
  const trim = c.kind !== 'image' && c.trim ? { start: c.trim.start, end: c.trim.end } : null
  const length = c.kind === 'image' && c.length != null ? cleanStillLength(c.length) : null
  showSingle(c.id, entry, { ...cloneEdit(edit), seq: null, trim, length })
}

/** The live sequence gives way to one file (`entry`, the clip `id`) with the edit `spec`. The other clips are the caller's to keep or dispose. */
function showSingle(id: string, entry: SeqEntry, spec: EditSpec) {
  const old = base.value
  if (old instanceof SequenceSource) old.release()
  edit.seq = null
  seqRuntime = new Map()
  baseFile = entry.file
  singleId = id
  clearTimeout(seqSoundTimer)
  base.value = entry.source
  loadFullAudio(entry.source)
  Object.assign(edit, fitEdit(spec, entry.source))
  rebuild()
  if (entry.source.isAnimated) entry.source.play()
  else playClock()
}

/** The open single file becomes clip 1 of a sequence (the caller appends more and commits). False when it cannot. */
function convertToSequence(): boolean {
  const b = base.value
  const f = baseFile
  if (!b || !f || b.live || b.kind === 'demo') return false
  const id = singleId ?? freshClipId()
  const kind = b.kind as SeqKind
  const trim = kind !== 'image' && edit.trim ? { start: edit.trim.start, end: edit.trim.end } : null
  // A picture with sound keeps the length it has now; a plain one gets the default.
  const length = kind === 'image' && clock ? cleanImageLength(clock.duration) : null
  edit.seq = { clips: [{ id, name: f.name, kind, length, trim, after: defaultTransition() }] }
  edit.trim = null
  edit.length = null
  edit.loop = null
  edit.loopAuto = false
  seqRuntime = new Map([[id, { file: f, source: b }]])
  baseFile = null
  seqTouched = true
  singleId = null
  return true
}

const seqEditable = () => !!edit.seq && exportBusy.value === null && base.value instanceof SequenceSource

/** Appends files to the open project (it becomes a sequence when it was a single file). */
async function addClips(files: File[]) {
  if (qr.value) {
    toast.info(QR_BLOCKED)
    return
  }
  if (exportBusy.value !== null) {
    toast.info('Wait for the export to finish.')
    return
  }
  const b = base.value
  if (!b || b.live || b.kind === 'demo' || (!edit.seq && !baseFile)) {
    toast.info('Open a picture or video first.')
    return
  }
  const media = selectMediaFiles(files.filter((f) => !isAudioFile(f)))
  if (media.skipped > 0) toast.info(media.skipped === 1 ? '1 file was skipped: not a picture or video.' : `${media.skipped} files were skipped: not pictures or videos.`)
  if (media.files.length === 0) return
  const room = MAX_SEQ_CLIPS - (edit.seq ? edit.seq.clips.length : 1)
  if (room <= 0) {
    toast.info(`A sequence has up to ${MAX_SEQ_CLIPS} clips.`)
    return
  }
  const picked = media.files.slice(0, room)
  if (media.files.length > room) toast.info(`Only ${room} more ${room === 1 ? 'clip fits' : 'clips fit'}; the sequence has up to ${MAX_SEQ_CLIPS}.`)
  const epoch = projectEpoch
  const tok = loadToken
  loading.value = true
  const loaded: { file: File; source: FrameSource }[] = []
  try {
    for (const f of picked) {
      loadingName.value = f.name
      try {
        const src = await loadSource(f)
        if (epoch !== projectEpoch) {
          src.dispose()
          disposeEntries(loaded)
          return
        }
        loaded.push({ file: f, source: src })
        if (src.notice) toast.warning(src.notice)
      } catch (e) {
        if (epoch !== projectEpoch) {
          disposeEntries(loaded)
          return
        }
        toast.error(`Could not load ${f.name}.`, { description: e instanceof SourceError ? e.message : 'The file could not be read.' })
      }
    }
  } finally {
    if (tok === loadToken) loading.value = false
  }
  if (loaded.length === 0) return
  if (!edit.seq && !convertToSequence()) {
    disposeEntries(loaded)
    return
  }
  const spec = edit.seq!
  const space = MAX_SEQ_CLIPS - spec.clips.length
  disposeEntries(loaded.splice(space))
  for (const e of loaded) {
    const id = freshClipId()
    seqRuntime.set(id, e)
    spec.clips.push(fitClip({ id, name: e.file.name, kind: e.source.kind as SeqKind, length: null, trim: null, after: defaultTransition() }, e.source))
  }
  commitSequence()
}

/** Several files as a new project: the first opens as usual, the rest are appended as clips. */
async function openAsSequence(files: File[]): Promise<boolean> {
  const picked = files.slice(0, MAX_SEQ_CLIPS)
  if (files.length > picked.length) toast.info(`Only the first ${MAX_SEQ_CLIPS} files are used.`)
  let i = 0
  for (; i < picked.length; i++) {
    const r = await openFile(picked[i]!)
    if (r === 'stale') return false
    if (r === 'ok') break
  }
  if (i >= picked.length) return false
  if (i + 1 < picked.length) await addClips(picked.slice(i + 1))
  return true
}

/** Reopens a saved sequence: every clip file is loaded again; clips that are gone or cannot be decoded are dropped (one toast). */
async function openSequenceProject(p: Project): Promise<OpenResult> {
  const spec = p.edit?.seq
  if (!spec) return 'failed'
  const token = ++loadToken
  loading.value = true
  loadingName.value = p.title || p.name
  const loaded: { spec: SeqClipSpec; file: File; source: FrameSource }[] = []
  try {
    const blobs = await loadClipFiles(p)
    let lost = 0
    for (const c of spec.clips) {
      const blob = blobs.get(c.id)
      if (!blob) {
        lost++
        continue
      }
      const file = new File([blob], c.name, { type: blob.type })
      try {
        const src = await loadSource(file)
        if (token !== loadToken) {
          src.dispose()
          disposeEntries(loaded)
          return 'stale'
        }
        loaded.push({ spec: fitClip(c, src), file, source: src })
      } catch {
        lost++
        if (token !== loadToken) {
          disposeEntries(loaded)
          return 'stale'
        }
      }
    }
    if (loaded.length === 0) {
      toast.error('The saved clips are no longer available.')
      await removeProject(p.id)
      return 'failed'
    }
    await closeProject()
    if (token !== loadToken) {
      disposeEntries(loaded)
      return 'stale'
    }
    const crop = p.edit ? cloneEdit(p.edit).crop : defaultEdit().crop
    seqTouched = true
    if (loaded.length === 1) {
      // Only one clip survived: it is a single file again (the next save stores it that way).
      const one = loaded[0]!
      const single: EditSpec = { crop, trim: one.spec.trim, length: one.spec.kind === 'image' ? one.spec.length : null, loop: null, loopAuto: false, seq: null }
      setSource(one.source, single)
      baseFile = one.file
      seqTouched = true
      syncSeqState()
    } else {
      seqRuntime = new Map()
      baseFile = null
      const clips: SeqClipSpec[] = []
      for (const e of loaded) {
        const id = e.spec.id
        seqRuntime.set(id, { file: e.file, source: e.source })
        clips.push(e.spec)
      }
      const next = new SequenceSource(
        clips.map((c) => ({ spec: c, source: seqRuntime.get(c.id)!.source })),
        `${clips[0]!.name.replace(/\.[^.]+$/, '') || 'clips'}-sequence`,
      )
      const seq: SequenceSpec = { clips }
      setSource(next, { crop, trim: null, length: null, loop: null, loopAuto: false, seq })
    }
    Object.assign(settings, p.settings)
    resetHistory()
    audioRestoring = !!p.audio
    currentProjectId.value = p.id
    if (p.audio) void restoreAudio(p, audioToken)
    awaitingFirstFrame = true
    if (lost > 0) toast.warning(lost === 1 ? '1 clip could not be restored.' : `${lost} clips could not be restored.`, { description: 'The file is missing or cannot be decoded. The other clips are back.' })
    return 'ok'
  } finally {
    if (token === loadToken) loading.value = false
  }
}

function moveClip(id: string, dir: -1 | 1) {
  if (!seqEditable()) return
  const list = edit.seq!.clips
  const i = list.findIndex((c) => c.id === id)
  const j = i + dir
  if (i < 0 || j < 0 || j >= list.length) return
  const [c] = list.splice(i, 1)
  list.splice(j, 0, c!)
  commitSequence()
}
function removeClip(id: string) {
  if (!seqEditable()) return
  const list = edit.seq!.clips
  const i = list.findIndex((c) => c.id === id)
  if (i < 0 || list.length < 2) return
  list.splice(i, 1)
  const gone = seqRuntime.get(id)
  commitSequence() // the old sequence is released here (a collapse empties seqRuntime)
  // The clip waits in the graveyard so undo can bring it back, also when one file is left.
  seqRuntime.delete(id)
  if (gone) bury(id, gone)
}
/** Removes several clips in one commit (never all: the first one stays). Same rules as removeClip for undo and the collapse. */
function removeMany(ids: string[]) {
  if (!seqEditable()) return
  const list = edit.seq!.clips
  const drop = new Set(ids)
  if (list.every((c) => drop.has(c.id))) drop.delete(list[0]!.id)
  const gone = list.filter((c) => drop.has(c.id)).map((c) => c.id)
  if (gone.length === 0) return
  edit.seq!.clips = list.filter((c) => !drop.has(c.id))
  const entries = gone.map((id) => [id, seqRuntime.get(id)] as const)
  commitSequence()
  for (const [id] of entries) seqRuntime.delete(id)
  for (const [id, e] of entries) if (e) bury(id, e)
}
function moveClipTo(id: string, index: number) {
  if (!seqEditable() || !Number.isFinite(index)) return
  const list = edit.seq!.clips
  const i = list.findIndex((c) => c.id === id)
  const j = Math.min(list.length - 1, Math.max(0, Math.round(index)))
  if (i < 0 || i === j) return
  const [c] = list.splice(i, 1)
  list.splice(j, 0, c!)
  commitSequence()
}

/** True while a duplicate / split is loading its second source (one at a time). */
let seqBusy = false
/** Another source of a clip's file: every clip needs its own (decoder state, position). Null when it failed or the project changed. */
async function loadAnother(file: File): Promise<FrameSource | null> {
  const epoch = projectEpoch
  const tok = loadToken
  loading.value = true
  loadingName.value = file.name
  try {
    const src = await loadSource(file)
    if (epoch !== projectEpoch) {
      src.dispose()
      return null
    }
    return src
  } catch (e) {
    if (epoch === projectEpoch) toast.error(`Could not load ${file.name}.`, { description: e instanceof SourceError ? e.message : 'The file could not be read.' })
    return null
  } finally {
    if (tok === loadToken) loading.value = false
  }
}
const cloneClip = (c: SeqClipSpec): SeqClipSpec => cloneSequence({ clips: [c] }).clips[0]!
const dropSource = (src: FrameSource) => disposeEntries([{ source: src }])

async function duplicateClipAt(id: string): Promise<string | null> {
  if (!seqEditable() || seqBusy) return null
  const e0 = seqRuntime.get(id)
  if (!e0 || !edit.seq!.clips.some((c) => c.id === id)) return null
  if (edit.seq!.clips.length >= MAX_SEQ_CLIPS) {
    toast.info(`A sequence has up to ${MAX_SEQ_CLIPS} clips.`)
    return null
  }
  seqBusy = true
  try {
    const src = await loadAnother(e0.file)
    if (!src) return null
    // The project may have changed while it loaded: look everything up again.
    const list = edit.seq?.clips
    const i = list ? list.findIndex((c) => c.id === id) : -1
    if (!list || i < 0 || !seqEditable() || list.length >= MAX_SEQ_CLIPS || !seqRuntime.has(id)) {
      dropSource(src)
      return null
    }
    const nid = freshClipId()
    seqRuntime.set(nid, { file: e0.file, source: src })
    list.splice(i + 1, 0, fitClip({ ...cloneClip(list[i]!), id: nid }, src))
    commitSequence()
    return nid
  } finally {
    seqBusy = false
  }
}

/** The two halves of a clip cut `local` seconds into it; null when one would be too short. */
function planSplit(c: SeqClipSpec, src: FrameSource, local: number, nid: string): { a: SeqClipSpec; b: SeqClipSpec } | null {
  const min = c.kind === 'image' ? MIN_IMAGE_LENGTH : MIN_CLIP_LENGTH
  const len = clipLength(c, src.duration)
  if (!(local >= min) || !(len - local >= min)) return null
  const a: SeqClipSpec = { ...cloneClip(c), after: defaultTransition() }
  const b: SeqClipSpec = { ...cloneClip(c), id: nid }
  if (c.kind === 'image') {
    a.length = cleanImageLength(local)
    b.length = cleanImageLength(len - local)
  } else {
    const from = clipSourceIn(c)
    const to = c.trim ? Math.min(c.trim.end, src.duration) : src.duration
    const ta = fitTrim({ start: from, end: from + local }, src)
    // The second half starts exactly where the first ends (a first half that reaches the file end leaves nothing).
    const tb = ta && ta.end < src.duration - 1e-6 ? fitTrim({ start: ta.end, end: to }, src) : null
    if (!ta || !tb || ta.end - ta.start < min || tb.end - tb.start < min) return null
    a.trim = ta
    b.trim = tb
  }
  return { a, b }
}
/** Splits clip `id` into two with the already loaded `src` as the second half's own source; null (the caller drops `src`) when it cannot. */
function applySplit(id: string, local: number, src: FrameSource): string | null {
  const list = edit.seq?.clips
  const i = list ? list.findIndex((c) => c.id === id) : -1
  const e = seqRuntime.get(id)
  if (!list || i < 0 || !e || list.length >= MAX_SEQ_CLIPS) return null
  const nid = freshClipId()
  const plan = planSplit(list[i]!, e.source, local, nid)
  if (!plan) return null
  seqRuntime.set(nid, { file: e.file, source: src })
  list.splice(i, 1, plan.a, plan.b)
  commitSequence()
  return nid
}

async function splitClipAt(id: string | null): Promise<string | null> {
  if (seqBusy || exportBusy.value !== null) return null
  return id === null ? splitSingle() : splitSequenceClip(id)
}
async function splitSequenceClip(id: string): Promise<string | null> {
  const b = base.value
  if (!seqEditable() || !(b instanceof SequenceSource)) return null
  const list = edit.seq!.clips
  const i = list.findIndex((c) => c.id === id)
  const e = seqRuntime.get(id)
  if (i < 0 || !e) return null
  if (list.length >= MAX_SEQ_CLIPS) {
    toast.info(`A sequence has up to ${MAX_SEQ_CLIPS} clips.`)
    return null
  }
  const local = (source.value?.time ?? b.time) - b.layout.starts[i]!
  const sig = JSON.stringify(list[i])
  if (!planSplit(list[i]!, e.source, local, 'x')) {
    toast.info('Nothing to split here.')
    return null
  }
  seqBusy = true
  try {
    const src = await loadAnother(e.file)
    if (!src) return null
    // Only this clip's own spec matters (the cut is relative to it); if it changed meanwhile, the cut is off.
    const now = edit.seq?.clips.find((c) => c.id === id)
    const nid = now && seqEditable() && JSON.stringify(now) === sig ? applySplit(id, local, src) : null
    if (!nid) dropSource(src)
    return nid
  } finally {
    seqBusy = false
  }
}
/** The single open video or GIF, cut at the playhead (first pass of the kept range): it becomes a sequence of two clips. */
async function splitSingle(): Promise<string | null> {
  const b = base.value
  const f = baseFile
  const s = source.value
  if (!b || !f || !s || edit.seq || b.live || (b.kind !== 'video' && b.kind !== 'gif')) return null
  const kept = (edit.trim?.end ?? b.duration) - (edit.trim?.start ?? 0)
  const t = s.time
  const probe: SeqClipSpec = { id: 'x', name: f.name, kind: b.kind as SeqKind, length: null, trim: edit.trim ? { start: edit.trim.start, end: edit.trim.end } : null, after: defaultTransition() }
  if (!(t >= MIN_CLIP_LENGTH) || !(kept - t >= MIN_CLIP_LENGTH) || !planSplit(probe, b, t, 'y')) {
    toast.info('Nothing to split here.')
    return null
  }
  seqBusy = true
  try {
    const src = await loadAnother(f)
    if (!src) return null
    // Converting happens only now, in one go with the cut: a failed load leaves the single file untouched.
    if (base.value !== b || edit.seq || baseFile !== f || exportBusy.value !== null || !convertToSequence()) {
      dropSource(src)
      return null
    }
    const nid = applySplit(edit.seq!.clips[0]!.id, t, src)
    if (!nid) {
      dropSource(src)
      commitSequence() // one clip: back to the single file
      return null
    }
    return nid
  } finally {
    seqBusy = false
  }
}
function setClipLength(id: string, seconds: number) {
  if (!seqEditable() || !Number.isFinite(seconds)) return
  const c = edit.seq!.clips.find((x) => x.id === id)
  if (!c || c.kind !== 'image') return
  c.length = cleanImageLength(seconds)
  commitSequence()
}
function setClipMotion(id: string, motion: SeqMotion) {
  if (!seqEditable()) return
  const c = edit.seq!.clips.find((x) => x.id === id)
  const m = cleanMotion(motion)
  if (!c || c.kind !== 'image' || (c.motion ?? 'none') === m) return
  if (m === 'none') delete c.motion
  else c.motion = m
  commitSequence()
}
function setAllClipMotions(motion: SeqMotion) {
  if (!seqEditable()) return
  const m = cleanMotion(motion)
  const pics = edit.seq!.clips.filter((c) => c.kind === 'image' && (c.motion ?? 'none') !== m)
  if (pics.length === 0) return
  for (const c of pics) {
    if (m === 'none') delete c.motion
    else c.motion = m
  }
  commitSequence()
}
function setClipTrim(id: string, start: number, end: number) {
  if (!seqEditable() || !Number.isFinite(start) || !Number.isFinite(end)) return
  const c = edit.seq!.clips.find((x) => x.id === id)
  const e = seqRuntime.get(id)
  if (!c || !e || c.kind === 'image') return
  c.trim = fitTrim({ start, end }, e.source)
  commitSequence()
}
function setClipTransition(index: number, kind: TransitionKind, duration: number) {
  if (!seqEditable()) return
  const c = edit.seq!.clips[index]
  if (!c || index >= edit.seq!.clips.length - 1) return
  c.after = cleanTransition({ kind, duration })
  commitSequence()
}

/** One length for every picture so the sequence ends with the audio. Transitions overlap clips and depend on the lengths, so it iterates. */
function spreadToAudio() {
  const end = audioEndTime.value
  if (!seqEditable() || !(end > 0)) return
  const clips = edit.seq!.clips
  const pics = clips.filter((c) => c.kind === 'image')
  if (pics.length === 0) return
  const after = clips.map((c) => c.after)
  const totalOf = (lens: number[]) => layoutSequence(lens, after).total
  const current = clips.map((c) => clipLength(c, seqRuntime.get(c.id)?.source.duration ?? 0))
  const err0 = Math.abs(end - totalOf(current))
  const withLen = (len: number) => clips.map((c, i) => (c.kind === 'image' ? len : current[i]!))
  let len = cleanImageLength(pics.reduce((s, c) => s + clipLength(c, 0), 0) / pics.length)
  for (let i = 0; i < 20; i++) {
    const err = end - totalOf(withLen(len))
    if (Math.abs(err) < 0.001) break
    const next = cleanImageLength(len + err / pics.length)
    if (next === len) break
    len = next
  }
  const err1 = Math.abs(end - totalOf(withLen(len)))
  // Out of reach (clamped): the best effort only counts when it gets closer than now.
  if (err1 >= 0.001 && err1 >= err0) return
  if (pics.every((c) => clipLength(c, 0) === len)) return
  for (const c of pics) c.length = len
  commitSequence()
}
/**
 * Picture boundaries on beats. Walks the clips in order with a pointer into the beat list: a picture (not the last clip)
 * ends `every` beats after where it began (the first one at beat index every - 1); a GIF / video keeps its length and the
 * next picture counts from the first beat at or after its end. Pictures shorter than MIN_IMAGE_LENGTH skip further `every`
 * beats. Boundary times come from layoutSequence (transitions overlap), solved per picture by fixed-point steps; a second
 * and third sweep re-solve with the final lengths. The last clip, if a picture, ends with the audio when reachable.
 */
function cutOnBeats(every: number, beatList: number[]) {
  if (!seqEditable() || !Number.isFinite(every) || every < 1) return
  const step = Math.round(every)
  const bt = beatList.filter((t) => Number.isFinite(t) && t >= 0).sort((a, b) => a - b)
  const clips = edit.seq!.clips
  const n = clips.length
  if (bt.length < 2 || !clips.some((c) => c.kind === 'image')) return
  const after = clips.map((c) => c.after)
  const cur = clips.map((c) => clipLength(c, seqRuntime.get(c.id)?.source.duration ?? 0))
  const lens = cur.slice()
  const interval = cleanImageLength(((bt[bt.length - 1]! - bt[0]!) / (bt.length - 1)) * step)
  const solve = (i: number, target: number) => {
    for (let k = 0; k < 4; k++) {
      const next = cleanImageLength(lens[i]! + (target - boundaryTime(layoutSequence(lens, after), i)))
      if (next === lens[i]) break
      lens[i] = next
    }
  }
  const targets: (number | null)[] = clips.map(() => null)
  let k = step - 1
  let lastLen = interval
  for (let i = 0; i < n - 1; i++) {
    const L = layoutSequence(lens, after)
    if (clips[i]!.kind !== 'image') {
      const end = boundaryTime(L, i)
      let f = bt.findIndex((t) => t >= end - 1e-6)
      if (f < 0) f = bt.length
      k = f + step
      continue
    }
    const start = L.starts[i]!
    while (k < bt.length && bt[k]! - start < MIN_IMAGE_LENGTH) k += step
    if (k >= bt.length) {
      lens[i] = lastLen // beats ran out: keep the last interval
      continue
    }
    targets[i] = bt[k]!
    solve(i, bt[k]!)
    lastLen = lens[i]!
    k += step
  }
  const last = n - 1
  if (clips[last]!.kind === 'image') {
    const end = audioEndTime.value
    lens[last] = interval
    if (end > 0) {
      const keep = lens[last]!
      for (let it = 0; it < 4; it++) {
        const next = cleanImageLength(lens[last]! + (end - layoutSequence(lens, after).total))
        if (next === lens[last]) break
        lens[last] = next
      }
      if (Math.abs(end - layoutSequence(lens, after).total) > 0.01) lens[last] = keep
    }
  }
  for (let sweep = 0; sweep < 2; sweep++) for (let i = 0; i < n - 1; i++) if (targets[i] !== null) solve(i, targets[i]!)
  let changed = false
  clips.forEach((c, i) => {
    if (c.kind === 'image' && c.length !== lens[i] && clipLength(c, 0) !== lens[i]) {
      c.length = lens[i]!
      changed = true
    }
  })
  if (changed) commitSequence()
}
function setAllLengths(seconds: number) {
  if (!seqEditable() || !Number.isFinite(seconds)) return
  const len = cleanImageLength(seconds)
  const pics = edit.seq!.clips.filter((c) => c.kind === 'image' && clipLength(c, 0) !== len)
  if (pics.length === 0) return
  for (const c of pics) c.length = len
  commitSequence()
}
/** One length for the given pictures in one commit. */
function setLengths(ids: string[], seconds: number) {
  if (!seqEditable() || !Number.isFinite(seconds)) return
  const len = cleanImageLength(seconds)
  const want = new Set(ids)
  const pics = edit.seq!.clips.filter((c) => want.has(c.id) && c.kind === 'image' && clipLength(c, 0) !== len)
  if (pics.length === 0) return
  for (const c of pics) c.length = len
  commitSequence()
}
function setAllTransitions(kind: TransitionKind, duration: number) {
  if (!seqEditable()) return
  const t = cleanTransition({ kind, duration })
  const list = edit.seq!.clips.slice(0, -1).filter((c) => c.after.kind !== t.kind || c.after.duration !== t.duration)
  if (list.length === 0) return
  for (const c of list) c.after = { ...t }
  commitSequence()
}

function onCrop(crop: CropSpec) {
  // Replaced, not merged: a free crop's size must not linger on a fixed ratio.
  edit.crop = cleanCrop(crop)
  rebuild()
}
// ---- Trim. The timeline calls these through `transport`. One function applies a trim step: the edit, the wrapper
// chain, the sound slice and the clips / sound cuts that stay on their picture (see shiftAudio) change together; nothing
// is reacting to anything. A gesture (handle drag) takes its anchors once, so every step is computed from where the
// gesture began and dragging back restores exactly.
let trimSession: { anchors: TrimAnchors; start0: number } | null = null
const trimmable = () => {
  const b = base.value
  return !!b && b.isAnimated && !b.live && !edit.seq && exportBusy.value === null
}
function trimBegin() {
  if (!trimmable()) return
  trimSession = { anchors: anchorAudio(), start0: edit.trim?.start ?? 0 }
}
function trimEnd() {
  trimSession = null
}
/** `handle` is the end that moved: playback pauses and the picture shows that end, so the cut can be judged. */
function setTrim(start: number, end: number, handle?: 'start' | 'end') {
  const b = base.value
  if (!b || !trimmable()) return
  const session = trimSession ?? { anchors: anchorAudio(), start0: edit.trim?.start ?? 0 }
  const next = fitTrim({ start, end }, b)
  edit.trim = next
  const from = next?.start ?? 0
  const to = next?.end ?? b.duration
  if (edit.loopAuto) {
    // The clips move with the picture first, so the new loop is the end of the clips where they will be.
    shiftAudio(session.anchors, from - session.start0, to - from)
    edit.loop = cleanLoop(audioEndTime.value, to - from)
  } else if (edit.loop != null) {
    // A loop that is no longer longer than the kept range is dropped.
    edit.loop = cleanLoop(edit.loop, to - from)
  }
  rebuild()
  if (!edit.loopAuto) shiftAudio(session.anchors, from - session.start0, to - from)
  if (handle) {
    b.pause()
    const t = handle === 'end' ? to - from : 0
    transport.time.value = t
    playhead.value = t
    const src = source.value
    // A looped video: the wrapper's own seek (its position is on the looped timeline).
    if (src && src.duration > to - from + 1e-6) void src.seek(handle === 'end' ? Math.max(0, to - from - 1e-3) : 0)
    else void b.seek(handle === 'end' ? to - 1e-3 : from + 1e-6)
  }
}
function resetTrim() {
  const b = base.value
  if (b) setTrim(0, b.duration)
}

/** The Export tab's Size: crop to a size preset (keeping the crop's centre), to a free rectangle, or back to the original. */
function setFrame(choice: FrameChoice) {
  const b = base.value
  if (!b || exportBusy.value !== null) return
  if (choice === 'original') {
    onCrop({ ratio: 'original', x: 0.5, y: 0.5 })
    return
  }
  const cur = edit.crop
  if (choice === 'free') {
    if (cur.ratio !== 'free') onCrop(freeCropOf(b.width, b.height, cropRect(b.width, b.height, cur)))
    return
  }
  const preset = presetOf(choice)
  if (!preset || cur.ratio === preset.id) return
  const ratio = preset.id as Exclude<CropRatio, 'original' | 'free'>
  onCrop(cur.ratio === 'free' ? ratioCropAround(b.width, b.height, ratio, freeRect(cur)) : { ratio, x: cur.x, y: cur.y })
}

// ---- Several files at once: picking or dropping several pictures or clips puts them in a row as a sequence.
/** Files from the picker or a drop: several pictures or clips become a sequence, a sound goes onto the timeline, one file opens. */
function openFiles(files: File[]): boolean {
  const sounds = files.filter(isAudioFile)
  const media = selectMediaFiles(files.filter((f) => !isAudioFile(f)))
  if (media.files.length < 2 && !(media.files.length === 1 && sounds.length > 0)) return false
  if (media.over > 0) toast.info(`Only the first ${media.files.length} files are used.`)
  if (media.skipped > 0) toast.info(media.skipped === 1 ? '1 file was skipped: not a picture or video.' : `${media.skipped} files were skipped: not pictures or videos.`)
  // A mixed drop opens the pictures or videos first; the sounds go onto the timeline once that worked.
  void (async () => {
    const ok = media.files.length > 1 ? await openAsSequence(media.files) : (await openFile(media.files[0]!)) === 'ok'
    if (ok) editMode.value = 'video'
    if (ok && sounds.length > 0) await addDroppedAudio(sounds)
  })()
  return true
}
const isStill = (f: File) => mediaKind(f) === 'image'
/** A drop or paste is an Image job when it is only stills and nothing is open or the Image editor is. */
const imageIntent = (files: File[]) => files.length > 0 && files.every(isStill) && (!base.value || editMode.value === 'image')

/** Stills in the Image editor: one opens, several become an image set (the first is shown). */
async function openImages(files: File[]) {
  const stills = files.filter(isStill).slice(0, MAX_BATCH)
  if (stills.length < files.length) toast.info('Only still pictures open here. Use Video for clips.')
  if (stills.length === 0) return
  if ((await openFile(stills[0]!)) !== 'ok' || editMode.value !== 'image' || stills.length < 2) return
  imageSet.value = stills
  // The whole set is one Recent entry ("a.png +2"); switching pictures never adds one.
  const id = currentProjectId.value
  if (!id) return
  await saveProjectSet(id, stills.slice(1)).catch(() => {})
  await renameSaved(id, `${stills[0]!.name} +${stills.length - 1}`).catch(() => {})
}

/** One file in the Video editor: a still opens with the timeline. */
async function openAsVideo(f: File) {
  if ((await openFile(f)) === 'ok') editMode.value = 'video'
}

/** A picture of the set: same look, the set stays (openFile's setSource clears it). Temporary: the set's Recent entry stays the open project. */
async function openFromSet(f: File) {
  const set = imageSet.value
  const id = currentProjectId.value
  if ((await openFile(f, undefined, true, { ...settings })) !== 'ok') return
  imageSet.value = set
  currentProjectId.value = id
}

/** "Start screen" is the browser Back from the editor (onPopState closes the project). */
const backToStart = () => history.back()

/** "Make a video": the open picture gets a timeline; a set becomes a sequence of its pictures. */
async function makeVideo() {
  const set = imageSet.value
  if (set.length > 1 ? await openAsSequence(set) : true) editMode.value = 'video'
}

function onPickMany(files: File[], mode?: EditMode) {
  if (mode ? mode === 'image' : imageIntent(files)) return void openImages(files)
  if (openFiles(files)) return
  const f = files[0]
  if (f && qr.value && isAudioFile(f)) {
    toast.info(QR_BLOCKED)
    return
  }
  if (f) void openAsVideo(f)
}

function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  onPickMany(files, base.value ? editMode.value : undefined)
}

function onDragEnter(e: DragEvent) {
  if (!hasFiles(e)) return
  e.preventDefault()
  dragDepth++
  dragging.value = true
}
function onDragOver(e: DragEvent) {
  if (hasFiles(e)) e.preventDefault()
}
function onDragLeave(e: DragEvent) {
  if (!hasFiles(e)) return
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) dragging.value = false
}
/** A dropped sound goes onto the timeline of the open picture or video; it never replaces the source. */
async function addDroppedAudio(files: File[]) {
  if (qr.value) {
    toast.info(QR_BLOCKED)
    return
  }
  const src = source.value
  if (!src || !base.value) {
    toast.info('Open a picture or video first, then drop the sound on it.')
    return
  }
  if (src.live) {
    toast.info('Sound cannot be added to the live camera.')
    return
  }
  if (editMode.value === 'image') {
    editMode.value = 'video'
    toast.info('Switched to video.')
  }
  for (const f of files) {
    if (!(await addClipFromFile(f))) break // the reason is toasted from the store's error
  }
}
function onDrop(e: DragEvent) {
  if (!hasFiles(e)) return
  e.preventDefault()
  dragDepth = 0
  dragging.value = false
  const files = Array.from(e.dataTransfer?.files ?? [])
  const f = files[0]
  if (!f) return
  if (imageIntent(files)) return void openImages(files)
  if (openFiles(files)) return
  if (isAudioFile(f)) void addDroppedAudio(files.filter(isAudioFile))
  else void openAsVideo(f)
}
function onPaste(e: ClipboardEvent) {
  const t = e.target as HTMLElement | null
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
  const f = Array.from(e.clipboardData?.files ?? []).find((x) => x.type.startsWith('image/') || x.type.startsWith('video/'))
  if (f) {
    e.preventDefault()
    onPickMany([f])
  }
}

function onKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.altKey || isTyping(e.target) || overlayOpen()) return
  const key = e.key.toLowerCase()
  if (e.ctrlKey || e.metaKey) {
    if (key === 'z') {
      e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
    } else if (key === 'y') {
      e.preventDefault()
      redo()
    } else if (key === 'o') {
      e.preventDefault()
      fileInput.value?.click()
    } else if (key === 's') {
      e.preventDefault()
      if (source.value) void downloadPng(source.value, settings)
    }
    return
  }
  if (e.key === '?') {
    e.preventDefault()
    shortcutsOpen.value = true
  }
}
/** Copy with nothing selected copies the ASCII text of the current frame. */
function onCopy(e: ClipboardEvent) {
  const t = e.target as Element | null
  if (!source.value || isTyping(t) || overlayOpen() || window.getSelection()?.toString()) return
  e.preventDefault()
  try {
    e.clipboardData?.setData('text/plain', exportText(source.value, effectiveSettings(settings, source.value.time)))
    toast.success('Text copied to the clipboard.')
  } catch {
    void copyAscii(source.value, settings) // applies the Audio FX look itself
  }
}

function prefetchChunks() {
  void loadTimeline().catch(() => {})
  void loadShortcuts().catch(() => {})
  void import('./components/ExportTab.vue').catch(() => {})
  void import('./components/ReactiveTab.vue').catch(() => {})
}

onMounted(() => {
  const idle = (window as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback
  if (idle) idle(prefetchChunks)
  else setTimeout(prefetchChunks, 1500)
  // ?demo=1 | night | looks | sequence (the landing's "Try the demo") opens a demo, then the query is dropped.
  // ?open=handoff takes the files the landing page left in IndexedDB and opens them as if they were picked.
  if (liveKind) {
    try {
      history.replaceState(history.state, '', location.pathname + location.search + liveHash) // keep the look for a reload
    } catch {
      /* ignore */
    }
    void startLive()
  }
  const params = new URLSearchParams(location.search)
  const demo = params.get('demo')
  const handoff = params.get('open') === HANDOFF_PARAM
  if (demo !== null || handoff) {
    params.delete('demo')
    if (handoff) params.delete('open')
    const q = params.toString()
    try {
      history.replaceState(history.state, '', location.pathname + (q ? `?${q}` : '') + location.hash)
    } catch {
      /* ignore */
    }
    if (demo !== null && (demo === '1' || DEMO_NAMES.includes(demo))) openDemo(demo === '1' ? 'night' : (demo as DemoName))
    else if (handoff) {
      void takeHandoff()
        .then((files) => {
          if (files.length > 0) onPickMany(files)
        })
        .catch(() => {})
    }
  }
  window.addEventListener('popstate', onPopState)
  window.addEventListener('keydown', onKey)
  window.addEventListener('copy', onCopy)
  window.addEventListener('dragenter', onDragEnter)
  window.addEventListener('dragover', onDragOver)
  window.addEventListener('dragleave', onDragLeave)
  window.addEventListener('drop', onDrop)
  window.addEventListener('paste', onPaste)
  window.addEventListener('pagehide', onPageHide)
  transportHandlers.trimBegin = trimBegin
  transportHandlers.setTrim = setTrim
  transportHandlers.trimEnd = trimEnd
  transportHandlers.resetTrim = resetTrim
  transportHandlers.setStillLength = setStillLength
  transportHandlers.setLoopLength = setLoopLength
  transportHandlers.setLoopAuto = setLoopAuto
  transportHandlers.clipAdded = onAudioClipAdded
  sequenceHandlers.addClips = (files) => void addClips(files)
  sequenceHandlers.move = moveClip
  sequenceHandlers.moveTo = moveClipTo
  sequenceHandlers.duplicate = duplicateClipAt
  sequenceHandlers.split = splitClipAt
  sequenceHandlers.remove = removeClip
  sequenceHandlers.removeMany = removeMany
  sequenceHandlers.setLengths = setLengths
  sequenceHandlers.setLength = setClipLength
  sequenceHandlers.setTrim = setClipTrim
  sequenceHandlers.setTransition = setClipTransition
  sequenceHandlers.spreadToAudio = spreadToAudio
  sequenceHandlers.setAllLengths = setAllLengths
  sequenceHandlers.setMotion = setClipMotion
  sequenceHandlers.setAllMotions = setAllClipMotions
  sequenceHandlers.cutOnBeats = cutOnBeats
  sequenceHandlers.setAllTransitions = setAllTransitions
  sequenceHandlers.soundReady = soundReady
  sequenceHandlers.fileOf = (id) => (id === null ? baseFile : (seqRuntime.get(id)?.file ?? null))
  frameHandlers.set = setFrame
  void refreshProjects()
  document.addEventListener('visibilitychange', onHide)
})
onBeforeUnmount(() => {
  window.removeEventListener('popstate', onPopState)
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('copy', onCopy)
  window.removeEventListener('dragenter', onDragEnter)
  window.removeEventListener('dragover', onDragOver)
  window.removeEventListener('dragleave', onDragLeave)
  window.removeEventListener('drop', onDrop)
  window.removeEventListener('paste', onPaste)
  window.removeEventListener('pagehide', onPageHide)
  document.removeEventListener('visibilitychange', onHide)
  delete transportHandlers.trimBegin
  delete transportHandlers.setTrim
  delete transportHandlers.trimEnd
  delete transportHandlers.resetTrim
  delete transportHandlers.setStillLength
  delete transportHandlers.setLoopLength
  delete transportHandlers.setLoopAuto
  delete transportHandlers.clipAdded
  for (const k of Object.keys(sequenceHandlers) as (keyof typeof sequenceHandlers)[]) delete sequenceHandlers[k]
  delete frameHandlers.set
  flushSettings()
  clearTimeout(projectTimer)
  cancelExport()
  source.value?.dispose()
  clearGraveyard()
})

</script>

<template>
  <ElfConfigProvider locale="en">
    <ElfTooltipProvider>
      <div v-if="liveKind" class="fixed inset-0 flex items-center justify-center" :style="{ background: settings.bgColor }">
        <PreviewStage v-if="source && base" ref="stage" kiosk :source="source" :base="base" :edit="edit" :settings="hoverLook ?? settings" @shown="onShown" />
        <ElfButton v-else-if="liveStart" @click="startLive">Start</ElfButton>
        <p v-else-if="liveError" class="px-4 text-center text-xs text-neutral-500">{{ liveError }}</p>
      </div>
      <div v-else class="flex h-dvh flex-col bg-background text-foreground">
        <header class="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-4 py-2 max-sm:gap-x-1 max-sm:px-3">
          <ElfTooltip v-if="available">
            <ElfTooltipTrigger as-child>
              <ElfButton
                variant="ghost"
                size="icon"
                class="-ml-2 size-8 max-lg:size-10"
                :aria-label="expanded ? 'Hide recent projects' : 'Show recent projects'"
                :aria-expanded="expanded"
                aria-controls="recent-sidebar"
                @click="toggleRecent"
              >
                <PanelLeft class="size-4" aria-hidden="true" />
              </ElfButton>
            </ElfTooltipTrigger>
            <ElfTooltipContent>{{ expanded ? 'Hide recent' : 'Show recent' }}</ElfTooltipContent>
          </ElfTooltip>
          <h1 class="min-w-0 flex-1 truncate text-base font-semibold max-sm:text-sm">
            {{ APP_NAME }} <span class="text-sm font-normal text-muted-foreground max-sm:hidden">made by {{ APP_AUTHOR }}</span>
            <template v-if="projectName">
              <span class="mx-1 font-normal text-muted-foreground max-sm:hidden" aria-hidden="true">/</span>
              <span class="inline-block max-w-[16rem] truncate align-bottom text-sm font-normal text-muted-foreground max-sm:hidden" :title="projectName">{{ projectName }}</span>
              <ElfBadge variant="outline" class="ml-2 align-bottom max-sm:hidden">{{ editMode === 'image' ? 'Image' : 'Video' }}</ElfBadge>
            </template>
          </h1>
          <div class="flex items-center gap-1">
            <ElfTooltip>
              <ElfTooltipTrigger as-child>
                <ElfButton variant="ghost" size="icon" class="size-8 sm:max-lg:size-10" aria-label="Undo" :disabled="!canUndo" @click="undo">
                  <Undo2 class="size-4" aria-hidden="true" />
                </ElfButton>
              </ElfTooltipTrigger>
              <ElfTooltipContent>Undo (Ctrl+Z)</ElfTooltipContent>
            </ElfTooltip>
            <ElfTooltip>
              <ElfTooltipTrigger as-child>
                <ElfButton variant="ghost" size="icon" class="size-8 sm:max-lg:size-10" aria-label="Redo" :disabled="!canRedo" @click="redo">
                  <Redo2 class="size-4" aria-hidden="true" />
                </ElfButton>
              </ElfTooltipTrigger>
              <ElfTooltipContent>Redo (Ctrl+Shift+Z)</ElfTooltipContent>
            </ElfTooltip>
            <ElfTooltip>
              <ElfTooltipTrigger as-child>
                <ElfButton variant="ghost" size="icon" class="size-8 max-lg:hidden" aria-label="Keyboard shortcuts" @click="shortcutsOpen = true">
                  <Keyboard class="size-4" aria-hidden="true" />
                </ElfButton>
              </ElfTooltipTrigger>
              <ElfTooltipContent>Keyboard shortcuts (?)</ElfTooltipContent>
            </ElfTooltip>
          </div>
          <div v-if="source" class="flex items-center gap-2">
            <template v-if="qr">
              <ElfBadge :variant="qrScan === 'ok' ? 'success' : qrScan === 'bad' ? 'warning' : 'outline'" class="gap-1 max-lg:h-7" role="status">
                <LoaderCircle v-if="qrScan === 'checking'" class="size-3 animate-spin" aria-hidden="true" />
                <CircleCheck v-else-if="qrScan === 'ok'" class="size-3" aria-hidden="true" />
                <TriangleAlert v-else class="size-3" aria-hidden="true" />
                {{ qrScan === 'ok' ? 'Scans' : qrScan === 'bad' ? 'May not scan' : 'Checking' }}
              </ElfBadge>
            </template>
            <ElfDropdownMenu>
              <ElfTooltip>
                <ElfTooltipTrigger as-child>
                  <ElfDropdownMenuTrigger as-child>
                    <ElfButton variant="outline" size="sm" class="max-lg:h-10 max-sm:w-10 max-sm:px-0" aria-label="Open" :loading="loading || cameraStarting">
                      <FolderOpen class="size-4 sm:hidden" aria-hidden="true" />
                      <span class="max-sm:hidden">Open</span>
                      <ChevronDown class="size-4 max-sm:hidden" aria-hidden="true" />
                    </ElfButton>
                  </ElfDropdownMenuTrigger>
                </ElfTooltipTrigger>
                <ElfTooltipContent class="sm:hidden">Open</ElfTooltipContent>
              </ElfTooltip>
              <ElfDropdownMenuContent align="end" class="max-w-[calc(100vw-1rem)]">
                <ElfDropdownMenuItem :disabled="loading" @select="fileInput?.click()">
                  <FolderOpen class="size-4" aria-hidden="true" />
                  {{ editMode === 'image' ? 'Open images…' : 'Open video or clips…' }}
                  <ElfDropdownMenuShortcut>Ctrl+O</ElfDropdownMenuShortcut>
                </ElfDropdownMenuItem>
                <template v-if="editMode === 'image'">
                  <ElfDropdownMenuItem v-if="!qr" :disabled="loading" @select="openQrDialog">
                    <QrCode class="size-4" aria-hidden="true" />
                    QR code
                  </ElfDropdownMenuItem>
                  <ElfDropdownMenuSeparator v-if="!qr" />
                  <ElfDropdownMenuItem v-if="!qr" :disabled="loading" @select="makeVideo">
                    <Clapperboard class="size-4" aria-hidden="true" />
                    Make a video
                  </ElfDropdownMenuItem>
                </template>
                <template v-else>
                  <ElfDropdownMenuItem v-if="cameraSupported && !source.live" :disabled="loading || cameraStarting" @select="useCamera">
                    <Camera class="size-4" aria-hidden="true" />
                    Camera
                  </ElfDropdownMenuItem>
                  <ElfDropdownMenuItem v-if="screenSupported && !source.live" :disabled="loading || cameraStarting" @select="shareScreen">
                    <MonitorUp class="size-4" aria-hidden="true" />
                    Share screen
                  </ElfDropdownMenuItem>
                </template>
                <ElfDropdownMenuSeparator />
                <ElfDropdownMenuItem @select="backToStart">
                  <House class="size-4" aria-hidden="true" />
                  Start screen
                </ElfDropdownMenuItem>
              </ElfDropdownMenuContent>
            </ElfDropdownMenu>
            <QuickExport :source="source" :settings="settings" />
          </div>
        </header>

        <main class="relative flex min-h-0 flex-1 flex-col max-lg:overflow-y-auto lg:flex-row">
          <aside v-if="columnOpen" id="recent-sidebar" class="hidden w-64 shrink-0 flex-col gap-2 border-r border-border p-3 lg:flex" aria-label="Recent">
            <h2 class="text-xs font-medium text-muted-foreground">Recent</h2>
            <RecentList @open="openProject" />
          </aside>
          <section class="relative flex min-h-0 min-w-0 shrink-0 flex-col lg:flex-1 gap-2 overflow-x-hidden p-3 [&>*]:min-w-0" :class="source && base ? 'max-lg:pb-[calc(45dvh+0.75rem)]' : ''" aria-label="Preview">
            <template v-if="source && base">
              <ImageSetStrip v-if="editMode === 'image' && imageSet.length > 1" :files="imageSet" :current="base.name" :busy="exportBusy !== null" @open="openFromSet" @export-all="runBatch(imageSet, settings, !qr)" />
              <PreviewStage ref="stage" :source="source" :base="base" :edit="edit" :settings="hoverLook ?? settings" @shown="onShown" @crop="onCrop" @recorded="onRecorded" />
              <TimelineEditor v-if="!qr && editMode === 'video'" />
            </template>
            <template v-else>
              <FirstRunTip />
              <EmptyState :loading="loading" @pick="onPickMany" @demo="openDemo" @source="openSource" @qr="openQrDialog" />
            </template>
            <div v-if="loading" class="absolute inset-3 z-10 flex flex-col items-center justify-center gap-3 rounded-xl bg-background/80 p-4 text-center">
              <ElfSpinner size="lg" label="Loading file" />
              <span class="max-w-full truncate text-sm text-muted-foreground">{{ loadingName }}</span>
            </div>
          </section>

          <aside
            class="min-h-0 w-full min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain border-t border-border p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:w-[380px] lg:flex-none lg:pb-3 lg:border-t-0 lg:border-l lg:[scrollbar-gutter:stable]"
            :class="source && base ? ['max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-20 max-lg:flex-none max-lg:rounded-t-2xl max-lg:bg-background max-lg:pt-0 max-lg:shadow-[0_-4px_16px_rgb(0_0_0/0.3)] max-lg:transition-[height] motion-reduce:transition-none', sheetFull ? 'max-lg:h-[85dvh]' : 'max-lg:h-[45dvh]'] : ''"
            aria-label="Settings"
          >
            <button
              v-if="source && base"
              type="button"
              class="sticky top-0 z-10 -mx-3 mb-1 flex h-7 w-[calc(100%+1.5rem)] cursor-pointer touch-none items-center justify-center bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
              :aria-label="sheetFull ? 'Shrink settings' : 'Expand settings'"
              :aria-expanded="sheetFull"
              @click="onHandleClick"
              @pointerdown="onHandleDown"
              @pointerup="onHandleUp"
            >
              <span class="h-1 w-10 rounded-full bg-muted-foreground/40" aria-hidden="true" />
            </button>
            <SettingsPanel :model-value="editingLookRegion?.look ?? settings" :source="source" />
          </aside>
        </main>

        <ShortcutsDialog v-if="shortcutsMounted" v-model:open="shortcutsOpen" />
        <QrDialog v-if="qrMounted" v-model:open="qrOpen" :initial="qrDraft" :current="qrCurrent" :font-id="settings.fontId" @created="onQrCreated" />
        <ElfSheet v-if="!wide" v-model:open="sheetOpen">
          <ElfSheetContent id="recent-sidebar" side="left" class="gap-2">
            <ElfSheetHeader>
              <ElfSheetTitle>Recent</ElfSheetTitle>
              <ElfSheetDescription class="sr-only">Projects saved in this browser. Open one to keep editing it.</ElfSheetDescription>
            </ElfSheetHeader>
            <div class="flex min-h-0 flex-1 flex-col">
              <RecentList @open="openProject" />
            </div>
          </ElfSheetContent>
        </ElfSheet>
        <input ref="fileInput" type="file" multiple class="hidden" :accept="base && editMode === 'image' ? IMAGE_ACCEPT : ACCEPT" aria-label="Choose file" @change="onPick" />

        <div
          v-if="dragging"
          class="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/85 p-6 text-center"
          role="status"
        >
          <p class="rounded-xl border border-dashed border-primary px-8 py-10 text-lg font-medium">Drop the file</p>
        </div>
      </div>
      <ElfToaster v-if="!liveKind" :position="toastPosition" />
    </ElfTooltipProvider>
  </ElfConfigProvider>
</template>
