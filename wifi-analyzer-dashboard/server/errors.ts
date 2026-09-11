// Typed error helper for the Express backend — the server-side mirror of
// src/utils/errors.ts. Lets `catch` blocks use `catch (e: unknown)` (the
// type-safe default) while still extracting a human-readable message.
export function getErrorMessage(error: unknown, fallback = "Unknown error"): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return fallback;
}
