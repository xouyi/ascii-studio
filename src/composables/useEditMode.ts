import { ref } from 'vue'

/**
 * Which editor is open. 'image': one still picture (or a set of them), no timeline, sound or video export.
 * 'video': clips, sound, camera, screen and a still turned into a video. Set by the app shell on every open;
 * it never changes by itself (the user turns a picture into a video with "Make a video").
 */
export type EditMode = 'image' | 'video'
export const editMode = ref<EditMode>('image')

/** The pictures of an image set (several stills opened in Image mode): one is shown, all export with the same look. Empty = a single picture. */
export const imageSet = ref<File[]>([])
