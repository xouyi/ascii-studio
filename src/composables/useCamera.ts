import { ref } from 'vue'
import { toast } from '@xouyi/elfui'
import { createCameraSource } from '../ascii/camera'
import type { FrameSource } from '../ascii/source'

// Starting the camera, shared by the empty screen and the header, with the same error messages.

export const cameraSupported = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
export const cameraStarting = ref(false)

/** Starts the camera. Resolves null (after showing why) when it could not be started or is already starting. */
export async function startCamera(): Promise<FrameSource | null> {
  if (cameraStarting.value) return null
  cameraStarting.value = true
  try {
    return await createCameraSource()
  } catch (e) {
    const name = (e as { name?: string })?.name
    if (name === 'SecurityError' || !window.isSecureContext) {
      toast.error('The camera needs a secure (HTTPS) page.')
    } else if (name === 'NotAllowedError') {
      toast.error('Camera access was blocked.', { description: 'Allow the camera for this site in the browser settings and try again.' })
    } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      toast.error('No camera was found.')
    } else if (name === 'NotReadableError') {
      toast.error('The camera is busy.', { description: 'Another app may be using it.' })
    } else {
      toast.error('The camera could not be started.')
    }
    return null
  } finally {
    cameraStarting.value = false
  }
}
