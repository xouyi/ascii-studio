// Share a look by link: the look is minified JSON, base64url encoded, in the URL hash. Framework-free.

import { captureLook, sanitizeLook, type PresetLook } from './userPresets'
import type { Settings } from './settings'

const PARAM = 'look'
export const SHARE_VERSION = 1
/** Longest hash (characters, without '#') that is looked at; a look is a few hundred bytes. */
export const MAX_HASH_LENGTH = 6000

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(data: string): string {
  if (!/^[A-Za-z0-9_-]*$/.test(data)) throw new Error('bad characters')
  const b64 = data.replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

export function encodeLook(look: PresetLook): string {
  return `v${SHARE_VERSION}.${toBase64Url(JSON.stringify(look))}`
}

/** The link that opens the app with this look: current origin and path, look in the hash. */
export function shareUrl(look: PresetLook, loc: Pick<Location, 'origin' | 'pathname'> = location): string {
  return `${loc.origin}${loc.pathname}#${PARAM}=${encodeLook(look)}`
}

export const shareUrlFor = (s: Settings) => shareUrl(captureLook(s))

export type ShareParse =
  | { kind: 'none' }
  | { kind: 'look'; look: PresetLook }
  | { kind: 'invalid'; reason: string }

/** Reads a hash ('#look=v1.xxxx'). Anything that is not a share link is `none`; a broken one is `invalid`. */
export function parseShareHash(hash: string): ShareParse {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash
  const prefix = `${PARAM}=`
  if (!raw.startsWith(prefix)) return { kind: 'none' }
  const value = raw.slice(prefix.length)
  if (value.length > MAX_HASH_LENGTH) return { kind: 'invalid', reason: 'The link is too long to be a shared look.' }
  const m = /^v(\d{1,3})\.(.*)$/.exec(value)
  if (!m) return { kind: 'invalid', reason: 'The link is not a shared look.' }
  if (Number(m[1]) > SHARE_VERSION) return { kind: 'invalid', reason: 'The link was made by a newer version of the app.' }
  let data: unknown
  try {
    data = JSON.parse(fromBase64Url(m[2]!))
  } catch {
    return { kind: 'invalid', reason: 'The link is damaged.' }
  }
  const look = sanitizeLook(data)
  return look ? { kind: 'look', look } : { kind: 'invalid', reason: 'The link holds a look this version cannot use.' }
}
