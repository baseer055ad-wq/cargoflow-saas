/**
 * Shared date utilities for timezone-aware date-only operations.
 * All date comparisons use calendar dates (YYYY-MM-DD) in a specific timezone,
 * not UTC midnight, to avoid timezone boundary issues.
 */

export const VALID_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const PAKISTAN_TIMEZONE = "Asia/Karachi";
export const WORKSPACE_TIMEZONE_MAX_LENGTH = 64;

// Fallback maps MUST mirror Migration 0010's payment_workspace_today_0010():
// workspace timezone > profile country > invoice currency > UTC.
const CURRENCY_TIMEZONE_MAP: Record<string, string> = {
  PKR: "Asia/Karachi",
  AED: "Asia/Dubai",
  SAR: "Asia/Riyadh",
  GBP: "Europe/London",
  USD: "America/New_York",
  EUR: "Europe/Paris",
};

const COUNTRY_TIMEZONE_MAP: Record<string, string> = {
  PK: "Asia/Karachi",
  AE: "Asia/Dubai",
  SA: "Asia/Riyadh",
  GB: "Europe/London",
  UK: "Europe/London",
  US: "America/New_York",
};

/**
 * Returns true only for a workspace timezone accepted by the Migration 0010
 * CHECK helper: exact 1..64 characters, no surrounding whitespace, no
 * posix/right prefix, and a real IANA timezone name.
 */
export function isValidTimeZone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== "string") return false;
  if (timeZone.length === 0 || timeZone !== timeZone.trim()) return false;
  if (Array.from(timeZone).length > WORKSPACE_TIMEZONE_MAX_LENGTH) return false;
  if (timeZone.startsWith("posix/") || timeZone.startsWith("right/")) return false;
  // PostgreSQL pg_timezone_names entries are canonical/case-sensitive names.
  if (!/^[A-Z]/.test(timeZone)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the workspace calendar timezone using the same priority as the
 * database helper:
 *   1. Explicit business workspace timezone (business_settings.timezone)
 *   2. Profile country code fallback
 *   3. Invoice/default currency fallback
 *   4. UTC
 *
 * This ensures e.g. a Pakistani workspace using a USD invoice keeps its own
 * local calendar date when its workspace timezone is set to Asia/Karachi.
 */
export function resolveWorkspaceTimeZone(opts: {
  businessTimeZone?: string | null;
  currency?: string | null;
  userCountryCode?: string | null;
}): string {
  const explicit = opts.businessTimeZone;
  if (explicit && isValidTimeZone(explicit)) return explicit;

  const country = (opts.userCountryCode || "").trim().toUpperCase();
  if (country && COUNTRY_TIMEZONE_MAP[country]) return COUNTRY_TIMEZONE_MAP[country];

  const currency = (opts.currency || "").trim().toUpperCase();
  if (currency && CURRENCY_TIMEZONE_MAP[currency]) return CURRENCY_TIMEZONE_MAP[currency];

  return "UTC";
}

/**
 * Validates a date string is in strict YYYY-MM-DD format and represents
 * a valid calendar date (e.g., rejects 2026-02-30).
 */
export function isValidCalendarDate(dateStr: string): boolean {
  if (!VALID_DATE_REGEX.test(dateStr)) return false;
  const [year, month, day] = dateStr.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  // Check that the date components match (catches invalid dates like Feb 30)
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * Parses a YYYY-MM-DD string as a local date in the given timezone,
 * returning a Date at 00:00:00 in that timezone (as UTC timestamp).
 * This avoids the UTC midnight parsing issue of `new Date("YYYY-MM-DD")`.
 */
export function parseDateInTimeZone(dateStr: string, timeZone: string): Date {
  if (!isValidCalendarDate(dateStr)) {
    throw new Error("Invalid date format or calendar date");
  }
  const [year, month, day] = dateStr.split("-").map(Number);
  // Create a date at 00:00:00 in the target timezone
  // We do this by creating the date in UTC and adjusting
  const date = new Date(Date.UTC(year, month - 1, day));
  // Get the timezone offset at that date
  const offsetMs = getTimeZoneOffset(date, timeZone);
  // Adjust to get the correct UTC timestamp for 00:00 in the target timezone
  return new Date(date.getTime() - offsetMs);
}

/**
 * Gets the timezone offset in milliseconds for a given date and timezone.
 * Positive offset means the timezone is ahead of UTC (e.g., +05:00 = 18000000).
 */
export function getTimeZoneOffset(date: Date, timeZone: string): number {
  try {
    // Use Intl.DateTimeFormat to get the offset
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    const parts = formatter.formatToParts(date);
    const get = (type: string) => parts.find(p => p.type === type)?.value;
    const year = parseInt(get("year")!);
    const month = parseInt(get("month")!) - 1;
    const day = parseInt(get("day")!);
    const hour = parseInt(get("hour")!);
    const minute = parseInt(get("minute")!);
    const second = parseInt(get("second")!);
    const localDate = new Date(Date.UTC(year, month, day, hour, minute, second));
    return localDate.getTime() - date.getTime();
  } catch {
    // Fallback: assume UTC if timezone is invalid
    return 0;
  }
}

/**
 * Gets today's date as YYYY-MM-DD string in the given timezone.
 * Uses the current moment (or the provided one) and converts to the target timezone's calendar date.
 */
export function todayInTimeZone(timeZone: string, now: Date = new Date()): string {
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    return formatter.format(now); // en-CA gives YYYY-MM-DD
  } catch {
    // Fallback to UTC
    return now.toISOString().split("T")[0];
  }
}

/**
 * Compares two YYYY-MM-DD date strings as calendar dates (string comparison works for ISO format).
 * Returns: -1 if a < b, 0 if a === b, 1 if a > b
 */
export function compareDateStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Checks if a date string is in the future relative to "today" in the given timezone.
 * `now` defaults to the current moment (injectable for tests).
 */
export function isFutureDate(dateStr: string, timeZone: string, now: Date = new Date()): boolean {
  if (!isValidCalendarDate(dateStr)) return true; // Invalid dates treated as future (will be caught by validation)
  const today = todayInTimeZone(timeZone, now);
  return compareDateStrings(dateStr, today) > 0;
}

/**
 * Formats a Date as YYYY-MM-DD in the given timezone (for input max/default values).
 */
export function formatDateForInput(date: Date, timeZone: string): string {
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    return formatter.format(date);
  } catch {
    return date.toISOString().split("T")[0];
  }
}

