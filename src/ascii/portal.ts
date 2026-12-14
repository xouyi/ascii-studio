// Portal maths: the window between two hands. Pure functions, no DOM. Points are normalized (0..1)
// picture coordinates; a hand is the 21 landmarks of the hand tracker.

export interface Pt {
  x: number
  y: number
}
export type Hand = Pt[]
/** Top left, top right, bottom right, bottom left (as the hands appear on screen). */
export type Quad = [Pt, Pt, Pt, Pt]

/** Seconds a lost hand is waited for before it is given up (and, with no hand left, the window fades closed). */
export const HOLD = 0.3
const OPEN_TAU = 0.12
/** Seconds the window takes to change shape when a hand joins or leaves. */
const MORPH = 0.2
/** Hands smaller than this (wrist to middle knuckle, share of the picture) are false finds: a face or a lamp. */
const MIN_HAND = 0.03
// One Euro filter (Casiez et al.): slow fingers are smoothed hard so the window does not tremble, fast ones barely so it does not lag.
const MIN_CUTOFF = 1.5
const BETA = 8
const D_CUTOFF = 1

const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const pinch = (h: Hand) => mid(h[4]!, h[8]!)
const lerp = (a: Pt, b: Pt, k: number): Pt => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k })

/** One step of an exponential filter; steps of any size reach the same value over the same time. */
export function smooth(prev: number, target: number, dt: number, tau: number): number {
  return target + (prev - target) * Math.exp(-dt / tau)
}

interface Euro {
  v: number
  d: number
}
const alpha = (dt: number, cutoff: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt))
/** One Euro step: `f` is the filter's state (null at first), `v` the new reading. */
export function euro(f: Euro | null, v: number, dt: number): Euro {
  if (!f || !(dt > 0)) return { v, d: 0 }
  const d = f.d + ((v - f.v) / dt - f.d) * alpha(dt, D_CUTOFF)
  return { v: f.v + (v - f.v) * alpha(dt, MIN_CUTOFF + BETA * Math.abs(d)), d }
}

/** The four points in order around their centre, starting top left, so the outline never crosses itself however the hands turn. */
export function around(pts: Pt[], aspect = 1): Quad {
  const c = { x: (pts[0]!.x + pts[1]!.x + pts[2]!.x + pts[3]!.x) / 4, y: (pts[0]!.y + pts[1]!.y + pts[2]!.y + pts[3]!.y) / 4 }
  const o = [...pts].sort((p, q) => Math.atan2(p.y - c.y, (p.x - c.x) * aspect) - Math.atan2(q.y - c.y, (q.x - c.x) * aspect))
  const first = o.reduce((best, p, i) => (p.x + p.y < o[best]!.x + o[best]!.y ? i : best), 0)
  return [0, 1, 2, 3].map((i) => o[(first + i) % 4]!) as Quad
}

/**
 * The window's corners. Two hands: the index fingertip and thumb tip of each. One hand (the other holds the phone): a square
 * standing on its corner between that hand's thumb tip and index fingertip. `aspect` is the picture's width / height, so the
 * square is square on screen. Null without hands.
 */
export function portalQuad(hands: Hand[], aspect = 1): Quad | null {
  if (hands.length === 0) return null
  if (hands.length === 1) {
    const a = hands[0]![4]!
    const b = hands[0]![8]!
    const c = mid(a, b)
    const dx = ((b.x - a.x) * aspect) / 2
    const dy = (b.y - a.y) / 2
    return [{ x: a.x, y: a.y }, { x: c.x - dy / aspect, y: c.y + dx }, { x: b.x, y: b.y }, { x: c.x + dy / aspect, y: c.y - dx }]
  }
  return around([hands[0]![4]!, hands[0]![8]!, hands[1]![4]!, hands[1]![8]!].map((p) => ({ x: p.x, y: p.y })), aspect)
}

/** One tracked hand: its filtered thumb tip and index fingertip, and how long ago it was last seen. */
interface Slot {
  f: [Euro, Euro, Euro, Euro]
  lost: number
}
const tipsOf = (s: Slot): [Pt, Pt] => [{ x: s.f[0].v, y: s.f[1].v }, { x: s.f[2].v, y: s.f[3].v }]

