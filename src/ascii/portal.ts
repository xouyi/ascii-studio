// Portal maths: the window between two hands. Pure functions, no DOM. Points are normalized (0..1)
// picture coordinates; a hand is the 21 landmarks of the hand tracker.

export interface Pt {
  x: number
  y: number
}
export type Hand = Pt[]
/** Top left, top right, bottom right, bottom left (as the hands appear on screen). */
export type Quad = [Pt, Pt, Pt, Pt]

const THUMB_TIP = 4
const INDEX_TIP = 8

/** Seconds a lost hand is waited for before the window fades closed. */
export const HOLD = 0.3
const CORNER_TAU = 0.05
const OPEN_TAU = 0.12

const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const pinch = (h: Hand) => mid(h[THUMB_TIP]!, h[INDEX_TIP]!)

/**
 * The window's corners. Two hands: the index fingertip and thumb tip of each. One hand (the other holds the phone): a square
 * standing on its corner between that hand's thumb tip and index fingertip. `aspect` is the picture's width / height, so the
 * square is square on screen. Null without hands.
 */
export function portalQuad(hands: Hand[], aspect = 1): Quad | null {
  if (hands.length === 0) return null
  if (hands.length === 1) {
    const a = hands[0]![THUMB_TIP]!
    const b = hands[0]![INDEX_TIP]!
    const c = mid(a, b)
    const dx = ((b.x - a.x) * aspect) / 2
    const dy = (b.y - a.y) / 2
    return [{ x: a.x, y: a.y }, { x: c.x - dy / aspect, y: c.y + dx }, { x: b.x, y: b.y }, { x: c.x + dy / aspect, y: c.y - dx }]
  }
  const [a, b] = [hands[0]!, hands[1]!].sort((p, q) => pinch(p).x - pinch(q).x)
  const [lt, lb] = [a!.at(INDEX_TIP)!, a!.at(THUMB_TIP)!].sort((p, q) => p.y - q.y)
  const [rt, rb] = [b!.at(INDEX_TIP)!, b!.at(THUMB_TIP)!].sort((p, q) => p.y - q.y)
  return [lt!, rt!, rb!, lb!].map((p) => ({ x: p.x, y: p.y })) as Quad
}

/** One step of an exponential filter; steps of any size reach the same value over the same time. */
export function smooth(prev: number, target: number, dt: number, tau: number): number {
  return target + (prev - target) * Math.exp(-dt / tau)
}

export interface PortalState {
  /** Smoothed corners, kept while the hands are briefly lost. */
  corners: Quad | null
  /** 0 closed .. 1 fully open. */
  open: number
  /** Seconds since a hand was last seen. */
  lost: number
  /** Hands seen last time: going from one hand to two (or back) jumps to the new shape instead of morphing. */
  count: number
}

export function createPortal(): PortalState {
  return { corners: null, open: 0, lost: 0, count: 0 }
}

/**
 * Advances the state by `dt` seconds with what the tracker saw (`[]` for no hands) and returns the window to draw, or null when
 * closed. The window is simply where the fingertips are: it is there as soon as a hand is seen, and its size is the distance
 * between the fingers (hands held together cannot be told apart by the tracker, so nothing depends on seeing that).
 */
export function stepPortal(s: PortalState, hands: Hand[], dt: number, aspect = 1): Quad | null {
  const q = portalQuad(hands, aspect)
  if (q) {
    const same = s.corners && s.count === Math.min(hands.length, 2)
    s.corners = same ? (s.corners!.map((p, i) => ({ x: smooth(p.x, q[i]!.x, dt, CORNER_TAU), y: smooth(p.y, q[i]!.y, dt, CORNER_TAU) })) as Quad) : q
    s.count = Math.min(hands.length, 2)
    s.lost = 0
  } else s.lost += dt
  const want = s.corners && s.lost <= HOLD ? 1 : 0
  s.open = smooth(s.open, want, dt, OPEN_TAU)
  if (!want && s.open < 0.01) {
    s.open = 0
    s.corners = null
  }
  const c = s.corners
  if (!c || s.open === 0) return null
  const cx = (c[0].x + c[1].x + c[2].x + c[3].x) / 4
  const cy = (c[0].y + c[1].y + c[2].y + c[3].y) / 4
  return c.map((p) => ({ x: cx + (p.x - cx) * s.open, y: cy + (p.y - cy) * s.open })) as Quad
}
