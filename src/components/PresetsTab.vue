<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import {
  ElfButton, ElfDropdownMenu, ElfDropdownMenuContent, ElfDropdownMenuItem, ElfDropdownMenuSeparator, ElfDropdownMenuTrigger,
  ElfTooltip, ElfTooltipContent, ElfTooltipTrigger, toast,
} from '@xouyi/elfui'
import { ChevronRight, Copy, Dices, Download, Ellipsis, FileJson, Grid3x3, LayoutGrid, Link, Pencil, Plus, RefreshCw, Trash2, Upload } from '@lucide/vue'
import { downloadBlob } from '../ascii/export'
import { PRESET_GROUPS, PRESETS, presetSettings, type Preset, type Settings } from '../ascii/settings'
import type { FrameSource } from '../ascii/source'
import { MAX_USER_PRESETS, PresetFileError, toPreset } from '../ascii/userPresets'
import { REGION_LOCKED_KEYS } from '../ascii/regions'
import { baseLook, editingLookRegion } from '../composables/useAudioTimeline'
import { applyLinkOnLoad, copyLookLink } from '../composables/useShareLink'
import { demoRequest, hoverLook, lastPreset, lookActive, pickOther } from '../composables/useLookPreview'
import { busy as exportBusy } from '../composables/useExport'
import { useThumbnails } from '../composables/useThumbnails'
import { useUserPresets } from '../composables/useUserPresets'
import { useFavouritePresets } from '../composables/useFavouritePresets'
import FavStar from './FavStar.vue'
import PresetCard from './PresetCard.vue'

const s = defineModel<Settings>({ required: true })
const props = defineProps<{ source: FrameSource | null }>()

const COMPACT_KEY = 'ascii-studio:presets-compact'
const compact = ref(false)
try {
  compact.value = localStorage.getItem(COMPACT_KEY) === '1'
} catch {
  /* storage unavailable */
}
watch(compact, (v) => {
  try {
    localStorage.setItem(COMPACT_KEY, v ? '1' : '0')
  } catch {
    /* storage unavailable */
  }
})
const gridCls = computed(() => (compact.value ? 'grid-cols-3' : 'grid-cols-2'))

const user = useUserPresets()
applyLinkOnLoad(baseLook.value ?? s.value)
const userItems = computed(() => user.presets.value.map(toPreset))
const allLooks = computed(() => [...userItems.value, ...PRESETS])
const favs = useFavouritePresets(() => new Set(allLooks.value.map((p) => p.id)))
const favItems = computed(() => favs.ids.value.map((id) => allLooks.value.find((p) => p.id === id)!))
const byGroup = PRESET_GROUPS.map((g) => ({ group: g, list: PRESETS.filter((p) => p.group === g) })).filter((g) => g.list.length)

const { vThumb, refresh } = useThumbnails({ source: () => props.source, settings: () => s.value, looks: () => allLooks.value })
// Reads the user's presets, writes nothing reactive (it prunes pipelines and schedules a redraw).
watch(() => user.presets.value, refresh, { flush: 'post' })

// ---------------------------------------------------------------- active state
const activeLooks = computed(() => new Set(allLooks.value.filter((p) => lookActive(p, s.value)).map((p) => p.id)))

/** The settings a preset gives here (a look region cannot change the layout keys: they stay as they are). */
function lookFor(p: Preset): Partial<Settings> {
  const next: Partial<Settings> = presetSettings(p, s.value)
  if (editingLookRegion.value) for (const k of REGION_LOCKED_KEYS) delete next[k]
  return next
}

function apply(p: Preset) {
  Object.assign(s.value, lookFor(p))
  lastPreset.value = p
}

function onSelect(p: Preset) {
  endHover()
  apply(p)
  if (!props.source) demoRequest.value = 'night'
}

function shuffle() {
  endHover()
  const p = pickOther(allLooks.value, activeLooks.value)
  if (p) onSelect(p)
}

// Hover preview: the stage shows the look after a short pause; the settings are never written.
const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches
let hoverTimer = 0
function endHover() {
  clearTimeout(hoverTimer)
  hoverLook.value = null
}
function startHover(p: Preset) {
  if (!canHover || exportBusy.value) return
  clearTimeout(hoverTimer)
  hoverTimer = window.setTimeout(() => (hoverLook.value = { ...s.value, ...lookFor(p) }), 120)
}
watch(() => props.source, endHover)
onBeforeUnmount(endHover)

