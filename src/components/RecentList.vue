<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import {
  ElfAlertDialog, ElfAlertDialogAction, ElfAlertDialogCancel, ElfAlertDialogContent, ElfAlertDialogDescription, ElfAlertDialogFooter,
  ElfAlertDialogHeader, ElfAlertDialogTitle, ElfButton, ElfInput, ElfTooltip, ElfTooltipContent, ElfTooltipTrigger, toast,
} from '@xouyi/elfui'
import { Download, FolderInput, Pencil, Search, Trash2, X } from '@lucide/vue'
import { MAX_TITLE, projectTitle, type Project } from '../ascii/projects'
import { downloadBlob } from '../ascii/export'
import { currentProjectId, importProject, projects, projectToFile, removeProject, renameSaved } from '../composables/useProjects'

const emit = defineEmits<{ open: [project: Project] }>()

// Thumbnails are blobs; each gets one object URL that lives as long as that blob is shown.
type Thumb = { at: number; url: string }
const urls = shallowRef(new Map<string, Thumb>())
watch(
  projects,
  (list) => {
    const next = new Map<string, Thumb>()
    for (const p of list) {
      if (!p.thumb) continue
      const had = urls.value.get(p.id)
      next.set(p.id, had && had.at === p.updatedAt ? had : { at: p.updatedAt, url: URL.createObjectURL(p.thumb) })
    }
    for (const [id, old] of urls.value) if (next.get(id) !== old) URL.revokeObjectURL(old.url)
    urls.value = next
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  for (const u of urls.value.values()) URL.revokeObjectURL(u.url)
})

const KIND = { image: 'Image', gif: 'GIF', video: 'Video' } as const
const dateFormat = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// The list is already newest first; filtering only reads the in-memory list.
const query = ref('')
const shown = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return projects.value
  return projects.value.filter((p) => p.title.toLowerCase().includes(q) || p.name.toLowerCase().includes(q))
})

// Inline rename.
const editingId = ref<string | null>(null)
const draft = ref('')
let finishing = false
async function startRename(p: Project) {
  editingId.value = p.id
  draft.value = projectTitle(p)
  finishing = false
  await nextTick()
  const input = document.querySelector<HTMLInputElement>('[data-rename-input]')
  input?.focus()
  input?.select()
}
async function finishRename(p: Project, save: boolean) {
  if (finishing) return
  finishing = true
  editingId.value = null
  const next = draft.value.trim().slice(0, MAX_TITLE)
  // A name equal to the file name is the same as no name.
  const title = next === p.name ? '' : next
  if (!save || title === p.title) return
  try {
    await renameSaved(p.id, title)
  } catch {
    toast.error('Could not rename the project.')
  }
}

async function saveFile(p: Project) {
  try {
    downloadBlob(await projectToFile(p.id), `${projectTitle(p).replace(/[\\/:*?"<>|]+/g, '_')}.asciiproj`)
  } catch (e) {
    toast.error('Could not save the project.', { description: e instanceof Error ? e.message : undefined })
  }
}

const importInput = ref<HTMLInputElement | null>(null)
async function onImport(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    await importProject(file)
    toast.success('Project imported.')
  } catch (err) {
    toast.error('Could not import the project.', { description: err instanceof Error ? err.message : undefined })
  }
}

