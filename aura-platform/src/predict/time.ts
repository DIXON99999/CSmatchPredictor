// All displayed times are Melbourne time (AEST/AEDT, DST-aware), regardless of
// the viewer's own timezone.
export const TZ = 'Australia/Melbourne'

/** Calendar day in Melbourne as YYYY-MM-DD — for "today"/"tomorrow" checks. */
const dayKey = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ })

/** "AEDT" / "AEST" for the given moment. */
export function tzAbbr(d: Date): string {
  return new Intl.DateTimeFormat('en-AU', { timeZone: TZ, timeZoneName: 'short' })
    .formatToParts(d).find((p) => p.type === 'timeZoneName')?.value || 'AET'
}

/** "7:30 pm" (Melbourne, no zone) */
export const clockTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-AU', { timeZone: TZ, hour: 'numeric', minute: '2-digit' })

/** "7:30 pm AEDT" */
export function clock(iso: string): string {
  return `${clockTime(iso)} ${tzAbbr(new Date(iso))}`
}

/** Whole Melbourne calendar days from today to `iso`: 0 = today, 3 = in three
 *  days, -5 = five days ago (calendar days, not 24h blocks). */
export function daysFromToday(iso: string, now: Date = new Date()): number {
  return Math.round((Date.parse(dayKey(new Date(iso))) - Date.parse(dayKey(now))) / 86_400_000)
}

/** "Today" / "Tomorrow" / "Yesterday" / "In 3 days" / "5 days ago" /
 *  "In 2 weeks" / "3 months ago" — so past vs future is obvious at a glance. */
export function relativeDay(iso: string, now: Date = new Date()): string {
  const n = daysFromToday(iso, now)
  if (n === 0) return 'Today'
  if (n === 1) return 'Tomorrow'
  if (n === -1) return 'Yesterday'
  const a = Math.abs(n)
  const amount = a < 14 ? `${a} days` : a < 60 ? `${Math.round(a / 7)} weeks` : `${Math.round(a / 30)} months`
  return n > 0 ? `In ${amount}` : `${amount} ago`
}

/** "Tue 24 Nov" (Melbourne date) */
export const weekdayDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-AU', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' })

/** List / calendar day heading: "Today · Fri 21 Nov", "5 days ago · Sun 16 Nov". */
export const dayHeading = (iso: string, now: Date = new Date()) => `${relativeDay(iso, now)} · ${weekdayDate(iso)}`

/** Compact card label: "In 3 days · 7:30 pm AEDT" */
export const dayAndClock = (iso: string) => `${relativeDay(iso)} · ${clock(iso)}`

/** Roomier label: "In 3 days · Tue 24 Nov · 7:30 pm AEDT" */
export const dayDateClock = (iso: string) => `${relativeDay(iso)} · ${weekdayDate(iso)} · ${clock(iso)}`

/** Tooltip for compact labels: "Tue 24 Nov 2026, 7:30 pm AEDT" */
export const fullDate = (iso: string) =>
  `${new Date(iso).toLocaleDateString('en-AU', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}, ${clock(iso)}`

/** "24 Nov" */
export const shortDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-AU', { timeZone: TZ, day: 'numeric', month: 'short' }) : 'TBA'

/** Melbourne day key, for grouping lists by day. */
export const melbourneDay = (iso: string | null) => (iso ? dayKey(new Date(iso)) : 'unknown')

/** Time left until `iso`, e.g. "7d 18h", "5h 12m", "12:34" (final hour);
 *  null once it has started. Used only by the featured match countdown. */
export function timeUntil(iso: string, now = Date.now()): string | null {
  const ms = Date.parse(iso) - now
  if (ms <= 0) return null
  const s = Math.floor(ms / 1000)
  const d = Math.floor(s / 86_400), h = Math.floor((s % 86_400) / 3600), m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}:${String(s % 60).padStart(2, '0')}`
}
