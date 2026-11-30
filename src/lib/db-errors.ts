// Maps PostgREST / Postgres errors from Supabase to user-friendly messages.
// Keeps the detailed cause in server logs while returning actionable text.

type DbErrorLike = {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
};

// Postgres error codes that mean "the database schema is out of date"
// (missing table, missing column, or missing function).
const SCHEMA_ERROR_CODES = new Set([
  "PGRST205", // PostgREST: relation missing from schema cache
  "PGRST202", // PostgREST: function not found in schema cache
  "42P01",    // undefined_table
  "42703",    // undefined_column
  "42883",    // undefined_function
]);

export function isSchemaError(error: DbErrorLike | null | undefined): boolean {
  if (!error) return false;
  if (error.code && SCHEMA_ERROR_CODES.has(error.code)) return true;
  const message = (error.message || "").toLowerCase();
  return (
    message.includes("could not find the table") ||
    message.includes("schema cache") ||
    message.includes("does not exist")
  );
}

// Returns a safe, understandable message for the client. The real error is
// already logged server-side by the caller.
export function friendlyDbError(
  error: DbErrorLike | null | undefined,
  fallback: string
): { message: string; status: number } {
  if (isSchemaError(error)) {
    return {
      message:
        "Storage setup is not finished for your workspace. Please try again in a few minutes — if this keeps happening, contact support.",
      status: 503,
    };
  }
  return { message: fallback, status: 500 };
}
