// Anonymous visit statistics: one small request per visit, to the project's own Supabase.
//
// Sent: a random visitor id kept in this browser, the referring site's host name, the page path,
// language, time zone, device class, browser and OS family, and screen size. Not sent: any file,
// picture, setting or project, the full user agent, or anything typed into the app. Nothing is
// sent on localhost, or when the browser asks not to be tracked (Do Not Track / Global Privacy
// Control). The database side is in supabase/ascii_schema.sql.

// The publishable key is meant to live in the browser; what it may do is decided by the database
// (it can only call the visit function). Environment variables override these for other deployments.
const SUPABASE_URL: string = import.meta.env.VITE_SUPABASE_URL || 'https://duzspqefahfepxjttzgw.supabase.co'
const SUPABASE_KEY: string = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_86WV2dIuIauK1r2fS10Axg_dtBLVoQE'

const VISITOR_KEY = 'ascii-studio:visitor'
const SESSION_KEY = 'ascii-studio:visit-sent'
const APP_VERSION = '0.1.0'

function isLocal(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1' || host.endsWith('.localhost') || host.endsWith('.test')
}

function optedOut(): boolean {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string }
  const dnt = nav.doNotTrack ?? nav.msDoNotTrack ?? (window as Window & { doNotTrack?: string }).doNotTrack
  return dnt === '1' || dnt === 'yes' || nav.globalPrivacyControl === true
}

function visitorId(): string | null {
  try {
    const known = localStorage.getItem(VISITOR_KEY)
    if (known && /^[0-9a-f-]{36}$/i.test(known)) return known
    const id = crypto.randomUUID()
    localStorage.setItem(VISITOR_KEY, id)
    return id
  } catch {
    return null // storage or crypto unavailable: do not count this visitor at all
  }
}

/** Browser family only; the version and the rest of the user agent are never sent. */
function browserOf(ua: string): string {
  if (/Edg\//.test(ua)) return 'Edge'
  if (/OPR\/|Opera/.test(ua)) return 'Opera'
  if (/Firefox\/|FxiOS/.test(ua)) return 'Firefox'
  if (/SamsungBrowser/.test(ua)) return 'Samsung Internet'
  if (/Chrome\/|CriOS/.test(ua)) return 'Chrome'
  if (/Safari\//.test(ua)) return 'Safari'
  return 'Other'
}

function osOf(ua: string): string {
  if (/Android/.test(ua)) return 'Android'
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iOS'
  if (/Windows/.test(ua)) return 'Windows'
  if (/Mac OS X|Macintosh/.test(ua)) return 'macOS'
  if (/CrOS/.test(ua)) return 'ChromeOS'
  if (/Linux/.test(ua)) return 'Linux'
  return 'Other'
}

function deviceOf(ua: string): string {
  if (/iPad|Tablet/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) || (/Android/.test(ua) && !/Mobile/.test(ua))) return 'tablet'
  if (/Mobi|iPhone|iPod|Android/.test(ua)) return 'mobile'
  return 'desktop'
}

/** Host name of the page that linked here, without path or query; null for direct visits and own pages. */
function referrerHost(): string | null {
  try {
    if (!document.referrer) return null
    const host = new URL(document.referrer).hostname
    return host && host !== location.hostname ? host : null
  } catch {
    return null
  }
}

/** Records this visit, at most once per tab session. Never throws and never blocks anything. */
export function trackVisit(): void {
  try {
    if (!SUPABASE_URL || !SUPABASE_KEY) return
    if (isLocal(location.hostname) || optedOut()) return
    if (sessionStorage.getItem(SESSION_KEY)) return
    const id = visitorId()
    if (!id) return
    sessionStorage.setItem(SESSION_KEY, '1')

    const ua = navigator.userAgent
    let timezone: string | null = null
    try {
      timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || null
    } catch {
      timezone = null
    }
    const body = {
      p_visitor: id,
      p_referrer: referrerHost(),
      p_path: location.pathname,
      p_language: navigator.language || null,
      p_timezone: timezone,
      p_device: deviceOf(ua),
      p_browser: browserOf(ua),
      p_os: osOf(ua),
      p_screen_w: Math.round(window.screen?.width ?? 0) || null,
      p_screen_h: Math.round(window.screen?.height ?? 0) || null,
      p_app_version: APP_VERSION,
    }
    void fetch(`${SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/rpc/ascii_track_visit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
      body: JSON.stringify(body),
      keepalive: true,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    }).catch(() => {
      /* statistics are best effort */
    })
  } catch {
    /* statistics are best effort */
  }
}
