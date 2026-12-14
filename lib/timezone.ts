import { db } from "@/lib/db"

export const SETTING_KEY = "display_time_zone"

// Neutral default — admins can set their region via System Settings → General.
// The DISPLAY_TIME_ZONE env var acts as a first-boot override if set.
const FALLBACK_TZ = "UTC"

// Kept on globalThis: Next.js bundles each route separately, so a module-level
// variable would give every route its own copy, and invalidateTimezoneCache() in
// the settings route would clear only that route's. The TTL bounds staleness when
// several app processes run, since invalidation only reaches the current one.
const CACHE_TTL_MS = 60_000
const store = globalThis as unknown as { __vhDisplayTimeZone?: { value: string; at: number } }

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: tz })
    return true
  } catch {
    return false
  }
}

// Server-only. Lookup order: in-memory cache → DB → env → fallback.
export async function getDisplayTimeZone(): Promise<string> {
  const hit = store.__vhDisplayTimeZone
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value

  const row = await db.setting.findUnique({ where: { key: SETTING_KEY } })
  const envTz = process.env.DISPLAY_TIME_ZONE
  const value =
    row?.value && isValidTimeZone(row.value) ? row.value
    : envTz && isValidTimeZone(envTz) ? envTz
    : FALLBACK_TZ
  store.__vhDisplayTimeZone = { value, at: Date.now() }
  return value
}

export function invalidateTimezoneCache(): void {
  delete store.__vhDisplayTimeZone
}

const DEFAULT_DATE_TIME_OPTS: Intl.DateTimeFormatOptions = {
  month: "long",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
}

export function formatDateInTz(
  date: string | Date,
  tz: string,
  opts?: Intl.DateTimeFormatOptions,
): string {
  const d = typeof date === "string" ? new Date(date) : date
  return d.toLocaleString("en-US", { ...DEFAULT_DATE_TIME_OPTS, ...opts, timeZone: tz })
}

// Returns a YYYY-MM-DD string in the given timezone (suitable for filenames/slugs).
export function formatDateSlugInTz(date: string | Date, tz: string): string {
  const d = typeof date === "string" ? new Date(date) : date
  // en-CA locale formats dates as YYYY-MM-DD natively.
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: tz,
  }).formatToParts(d)
  const p: Record<string, string> = {}
  for (const { type, value } of parts) p[type] = value
  return `${p.year}-${p.month}-${p.day}`
}

export function formatDateOnlyInTz(date: string | Date, tz: string): string {
  const d = typeof date === "string" ? new Date(date) : date
  return d.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: tz,
  })
}

export const COMMON_TIMEZONES: string[] = [
  "UTC",
  // United States
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "America/Anchorage",
  "Pacific/Honolulu",
  // Canada
  "America/St_Johns",
  "America/Halifax",
  "America/Toronto",
  "America/Winnipeg",
  "America/Edmonton",
  "America/Vancouver",
  // Europe
  "Europe/London",
  "Europe/Dublin",
  "Europe/Lisbon",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Madrid",
  "Europe/Rome",
  "Europe/Amsterdam",
  "Europe/Stockholm",
  "Europe/Helsinki",
  "Europe/Athens",
  "Europe/Moscow",
  // Middle East / Africa
  "Asia/Dubai",
  "Africa/Johannesburg",
  // Asia / Pacific
  "Asia/Kolkata",
  "Asia/Bangkok",
  "Asia/Singapore",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Australia/Perth",
  "Australia/Adelaide",
  "Australia/Sydney",
  "Pacific/Auckland",
]
