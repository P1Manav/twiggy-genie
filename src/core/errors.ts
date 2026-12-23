export type CoreErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "ALLERGEN_BLOCKED"
  | "DIET_BLOCKED"
  | "RESTAURANT_CLOSED"
  | "OUT_OF_CITY"
  | "DIFFERENT_RESTAURANT"
  | "EMPTY_CART"
  | "OVER_MAX_TOTAL"
  | "HIGH_VALUE_CONFIRMATION_REQUIRED"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CONFIRMATION_STALE"
  | "INVALID_ORDER_STATE"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR";

export interface CoreErrorPayload {
  code: CoreErrorCode;
  message: string;
  hint?: string;
}

export class CoreError extends Error {
  public readonly code: CoreErrorCode;
  public readonly hint?: string;
  public readonly status: number;

  constructor(
    code: CoreErrorCode,
    message: string,
    opts?: { hint?: string; status?: number },
  ) {
    super(message);
    this.name = "CoreError";
    this.code = code;
    this.hint = opts?.hint;
    this.status = opts?.status ?? defaultStatusForCode(code);
  }

  toPayload(): CoreErrorPayload {
    const payload: CoreErrorPayload = {
      code: this.code,
      message: this.message,
    };
    if (this.hint) payload.hint = this.hint;
    return payload;
  }
}

function defaultStatusForCode(code: CoreErrorCode): number {
  switch (code) {
    case "UNAUTHORIZED":
      return 401;
    case "NOT_FOUND":
      return 404;
    case "RATE_LIMITED":
      return 429;
    case "VALIDATION_ERROR":
    case "EMPTY_CART":
      return 400;
    case "CONFIRMATION_INVALID":
    case "CONFIRMATION_EXPIRED":
    case "CONFIRMATION_USED":
    case "CONFIRMATION_STALE":
    case "DIFFERENT_RESTAURANT":
    case "INVALID_ORDER_STATE":
      return 409;
    case "ALLERGEN_BLOCKED":
    case "DIET_BLOCKED":
    case "RESTAURANT_CLOSED":
    case "OUT_OF_CITY":
    case "OVER_MAX_TOTAL":
    case "HIGH_VALUE_CONFIRMATION_REQUIRED":
      return 422;
    default:
      return 500;
  }
}

export function toCoreErrorPayload(err: unknown): {
  status: number;
  error: CoreErrorPayload;
} {
  if (err instanceof CoreError) {
    return { status: err.status, error: err.toPayload() };
  }
  const msg = err instanceof Error ? err.message : "Unexpected error";
  return {
    status: 500,
    error: {
      code: "INTERNAL_ERROR",
      message: msg,
    },
  };
}