// ---------------------------------------------------------------- collapsible groups (all open on load, nothing remembered)
try {
  localStorage.removeItem('ascii-studio:preset-groups-closed') // stale key from older versions
} catch {
  /* storage unavailable */
}
const closed = ref<string[]>([])
const isOpen = (g: string) => !closed.value.includes(g)
function toggleGroup(g: string) {
  closed.value = isOpen(g) ? [...closed.value, g] : closed.value.filter((x) => x !== g)
}

// ---------------------------------------------------------------- keyboard: one tab stop, arrows move between cards
const root = ref<HTMLElement>()
const rover = ref('')
const keys = computed(() => [
  ...favItems.value.map((p) => `fav:${p.id}`),
  ...userItems.value.map((p) => `look:${p.id}`),
  ...byGroup.filter((g) => isOpen(g.group)).flatMap((g) => g.list.map((p) => `look:${p.id}`)),
])
const tabStop = computed(() => (keys.value.includes(rover.value) ? rover.value : keys.value[0]))
const tab = (key: string) => (key === tabStop.value ? 0 : -1)

function onFocusIn(e: FocusEvent) {
  const k = (e.target as HTMLElement).dataset?.key
  if (k) rover.value = k
}

function onKey(e: KeyboardEvent) {
  const t = e.target as HTMLElement
  if (!t.matches?.('[data-card]') || !root.value) return
  const cards = [...root.value.querySelectorAll<HTMLElement>('[data-card]')]
  const i = cards.indexOf(t)
  let next: HTMLElement | undefined
  if (e.key === 'ArrowRight') next = cards[i + 1]
  else if (e.key === 'ArrowLeft') next = cards[i - 1]
  else if (e.key === 'Home') next = cards[0]
  else if (e.key === 'End') next = cards[cards.length - 1]
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const down = e.key === 'ArrowDown'
    const r = t.getBoundingClientRect()
    const rows = cards
      .map((c) => ({ c, r: c.getBoundingClientRect() }))
      .filter((x) => (down ? x.r.top > r.top + 4 : x.r.top < r.top - 4))
      .sort((a, b) => Math.abs(a.r.top - r.top) - Math.abs(b.r.top - r.top) || Math.abs(a.r.left - r.left) - Math.abs(b.r.left - r.left))
    next = rows[0]?.c
  } else return
  e.preventDefault()
  next?.focus()
}

// ------------------------------------------------------------ user presets

type Dialog = { kind: 'save' } | { kind: 'rename'; id: string; label: string }
const dialogOpen = ref(false)

// Mounted (and its chunk fetched) the first time it is opened.
const PresetNameDialog = defineAsyncComponent(() => import('./PresetNameDialog.vue'))
const dialogSeen = ref(false)
watch(dialogOpen, (v) => { if (v) dialogSeen.value = true })
const mode = ref<Dialog>({ kind: 'save' })
const dialogTitle = computed(() => (mode.value.kind === 'save' ? 'Save current look' : 'Rename preset'))
const dialogConfirm = computed(() => (mode.value.kind === 'save' ? 'Save' : 'Rename'))
const dialogInitial = computed(() => (mode.value.kind === 'save' ? user.suggestName() : mode.value.label))

function openDialog(next: Dialog) {
  mode.value = next
  dialogOpen.value = true
}

function openSave() {
  if (user.isFull()) {
    toast.error(`Preset limit reached (${MAX_USER_PRESETS}).`)
    return
  }
  openDialog({ kind: 'save' })
}

function onName(name: string) {
  const d = mode.value
  if (d.kind === 'save') {
    const p = user.add(name, s.value)
    if (p) toast.success(`Saved "${p.label}".`)
  } else {
    const p = user.rename(d.id, name)
    if (p) toast.success(`Renamed to "${p.label}".`)
  }
}

function update(p: Preset) {
  user.update(p.id, s.value)
  toast.success(`Updated "${p.label}".`)
}

function copyUserLink(p: Preset) {
  const u = user.presets.value.find((x) => x.id === p.id)
  if (u) copyLookLink(u.look, `"${u.label}"`)
}

function duplicate(p: Preset) {
  const copy = user.duplicate(p.id)
  if (copy) toast.success(`Created "${copy.label}".`)
  else toast.error(`Preset limit reached (${MAX_USER_PRESETS}).`)
}

function remove(p: Preset) {
  const res = user.remove(p.id)
  if (!res) return
  toast(`Deleted "${p.label}".`, {
    action: { label: 'Undo', altText: `Restore ${p.label}`, onClick: () => user.restore(res.preset, res.index) },
  })
}

const fileInput = ref<HTMLInputElement>()

function exportPresets() {
  downloadBlob(new Blob([user.exportText()], { type: 'application/json' }), 'ascii-studio-presets.json')
  toast.success('Presets exported.')
}