/**
 * Resolves the business workspace timezone without an explicit workspace
 * setting. Mirrors the DB fallback: profile country > currency > UTC.
 */
export function resolveBusinessTimeZone(
  currency?: string,
  userCountryCode?: string
): string {
  return resolveWorkspaceTimeZone({ currency, userCountryCode });
}

/**
 * Formats a Date as DD/MM/YYYY in the given timezone (Pakistan locale).
 */
export function formatDatePakistan(date: Date, timeZone: string): string {
  try {
    const formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
    return formatter.format(date);
  } catch {
    return date.toISOString().split("T")[0];
  }
}

/**
 * Formats a Date as DD/MM/YYYY in the given timezone (Pakistan locale).
 * Alias for formatDatePakistan for explicit naming.
 */
export function formatDateLocal(date: Date, timeZone: string): string {
  return formatDatePakistan(date, timeZone);
}

/**
 * Formats a Date as hh:mm:ss A/PM in the given timezone (12-hour format).
 */
export function formatTime12h(date: Date, timeZone: string): string {
  try {
    const formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h12",
    });
    return formatter.format(date);
  } catch {
    return date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h12" });
  }
}

/**
 * Formats a Date as DD/MM/YYYY hh:mm A/PM in the given timezone (Pakistan locale).
 */
export function formatDateTimePakistan(date: Date, timeZone: string): string {
  return `${formatDatePakistan(date, timeZone)} ${formatTime12h(date, timeZone)}`;
}

/**
 * Formats a Date as DD/MM/YYYY in the given timezone (Pakistan locale).
 * Alias for formatDatePakistan for explicit naming.
 */
export function formatDate12h(date: Date, timeZone: string): string {
  return formatDatePakistan(date, timeZone);
}