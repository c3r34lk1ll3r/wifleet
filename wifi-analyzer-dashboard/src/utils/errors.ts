// Typed error helpers.
//
// Lets `catch` blocks use `catch (error: unknown)` (the type-safe default)
// instead of `catch (error: any)` while still extracting a human-readable
// message from whatever was thrown — an `Error`, a string, or anything else.
export function getErrorMessage(error: unknown, fallback = "Unknown error"): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return fallback;
}

// True when `error` is an Ant Design form-validation rejection
// (`form.validateFields()` rejects with an object carrying `errorFields`),
// as opposed to a real runtime error. Callers use this to swallow validation
// rejections silently while still surfacing genuine failures.
export function isFormValidationError(error: unknown): boolean {
  return !!error && typeof error === "object" && "errorFields" in error;
}