export interface PortalState {
  /** Up to two hands, kept while briefly lost. A hand keeps its slot, so the two never swap corners. */
  slots: (Slot | null)[]
  /** 0 closed .. 1 fully open. */
  open: number
  /** The window as last drawn at full size, and how far (0..1) a change of shape has come. */
  shown: Quad | null
  from: Quad | null
  morph: number
  count: number
  /** The filtered fingertips of the hands in use, for the on-screen dots. */
  tips: Pt[]
}

export function createPortal(): PortalState {
  return { slots: [null, null], open: 0, shown: null, from: null, morph: 1, count: 0, tips: [] }
}

/**
 * Advances the state by `dt` seconds with what the tracker saw (`[]` for no hands) and returns the window to draw, or null when
 * closed. The window is simply where the fingertips are: it is there as soon as a hand is seen, and its size is the distance
 * between the fingers (hands held together cannot be told apart by the tracker, so nothing depends on seeing that).
 */
export function stepPortal(s: PortalState, hands: Hand[], dt: number, aspect = 1): Quad | null {
  const real = hands.filter((h) => Math.hypot(h[0]!.x - h[9]!.x, h[0]!.y - h[9]!.y) >= MIN_HAND).slice(0, 2)
  // Which slot each seen hand belongs to: the nearer one, so a hand that drops out for a moment comes back as itself.
  const where = (h: Hand, i: number) => {
    const d = (k: number) => (s.slots[k] ? Math.hypot(pinch(h).x - mid(...tipsOf(s.slots[k]!)).x, pinch(h).y - mid(...tipsOf(s.slots[k]!)).y) : Infinity)
    return d(i) <= d(1 - i) ? i : 1 - i
  }
  let pairs: [Hand, number][] = []
  if (real.length === 2) {
    const a = where(real[0]!, 0)
    pairs = [[real[0]!, a], [real[1]!, 1 - a]]
  } else if (real.length === 1) pairs = [[real[0]!, s.slots[0] || !s.slots[1] ? where(real[0]!, 0) : 1]]
  const seen = new Set(pairs.map((p) => p[1]))
  for (const [h, k] of pairs) {
    const old = s.slots[k]?.f
    const v = [h[4]!.x, h[4]!.y, h[8]!.x, h[8]!.y]
    s.slots[k] = { f: v.map((x, i) => euro(old?.[i] ?? null, x, dt)) as Slot['f'], lost: 0 }
  }
  for (const k of [0, 1]) {
    const slot = s.slots[k]
    if (!slot || seen.has(k)) continue
    slot.lost += dt
    if (slot.lost > HOLD) s.slots[k] = null
  }
  const live = s.slots.filter((x): x is Slot => !!x)
  s.tips = live.flatMap(tipsOf)
  const target = live.length === 2 ? around(s.tips, aspect) : live.length === 1 ? portalQuad([handOf(live[0]!)], aspect) : null
  if (target) {
    // A hand joining or leaving changes the shape: glide there instead of jumping.
    if (s.shown && s.count !== live.length) {
      s.from = s.shown
      s.morph = 0
    }
    s.count = live.length
    s.morph = Math.min(1, s.morph + dt / MORPH)
    const k = s.morph * s.morph * (3 - 2 * s.morph)
    s.shown = s.from && s.morph < 1 ? (target.map((p, i) => lerp(s.from![i]!, p, k)) as Quad) : target
  }
  s.open = smooth(s.open, target ? 1 : 0, dt, OPEN_TAU)
  if (!target && s.open < 0.01) {
    s.open = 0
    s.shown = null
    s.from = null
    s.count = 0
  }
  const c = s.shown
  if (!c || s.open === 0) return null
  const m = { x: (c[0].x + c[1].x + c[2].x + c[3].x) / 4, y: (c[0].y + c[1].y + c[2].y + c[3].y) / 4 }
  return c.map((p) => lerp(m, p, s.open)) as Quad
}

/** A slot as a hand the quad maths can read (only the two fingertips matter). */
function handOf(slot: Slot): Hand {
  const [thumb, index] = tipsOf(slot)
  const h: Hand = []
  h[4] = thumb
  h[8] = index
  return h
}