async function onImportFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    if (file.size > 1024 * 1024) throw new PresetFileError('The file is too large to be a preset file.')
    const { added, skipped } = user.importText(await file.text())
    toast.success(added === 1 ? 'Imported 1 preset.' : `Imported ${added} presets.`, skipped ? { description: `${skipped} invalid or surplus skipped.` } : undefined)
  } catch (err) {
    toast.error('Could not import presets.', { description: err instanceof PresetFileError ? err.message : 'The file could not be read.' })
  }
}

</script>

<template>
  <div ref="root" class="grid gap-4" @keydown="onKey" @focusin="onFocusIn">
    <div class="flex items-center gap-1.5">
      <ElfTooltip>
        <ElfTooltipTrigger as-child>
          <span class="flex-1">
            <ElfButton variant="outline" size="sm" class="h-8 w-full max-lg:h-10" :disabled="activeLooks.size > 0" @click="openSave">
              <Plus class="size-3.5" aria-hidden="true" />
              Save current look
            </ElfButton>
          </span>
        </ElfTooltipTrigger>
        <ElfTooltipContent v-if="activeLooks.size > 0">Change the look first</ElfTooltipContent>
      </ElfTooltip>
      <ElfTooltip>
        <ElfTooltipTrigger as-child>
          <ElfButton variant="outline" size="icon" class="size-8 shrink-0 max-lg:size-10" aria-label="Random look" @click="shuffle">
            <Dices class="size-3.5" aria-hidden="true" />
          </ElfButton>
        </ElfTooltipTrigger>
        <ElfTooltipContent>Random look</ElfTooltipContent>
      </ElfTooltip>
      <ElfTooltip>
        <ElfTooltipTrigger as-child>
          <ElfButton variant="outline" size="icon" class="size-8 shrink-0 max-lg:size-10" aria-label="Copy link to current look" @click="copyLookLink(s, 'the current look')">
            <Link class="size-3.5" aria-hidden="true" />
          </ElfButton>
        </ElfTooltipTrigger>
        <ElfTooltipContent>Copy link to current look</ElfTooltipContent>
      </ElfTooltip>
      <ElfTooltip>
        <ElfTooltipTrigger as-child>
          <ElfButton variant="outline" size="icon" class="size-8 shrink-0 max-lg:size-10" :aria-label="compact ? 'Larger cards' : 'Smaller cards'" :aria-pressed="compact" @click="compact = !compact">
            <LayoutGrid v-if="compact" class="size-3.5" aria-hidden="true" />
            <Grid3x3 v-else class="size-3.5" aria-hidden="true" />
          </ElfButton>
        </ElfTooltipTrigger>
        <ElfTooltipContent>{{ compact ? 'Larger cards' : 'Smaller cards' }}</ElfTooltipContent>
      </ElfTooltip>
      <ElfDropdownMenu>
        <ElfTooltip>
          <ElfTooltipTrigger as-child>
            <ElfDropdownMenuTrigger as-child>
              <ElfButton variant="outline" size="icon" class="size-8 shrink-0 max-lg:size-10" aria-label="Preset files">
                <FileJson class="size-3.5" aria-hidden="true" />
              </ElfButton>
            </ElfDropdownMenuTrigger>
          </ElfTooltipTrigger>
          <ElfTooltipContent>Import or export presets</ElfTooltipContent>
        </ElfTooltip>
        <ElfDropdownMenuContent align="end">
          <ElfDropdownMenuItem @select="fileInput?.click()">
            <Upload class="size-4" aria-hidden="true" />
            Import presets
          </ElfDropdownMenuItem>
          <ElfDropdownMenuItem :disabled="!user.presets.value.length" @select="exportPresets">
            <Download class="size-4" aria-hidden="true" />
            Export my presets
          </ElfDropdownMenuItem>
        </ElfDropdownMenuContent>
      </ElfDropdownMenu>
      <input ref="fileInput" type="file" class="hidden" accept="application/json,.json" aria-label="Choose preset file" @change="onImportFile" />
    </div>

    <section v-if="favItems.length" class="grid gap-2" aria-labelledby="presets-favourites">
      <h3 id="presets-favourites" class="text-xs font-medium text-muted-foreground">Favourites</h3>
      <ul class="grid gap-2" :class="gridCls" aria-labelledby="presets-favourites">
        <li v-for="p in favItems" :key="p.id" class="group/c relative">
          <PresetCard :label="p.label" :active="activeLooks.has(p.id)" :card-key="`fav:${p.id}`" :tabindex="tab(`fav:${p.id}`)" @select="onSelect(p)" @pointerenter="startHover(p)" @pointerleave="endHover">
            <canvas v-thumb="p.id" class="block aspect-video w-full rounded-md object-contain" aria-hidden="true" />
          </PresetCard>
          <FavStar :starred="favs.has(p.id)" :tabindex="tab(`fav:${p.id}`)" @toggle="favs.toggle(p.id)" />
        </li>
      </ul>
    </section>

    <section v-if="userItems.length" class="grid gap-2" aria-labelledby="presets-yours">
      <h3 id="presets-yours" class="text-xs font-medium text-muted-foreground">Yours</h3>
      <ul class="grid gap-2" :class="gridCls" aria-labelledby="presets-yours">
        <li v-for="p in userItems" :key="p.id" class="group/c relative">
          <PresetCard :label="p.label" :active="activeLooks.has(p.id)" :card-key="`look:${p.id}`" :tabindex="tab(`look:${p.id}`)" @select="onSelect(p)" @pointerenter="startHover(p)" @pointerleave="endHover">
            <canvas v-thumb="p.id" class="block aspect-video w-full rounded-md object-contain" aria-hidden="true" />
          </PresetCard>
          <FavStar :starred="favs.has(p.id)" :tabindex="tab(`look:${p.id}`)" @toggle="favs.toggle(p.id)" />
