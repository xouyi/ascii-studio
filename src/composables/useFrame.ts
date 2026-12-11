import { computed, ref } from 'vue'
import { defaultEdit, type CropSpec } from '../ascii/edit'
import { presetOf, type SizePreset } from '../ascii/frames'

// The open project's crop, as the Export tab and the header menu need it. App.vue owns `edit`: it mirrors the crop here
// whenever the picture is rebuilt, and registers `frameHandlers.set` to apply a choice through the same path as the Crop tool.

export const frameCrop = ref<CropSpec>(defaultEdit().crop)
/** The size preset the crop stands for, or null (Original, Free): exports then use the cell grid's own size. */
export const activePreset = computed<SizePreset | null>(() => presetOf(frameCrop.value.ratio))

/** 'original', 'free' or a size preset id. */
export type FrameChoice = string
export const frameHandlers: { set?: (choice: FrameChoice) => void } = {}

/** Crops the open project to this size (keeping the crop's centre), to a free rectangle, or back to the original. */
export function chooseFrame(choice: FrameChoice) {
  frameHandlers.set?.(choice)
}