const doomed = ref<Project | null>(null)
const confirmOpen = ref(false)
function askRemove(p: Project) {
  doomed.value = p
  confirmOpen.value = true
}
async function remove() {
  const p = doomed.value
  if (!p) return
  try {
    await removeProject(p.id)
    toast.success(`Removed "${projectTitle(p)}".`)
  } catch {
    toast.error('Could not remove the project.')
  }
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-2">
    <div class="flex items-center gap-1">
    <div class="relative min-w-0 flex-1">
      <Search class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <ElfInput v-model="query" type="search" size="sm" placeholder="Search" aria-label="Search projects" class="px-8 [&::-webkit-search-cancel-button]:hidden" @keydown.esc.stop="query = ''" />
      <ElfButton v-if="query" variant="ghost" size="icon" class="absolute top-1/2 right-0.5 size-7 -translate-y-1/2 max-lg:size-9" aria-label="Clear search" @click="query = ''">
        <X class="size-3.5" aria-hidden="true" />
      </ElfButton>
    </div>
    <ElfTooltip>
      <ElfTooltipTrigger as-child>
        <ElfButton variant="ghost" size="icon" class="size-8 shrink-0 max-lg:size-10" aria-label="Import project" @click="importInput?.click()">
          <FolderInput class="size-4" aria-hidden="true" />
        </ElfButton>
      </ElfTooltipTrigger>
      <ElfTooltipContent>Import project</ElfTooltipContent>
    </ElfTooltip>
    <input ref="importInput" type="file" accept=".asciiproj,.zip" class="hidden" @change="onImport" />
    </div>

    <ul v-if="shown.length" class="-mx-1.5 grid min-h-0 flex-1 content-start gap-0.5 overflow-y-auto px-1.5 pb-1" aria-label="Recent projects">
      <li v-for="p in shown" :key="p.id" class="group relative">
        <div v-if="editingId === p.id" class="grid rounded-lg bg-accent p-1.5">
          <ElfInput
            v-model="draft"
            data-rename-input
            size="sm"
            :maxlength="MAX_TITLE"
            aria-label="Project name"
            :placeholder="p.name"
            @keydown.enter.prevent="draft = ($event.target as HTMLInputElement).value; finishRename(p, true)"
            @keydown.esc.prevent.stop="finishRename(p, false)"
            @blur="finishRename(p, true)"
          />
        </div>
        <template v-else>
          <button
            type="button"
            class="grid w-full max-lg:min-h-12 cursor-pointer grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-2.5 rounded-lg p-1.5 pr-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            :class="p.id === currentProjectId ? 'bg-accent' : ''"
            :aria-current="p.id === currentProjectId ? 'true' : undefined"
            @click="emit('open', p)"
          >
            <img v-if="urls.get(p.id)" :src="urls.get(p.id)!.url" alt="" class="block h-10 w-full rounded-md bg-background object-cover" />
            <span v-else class="block h-10 w-full rounded-md bg-muted" />
            <span class="grid min-w-0">
              <span class="truncate text-sm leading-5 font-medium">{{ projectTitle(p) }}</span>
              <span class="truncate text-xs leading-4 text-muted-foreground">{{ KIND[p.kind] }}, {{ dateFormat.format(p.updatedAt) }}</span>
            </span>
          </button>
          <div
            class="absolute top-1/2 right-1.5 flex -translate-y-1/2 gap-0.5 rounded-md bg-accent opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100 [@media(hover:none)]:opacity-100"
          >
            <ElfTooltip>
              <ElfTooltipTrigger as-child>
                <ElfButton variant="ghost" size="icon" class="size-6 max-lg:size-9" :aria-label="`Rename ${projectTitle(p)}`" @click="startRename(p)">
                  <Pencil class="size-3" aria-hidden="true" />
                </ElfButton>
              </ElfTooltipTrigger>
              <ElfTooltipContent>Rename</ElfTooltipContent>
            </ElfTooltip>
            <ElfTooltip>
              <ElfTooltipTrigger as-child>
                <ElfButton variant="ghost" size="icon" class="size-6 max-lg:size-9" :aria-label="`Save ${projectTitle(p)} as file`" @click="saveFile(p)">
                  <Download class="size-3" aria-hidden="true" />
                </ElfButton>
              </ElfTooltipTrigger>
              <ElfTooltipContent>Save as file</ElfTooltipContent>
            </ElfTooltip>
            <ElfTooltip>
              <ElfTooltipTrigger as-child>
                <ElfButton variant="ghost" size="icon" class="size-6 max-lg:size-9" :aria-label="`Remove ${projectTitle(p)}`" @click="askRemove(p)">
                  <Trash2 class="size-3" aria-hidden="true" />
                </ElfButton>
              </ElfTooltipTrigger>
              <ElfTooltipContent>Remove</ElfTooltipContent>
            </ElfTooltip>
          </div>
        </template>
      </li>
    </ul>
    <div v-else class="grid justify-items-start gap-2 px-1 py-2 text-sm text-muted-foreground" role="status">
      <span>No projects match "{{ query.trim() }}".</span>
      <ElfButton variant="outline" size="sm" @click="query = ''">Clear search</ElfButton>
    </div>
  </div>

  <ElfAlertDialog v-model:open="confirmOpen">
    <ElfAlertDialogContent class="grid-cols-[minmax(0,1fr)] overflow-x-hidden">
      <ElfAlertDialogHeader>
        <ElfAlertDialogTitle>Remove this project?</ElfAlertDialogTitle>
        <ElfAlertDialogDescription class="min-w-0 [overflow-wrap:anywhere]">"<span class="inline-block max-w-full truncate align-bottom" :title="doomed ? projectTitle(doomed) : undefined">{{ doomed ? projectTitle(doomed) : '' }}</span>" and its saved settings are deleted from this browser. Files you exported are not affected.</ElfAlertDialogDescription>
      </ElfAlertDialogHeader>
      <ElfAlertDialogFooter>
        <ElfAlertDialogCancel>Cancel</ElfAlertDialogCancel>
        <ElfAlertDialogAction variant="destructive" @click="remove">Remove</ElfAlertDialogAction>
      </ElfAlertDialogFooter>
    </ElfAlertDialogContent>
  </ElfAlertDialog>
</template>
