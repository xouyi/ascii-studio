import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ProjectHistory, type ProjectSnapshot } from '../ascii/history'
import { cloneEdit, type EditSpec } from '../ascii/edit'
import type { Settings } from '../ascii/settings'
import { audioSpec, forgetRemovedClips, restoreAudioSpec, revision } from './useAudioTimeline'

/** A change counts as finished after this long without another one, so a slider or clip drag is one step. */
const SETTLE_MS = 450

export interface ProjectHistoryHooks {
  /** Puts an edit snapshot back (crop, trim, loop, still length, sequence order and lengths) through the app's own paths. */
  restoreEdit(edit: EditSpec, single: string | null): void
  /** The clip id the open single file has in history (null while a sequence or no file is open). */
  singleId(): string | null
  /** True while undo / redo must not run (an export is using the picture, a project is still loading). */
  blocked(): boolean
}

/**
 * One undo history for the look settings, the whole timeline (`audioSpec`) and the edit (`edit`). A change of any of them starts a
 * timer; the step is recorded when 450 ms pass without another. Restoring never records a step: it runs under a plain flag and the
 * history is re-baselined to what the app really holds once the watchers it triggered have run. Nothing here watches what it writes.
 */
export function useProjectHistory(settings: Settings, edit: EditSpec, hooks: ProjectHistoryHooks) {
  const capture = (): ProjectSnapshot => ({ settings: { ...settings }, audio: JSON.parse(JSON.stringify(audioSpec)), edit: cloneEdit(edit), single: hooks.singleId() })
  const history = new ProjectHistory(capture())
  const canUndo = ref(false)
  const canRedo = ref(false)
  let timer = 0
  /** Set while a restore or a reset settles: no step is recorded. */
  let quiet = false
  let undoing = false

  function sync() {
    canUndo.value = history.canUndo
    canRedo.value = history.canRedo
  }
  function settle() {
    clearTimeout(timer)
    timer = 0
    if (quiet) return
    if (history.commit(capture())) sync()
  }
  function schedule() {
    if (quiet) return
    clearTimeout(timer)
    timer = window.setTimeout(settle, SETTLE_MS)
  }
  watch(settings, schedule, { deep: true })
  watch(edit, schedule, { deep: true })
  watch(revision, schedule)

  /** After the watchers a restore / reset triggered have run, what the app holds is the new baseline. */
  function settleQuietly(after: () => void) {
    quiet = true
    void nextTick(() => {
      quiet = false
      undoing = false
      after()
    })
  }

  function go(dir: 'undo' | 'redo'): boolean {
    if (quiet || hooks.blocked()) return false
    settle()
    const snap = dir === 'undo' ? history.undo() : history.redo()
    if (!snap) return false
    clearTimeout(timer)
    timer = 0
    undoing = true
    settleQuietly(() => {
      history.rebase(capture())
      sync()
    })
    Object.assign(settings, snap.settings)
    restoreAudioSpec(snap.audio)
    hooks.restoreEdit(cloneEdit(snap.edit), snap.single ?? null)
    sync()
    return true
  }

  /** A new project / file opened, start over. */
  function reset() {
    clearTimeout(timer)
    timer = 0
    forgetRemovedClips()
    history.reset(capture())
    settleQuietly(() => {
      history.reset(capture())
      sync()
    })
    sync()
  }

  onBeforeUnmount(() => clearTimeout(timer))
  return { canUndo, canRedo, undo: () => go('undo'), redo: () => go('redo'), reset, restoring: () => undoing }
}
