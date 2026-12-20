/**
 * Error extraction helpers for PostgREST / Supabase RPC errors.
 *
 * PostgREST errors are plain objects ({ message, code, details, hint }), not
 * Error instances. Using `e instanceof Error ? e.message : "Internal error"`
 * hides the real database error from the UI and API clients.
 */
export function extractErrorMessage(error: unknown, fallback = "Internal error"): string {
  if (typeof error === "string") {
    const t = error.trim();
    return t || fallback;
  }
  if (error instanceof Error) {
    const t = error.message?.trim();
    return t || fallback;
  }
  if (error && typeof error === "object") {
    const rec = error as Record<string, unknown>;
    for (const key of ["message", "error", "error_description", "details", "hint"]) {
      const v = rec[key];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
  }
  return fallback;
}

export function extractErrorCode(error: unknown): string | null {
  if (error && typeof error === "object") {
    const rec = error as Record<string, unknown>;
    for (const key of ["code", "error_code"]) {
      const v = rec[key];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
  }
  return null;
}

/** Maps RPC/guard failures to an appropriate HTTP status. */
export function httpStatusForError(error: unknown): number {
  const msg = extractErrorMessage(error, "").toLowerCase();
  const code = (extractErrorCode(error) ?? "").toUpperCase();
  if (msg.includes("auth_required") || code === "PGRST301") return 401;
  if (msg.includes("subscription_required") || msg.includes("subscription_pending") || code === "42501") return 403;
  if (msg.includes("invalid input") || code === "22P02" || code === "22007" || code === "23514") return 400;
  return 500;
}
