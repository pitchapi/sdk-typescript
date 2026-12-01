/**
 * Error hierarchy for the PitchAPI SDK.
 *
 * Every error the API returns carries a stable `error.code` string in its
 * envelope. Errors are mapped from that code first and the HTTP status second,
 * so callers can branch on a semantic type rather than parsing status numbers.
 */

export type ErrorCode =
  | "INVALID_PARAMETER"
  | "UNAUTHORIZED"
  | "SUBSCRIPTION_SUSPENDED"
  | "PLAN_UPGRADE_REQUIRED"
  | "RESOURCE_NOT_FOUND"
  | "ANALYTICS_UNAVAILABLE"
  | "HALVES_UNAVAILABLE"
  | "RATE_LIMIT_EXCEEDED"
  | "INTERNAL_SERVER_ERROR";

export interface PitchAPIErrorOptions {
  /** The stable `error.code`, when the failure came from the API envelope. */
  code?: string | undefined;
  /** The HTTP status, when there was a response. */
  status?: number | undefined;
  /** The `X-Request-ID` echoed by the API — quote it in support threads. */
  requestId?: string | undefined;
  cause?: unknown;
}

/** Base class for every error thrown by the SDK. */
export class PitchAPIError extends Error {
  readonly code: string | undefined;
  readonly status: number | undefined;
  readonly requestId: string | undefined;

  constructor(message: string, options: PitchAPIErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = options.code;
    this.status = options.status;
    this.requestId = options.requestId;
  }
}

/** The request never produced a response (network error, timeout, DNS). */
export class APIConnectionError extends PitchAPIError {}

/** 400 INVALID_PARAMETER — a malformed ID, date, or season. */
export class InvalidParameterError extends PitchAPIError {}

/** 401 UNAUTHORIZED — the API key is missing, malformed, or revoked. */
export class AuthError extends PitchAPIError {}

/** 403 SUBSCRIPTION_SUSPENDED — the account's subscription is not active. */
export class SubscriptionSuspendedError extends PitchAPIError {}

/**
 * 403 PLAN_UPGRADE_REQUIRED — the resource is not on the account's plan: a
 * season older than the free window (the current season and the one before it),
 * a competition not served on the free tier, or a feature such as webhooks,
 * bulk exports or the live push stream.
 */
export class PlanUpgradeRequiredError extends PitchAPIError {}

/**
 * 404 — the resource does not exist, or its analytics or halves are unavailable.
 *
 * `code` distinguishes `RESOURCE_NOT_FOUND` from `ANALYTICS_UNAVAILABLE` and
 * `HALVES_UNAVAILABLE`.
 */
export class NotFoundError extends PitchAPIError {}

/**
 * 429 RATE_LIMIT_EXCEEDED — the per-user fair-use ceiling was hit.
 *
 * `retryAfter` is the number of seconds the API asked the client to wait, from
 * the `Retry-After` header; `undefined` if the header was absent. Retries are
 * automatic, so this means the client already backed off and tried again.
 */
export class RateLimitError extends PitchAPIError {
  readonly retryAfter: number | undefined;

  constructor(message: string, options: PitchAPIErrorOptions & { retryAfter?: number | undefined } = {}) {
    super(message, options);
    this.retryAfter = options.retryAfter;
  }
}

/** 5xx — the API failed to serve the request. */
export class ServerError extends PitchAPIError {}

type ErrorClass = new (message: string, options?: PitchAPIErrorOptions) => PitchAPIError;

const CODE_MAP: Record<ErrorCode, ErrorClass> = {
  INVALID_PARAMETER: InvalidParameterError,
  UNAUTHORIZED: AuthError,
  SUBSCRIPTION_SUSPENDED: SubscriptionSuspendedError,
  PLAN_UPGRADE_REQUIRED: PlanUpgradeRequiredError,
  RESOURCE_NOT_FOUND: NotFoundError,
  ANALYTICS_UNAVAILABLE: NotFoundError,
  HALVES_UNAVAILABLE: NotFoundError,
  RATE_LIMIT_EXCEEDED: RateLimitError,
  INTERNAL_SERVER_ERROR: ServerError,
};

/**
 * Pick the error class for an error response. Prefers the semantic `code`;
 * falls back to the HTTP status so an unrecognised code still lands on a
 * sensible type.
 */
export function errorClassFor(code: string | undefined, status: number): ErrorClass {
  if (code !== undefined && Object.prototype.hasOwnProperty.call(CODE_MAP, code)) {
    return CODE_MAP[code as ErrorCode];
  }
  if (status === 400) return InvalidParameterError;
  if (status === 401) return AuthError;
  if (status === 403) return PlanUpgradeRequiredError;
  if (status === 404) return NotFoundError;
  if (status === 429) return RateLimitError;
  if (status >= 500) return ServerError;
  return PitchAPIError;
}