<ElfDropdownMenu>
              <ElfTooltip>
                <ElfTooltipTrigger as-child>
                  <ElfDropdownMenuTrigger as-child>
                    <ElfButton variant="secondary" size="icon" class="absolute top-2.5 right-2.5 size-6 max-lg:size-9" :aria-label="`Actions for ${p.label}`">
                      <Ellipsis class="size-3.5" aria-hidden="true" />
                    </ElfButton>
                  </ElfDropdownMenuTrigger>
                </ElfTooltipTrigger>
                <ElfTooltipContent>Preset actions</ElfTooltipContent>
              </ElfTooltip>
              <ElfDropdownMenuContent align="end">
                <ElfDropdownMenuItem @select="openDialog({ kind: 'rename', id: p.id, label: p.label })">
                  <Pencil class="size-4" aria-hidden="true" />
                  Rename
                </ElfDropdownMenuItem>
                <ElfDropdownMenuItem @select="update(p)">
                  <RefreshCw class="size-4" aria-hidden="true" />
                  Update to current look
                </ElfDropdownMenuItem>
                <ElfDropdownMenuItem @select="copyUserLink(p)">
                  <Link class="size-4" aria-hidden="true" />
                  Copy link
                </ElfDropdownMenuItem>
                <ElfDropdownMenuItem @select="duplicate(p)">
                  <Copy class="size-4" aria-hidden="true" />
                  Duplicate
                </ElfDropdownMenuItem>
                <ElfDropdownMenuSeparator />
                <ElfDropdownMenuItem variant="destructive" @select="remove(p)">
                  <Trash2 class="size-4" aria-hidden="true" />
                  Delete
                </ElfDropdownMenuItem>
              </ElfDropdownMenuContent>
            </ElfDropdownMenu>
        </li>
      </ul>
    </section>

    <section v-for="g in byGroup" :key="g.group" class="grid gap-2">
      <h3 class="text-xs font-medium text-muted-foreground">
        <button
          type="button"
          class="flex w-full cursor-pointer items-center gap-1 rounded-md py-0.5 text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          :aria-expanded="isOpen(g.group)"
          :aria-controls="`presets-g-${g.group}`"
          @click="toggleGroup(g.group)"
        >
          <ChevronRight class="size-3.5 shrink-0 transition-transform" :class="isOpen(g.group) ? 'rotate-90' : ''" aria-hidden="true" />
          {{ g.group }}
        </button>
      </h3>
      <ul v-show="isOpen(g.group)" :id="`presets-g-${g.group}`" class="grid gap-2" :class="gridCls">
        <li v-for="p in g.list" :key="p.id" class="group/c relative">
          <PresetCard :label="p.label" :active="activeLooks.has(p.id)" :card-key="`look:${p.id}`" :tabindex="tab(`look:${p.id}`)" @select="onSelect(p)" @pointerenter="startHover(p)" @pointerleave="endHover">
            <canvas v-thumb="p.id" class="block aspect-video w-full rounded-md object-contain" aria-hidden="true" />
          </PresetCard>
          <FavStar :starred="favs.has(p.id)" :tabindex="tab(`look:${p.id}`)" @toggle="favs.toggle(p.id)" />
        </li>
      </ul>
    </section>

    <PresetNameDialog v-if="dialogSeen" v-model:open="dialogOpen" :title="dialogTitle" :confirm="dialogConfirm" :initial="dialogInitial" @submit="onName" />
  </div>
</template>
