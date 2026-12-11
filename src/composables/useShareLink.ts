import { toast } from '@xouyi/elfui'
import { copyText } from '../ascii/export'
import { parseShareHash, shareUrl, shareUrlFor } from '../ascii/shareLink'
import { presetSettings, type Settings } from '../ascii/settings'
import type { PresetLook } from '../ascii/userPresets'
import { MAX_USER_PRESETS } from '../ascii/userPresets'
import { useUserPresets } from './useUserPresets'

let checked = false

export async function copyLookLink(look: PresetLook | Settings, what: string) {
  try {
    const url = 'cols' in look ? shareUrlFor(look) : shareUrl(look)
    await copyText(url)
    toast.success(`Link to ${what} copied.`)
  } catch (e) {
    toast.error('Could not copy the link.', { description: e instanceof Error ? e.message : undefined })
  }
}

/**
 * Applies a look from the URL hash, once per page load. The look goes onto the settings in one
 * assignment (one undo step); the hash is removed so a reload does not apply it again.
 */
export function applyLinkOnLoad(settings: Settings) {
  if (checked) return
  checked = true
  const res = parseShareHash(location.hash)
  if (res.kind === 'none') return
  try {
    history.replaceState(history.state, '', location.pathname + location.search)
  } catch {
    /* ignore */
  }
  if (res.kind === 'invalid') {
    toast.error('Could not open the shared look.', { description: res.reason })
    return
  }
  const next = presetSettings({ id: 'shared', label: 'Shared look', patch: res.look }, settings)
  Object.assign(settings, next)
  const user = useUserPresets()
  toast.success('Shared look applied.', {
    action: {
      label: 'Save as preset',
      altText: 'Save the shared look as a preset',
      onClick: () => {
        if (user.isFull()) {
          toast.error(`Preset limit reached (${MAX_USER_PRESETS}).`)
          return
        }
        const p = user.add('Shared look', next)
        if (p) toast.success(`Saved "${p.label}".`)
      },
    },
  })
}
