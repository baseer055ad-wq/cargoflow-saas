import { describe, it, expect } from "vitest";
import {
  isValidCalendarDate,
  todayInTimeZone,
  isFutureDate,
  compareDateStrings,
  resolveBusinessTimeZone,
  formatDateForInput,
  PAKISTAN_TIMEZONE,
} from "../dates";

describe("Date utilities", () => {
  describe("isValidCalendarDate", () => {
    it("accepts valid dates", () => {
      expect(isValidCalendarDate("2026-12-16")).toBe(true);
      expect(isValidCalendarDate("2026-01-01")).toBe(true);
      expect(isValidCalendarDate("2026-12-31")).toBe(true);
      expect(isValidCalendarDate("2024-02-29")).toBe(true); // leap year
    });

    it("rejects invalid calendar dates", () => {
      expect(isValidCalendarDate("2026-02-30")).toBe(false);
      expect(isValidCalendarDate("2026-04-31")).toBe(false);
      expect(isValidCalendarDate("2026-13-01")).toBe(false);
      expect(isValidCalendarDate("2026-00-01")).toBe(false);
      expect(isValidCalendarDate("2026-01-00")).toBe(false);
    });

    it("rejects invalid formats", () => {
      expect(isValidCalendarDate("16/12/2026")).toBe(false);
      expect(isValidCalendarDate("2026-12-1")).toBe(false);
      expect(isValidCalendarDate("2026/12/16")).toBe(false);
      expect(isValidCalendarDate("")).toBe(false);
      expect(isValidCalendarDate("not-a-date")).toBe(false);
    });
  });

  describe("todayInTimeZone", () => {
    it("returns today in UTC", () => {
      const today = todayInTimeZone("UTC");
      expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it("returns today in Asia/Karachi (UTC+5)", () => {
      const today = todayInTimeZone(PAKISTAN_TIMEZONE);
      expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it("returns today in negative offset timezone", () => {
      const today = todayInTimeZone("America/New_York");
      expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
  });

  describe("compareDateStrings", () => {
    it("compares dates correctly", () => {
      expect(compareDateStrings("2026-12-15", "2026-12-16")).toBe(-1);
      expect(compareDateStrings("2026-12-16", "2026-12-16")).toBe(0);
      expect(compareDateStrings("2026-12-17", "2026-12-16")).toBe(1);
    });
  });

  describe("isFutureDate", () => {
    // We test relative to a known "today" by mocking or using known dates
    // Since we can't easily mock Intl.DateTimeFormat, we test logic with known dates
    it("treats invalid dates as future (for validation)", () => {
      expect(isFutureDate("invalid", "UTC")).toBe(true);
      expect(isFutureDate("2026-02-30", "UTC")).toBe(true);
    });

    it("uses timezone-aware comparison", () => {
      // At UTC midnight, Asia/Karachi is already next day 05:00
      // So a date that's "today" in UTC might be "yesterday" in Karachi
      // We test the function doesn't throw and returns boolean
      const result = isFutureDate("2026-12-16", PAKISTAN_TIMEZONE);
      expect(typeof result).toBe("boolean");
    });
  });

  describe("resolveBusinessTimeZone", () => {
    it("returns Pakistan timezone for PKR", () => {
      expect(resolveBusinessTimeZone("PKR")).toBe(PAKISTAN_TIMEZONE);
    });

    it("returns no India default because SQL has no INR/profile-IN fallback", () => {
      expect(resolveBusinessTimeZone("INR")).toBe("UTC");
      expect(resolveBusinessTimeZone("XYZ", "IN")).toBe("UTC");
    });

    it("returns UAE timezone for AED", () => {
      expect(resolveBusinessTimeZone("AED")).toBe("Asia/Dubai");
    });

    it("returns Saudi timezone for SAR", () => {
      expect(resolveBusinessTimeZone("SAR")).toBe("Asia/Riyadh");
    });

    it("returns US timezone for USD", () => {
      expect(resolveBusinessTimeZone("USD")).toBe("America/New_York");
    });

    it("returns UK timezone for GBP", () => {
      expect(resolveBusinessTimeZone("GBP")).toBe("Europe/London");
    });

    it("returns Paris timezone for EUR to match Migration 0010", () => {
      expect(resolveBusinessTimeZone("EUR")).toBe("Europe/Paris");
    });

    it("prefers profile country over currency, then falls back to UTC", () => {
      expect(resolveBusinessTimeZone("PKR", "US")).toBe("America/New_York");
      expect(resolveBusinessTimeZone("USD", "PK")).toBe(PAKISTAN_TIMEZONE);
      expect(resolveBusinessTimeZone("XYZ", "PK")).toBe(PAKISTAN_TIMEZONE);
      expect(resolveBusinessTimeZone("XYZ", "US")).toBe("America/New_York");
      expect(resolveBusinessTimeZone("XYZ", "GB")).toBe("Europe/London");
      expect(resolveBusinessTimeZone("XYZ", "UK")).toBe("Europe/London");
      expect(resolveBusinessTimeZone("XYZ", "AE")).toBe("Asia/Dubai");
      expect(resolveBusinessTimeZone("XYZ", "SA")).toBe("Asia/Riyadh");
    });

    it("falls back to UTC for unknown currency and country", () => {
      expect(resolveBusinessTimeZone("XYZ", "XX")).toBe("UTC");
      expect(resolveBusinessTimeZone(undefined, undefined)).toBe("UTC");
    });
  });

  describe("formatDateForInput", () => {
    it("formats date in UTC", () => {
      const date = new Date("2026-12-16T00:00:00Z");
      expect(formatDateForInput(date, "UTC")).toBe("2026-12-16");
    });

    it("formats date in Asia/Karachi", () => {
      // 2026-12-16T00:00:00Z = 2026-12-16T05:00:00+05:00
      const date = new Date("2026-12-16T00:00:00Z");
      expect(formatDateForInput(date, PAKISTAN_TIMEZONE)).toBe("2026-12-16");
    });

    it("handles timezone boundary (UTC midnight = previous day in US)", () => {
      // 2026-12-16T00:00:00Z = 2026-12-15T19:00:00-05:00 (EST)
      const date = new Date("2026-12-16T00:00:00Z");
      expect(formatDateForInput(date, "America/New_York")).toBe("2026-12-15");
    });
  });

  describe("Timezone boundary tests (injectable now)", () => {
    it("UTC midnight: Karachi is already the next day", () => {
      // 2026-12-16T00:00:00Z = 2026-12-16T05:00 in Karachi
      const now = new Date("2026-12-16T00:00:00Z");
      expect(todayInTimeZone("UTC", now)).toBe("2026-12-16");
      expect(todayInTimeZone(PAKISTAN_TIMEZONE, now)).toBe("2026-12-16");
    });

    it("UTC midnight: US Eastern is still the previous day", () => {
      // 2026-12-16T00:00:00Z = 2026-12-15T19:00 EST
      const now = new Date("2026-12-16T00:00:00Z");
      expect(todayInTimeZone("America/New_York", now)).toBe("2026-12-15");
    });

    it("23:00 UTC: Karachi is next day, UTC is same day", () => {
      const now = new Date("2026-12-16T23:00:00Z");
      expect(todayInTimeZone("UTC", now)).toBe("2026-12-16");
      expect(todayInTimeZone(PAKISTAN_TIMEZONE, now)).toBe("2026-12-17");
    });

    it("today accepted, yesterday accepted, tomorrow rejected (Karachi)", () => {
      const now = new Date("2026-12-16T10:00:00Z"); // 15:00 Karachi
      expect(isFutureDate("2026-12-16", PAKISTAN_TIMEZONE, now)).toBe(false);
      expect(isFutureDate("2026-12-15", PAKISTAN_TIMEZONE, now)).toBe(false);
      expect(isFutureDate("2026-12-17", PAKISTAN_TIMEZONE, now)).toBe(true);
    });

    it("regression: today's date NOT rejected as future when UTC time is previous local day", () => {
      // This is the original bug scenario: local midnight in Karachi (2026-12-16 00:00 PKT)
      // is 2026-12-15T19:00Z. Under the old UTC-midnight comparison, "today" (16th)
      // appeared to be in the future.
      const now = new Date("2026-12-15T19:00:00Z"); // = 2026-12-16 00:00 Karachi
      expect(todayInTimeZone(PAKISTAN_TIMEZONE, now)).toBe("2026-12-16");
      expect(isFutureDate("2026-12-16", PAKISTAN_TIMEZONE, now)).toBe(false);
      expect(isFutureDate("2026-12-17", PAKISTAN_TIMEZONE, now)).toBe(true);
    });

    it("negative offset: today accepted near local midnight", () => {
      // 2026-12-16T04:59:00Z = 2026-12-15T23:59 EST — today is still the 15th in NY
      const now = new Date("2026-12-16T04:59:00Z");
      expect(todayInTimeZone("America/New_York", now)).toBe("2026-12-15");
      expect(isFutureDate("2026-12-15", "America/New_York", now)).toBe(false);
      expect(isFutureDate("2026-12-16", "America/New_York", now)).toBe(true);
      // One minute later, NY flips to the 16th
      const now2 = new Date("2026-12-16T05:00:00Z");
      expect(todayInTimeZone("America/New_York", now2)).toBe("2026-12-16");
      expect(isFutureDate("2026-12-16", "America/New_York", now2)).toBe(false);
    });

    it("leap year boundaries", () => {
      expect(isValidCalendarDate("2028-02-29")).toBe(true);
      expect(isValidCalendarDate("2027-02-29")).toBe(false);
      expect(isValidCalendarDate("2000-02-29")).toBe(true);
      expect(isValidCalendarDate("1900-02-29")).toBe(false);
    });

    it("end-of-year boundary", () => {
      const now = new Date("2026-12-31T21:00:00Z"); // 2027-01-01 02:00 Karachi
      expect(todayInTimeZone(PAKISTAN_TIMEZONE, now)).toBe("2027-01-01");
      expect(isFutureDate("2026-12-31", PAKISTAN_TIMEZONE, now)).toBe(false);
      expect(isFutureDate("2027-01-01", PAKISTAN_TIMEZONE, now)).toBe(false);
      expect(isFutureDate("2027-01-02", PAKISTAN_TIMEZONE, now)).toBe(true);
    });
  });
});