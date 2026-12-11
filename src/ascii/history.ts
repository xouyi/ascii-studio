// Undo / redo of the whole project: the look, the timeline (audio clips, regions) and the crop / trim / loop / sequence edit.
// A snapshot is a plain deep copy made once per committed step, never per slider tick; steps are compared by their JSON text.
// Framework-free.

import type { AudioSpec } from './audio/types'
import type { EditSpec } from './edit'
import type { Settings } from './settings'

export const HISTORY_LIMIT = 100

export interface ProjectSnapshot {
  settings: Settings
  audio: AudioSpec
  edit: EditSpec
  /** The clip id the open single file carried when this was taken (null: a sequence, or older snapshots); lets undo cross single file <-> sequence. */
  single?: string | null
}

function keyOf(s: ProjectSnapshot): string {
  return JSON.stringify(s)
}

interface Step {
  key: string
  snap: ProjectSnapshot
}
const step = (snap: ProjectSnapshot): Step => ({ key: keyOf(snap), snap })

export class ProjectHistory {
  private past: Step[] = []
  private future: Step[] = []
  private head: Step

  constructor(initial: ProjectSnapshot) {
    this.head = step(initial)
  }

  get canUndo() {
    return this.past.length > 0
  }
  get canRedo() {
    return this.future.length > 0
  }

  /** Records `current` (a snapshot nobody else holds) as a new step when it differs from the last one. Returns whether it did. */
  commit(current: ProjectSnapshot): boolean {
    const next = step(current)
    if (next.key === this.head.key) return false
    this.past.push(this.head)
    if (this.past.length > HISTORY_LIMIT) this.past.shift()
    this.head = next
    this.future.length = 0
    return true
  }

  /** Makes `current` the last step without recording one (after a restore: what the app really ended up with). */
  rebase(current: ProjectSnapshot): void {
    this.head = step(current)
  }

  /** Forgets every step; `current` is the new start. */
  reset(current: ProjectSnapshot): void {
    this.past = []
    this.future = []
    this.head = step(current)
  }

  /** The snapshot to go back to, or null. Commit pending changes first. */
  undo(): ProjectSnapshot | null {
    const prev = this.past.pop()
    if (!prev) return null
    this.future.push(this.head)
    this.head = prev
    return prev.snap
  }

  redo(): ProjectSnapshot | null {
    const next = this.future.pop()
    if (!next) return null
    this.past.push(this.head)
    this.head = next
    return next.snap
  }
}
