/** Base for every error we raise deliberately. Anything else is a bug. */
export abstract class AppError extends Error {
  abstract readonly code: string;
  /** Safe to show a user? If false, the API returns a generic message. */
  readonly expose: boolean = false;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options as ErrorOptions);
    this.name = new.target.name;
  }
}

export class ConfigError extends AppError {
  readonly code = 'CONFIG_INVALID';
}

export class ValidationError extends AppError {
  readonly code = 'VALIDATION_FAILED';
  override readonly expose = true;
}

export class NotFoundError extends AppError {
  readonly code = 'NOT_FOUND';
  override readonly expose = true;
}

/** Tenant isolation breach attempt. Always logged at warn level or above. */
export class TenantScopeError extends AppError {
  readonly code = 'TENANT_SCOPE_VIOLATION';
}

/** A politeness rule refused the request before it was sent. */
export class PolitenessError extends AppError {
  readonly code = 'POLITENESS_BLOCKED';
  constructor(
    message: string,
    readonly domain: string,
    readonly reason: 'rate_limit' | 'circuit_open' | 'budget_exhausted' | 'robots' | 'outside_window' | 'suspended',
  ) {
    super(message);
  }
}

/** Upstream fetch failed in a way worth retrying. */
export class FetchError extends AppError {
  readonly code = 'FETCH_FAILED';
  constructor(
    message: string,
    readonly status: number | undefined,
    readonly retryAfterMs: number | undefined,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

/**
 * A summary failed citation verification. Design §6.1: legal content tolerates no
 * fabrication, so an unverifiable summary is discarded rather than shown.
 */
export class CitationVerificationError extends AppError {
  readonly code = 'CITATION_UNVERIFIED';
  constructor(message: string, readonly failedQuotes: readonly string[]) {
    super(message);
  }
}

/**
 * Raised when personal data is about to cross a boundary it must not cross -
 * most importantly, into an AI prompt. See CLAUDE.md red line #1.
 */
export class PersonalDataBoundaryError extends AppError {
  readonly code = 'PERSONAL_DATA_BOUNDARY';
}

/**
 * The recipient list changed between the lawyer reading it and approving it.
 *
 * Refusing is the whole point. Approval covers who as well as what (CLAUDE.md
 * red line #2), so silently approving a list the lawyer never saw - one client
 * added by that morning's fan-out, say - would put their name on an email they
 * did not agree to send.
 */
export class RecipientListChangedError extends AppError {
  readonly code = 'RECIPIENT_LIST_CHANGED';
  override readonly expose = true;
  constructor(
    message: string,
    readonly expected: readonly string[],
    readonly actual: readonly string[],
  ) {
    super(message);
  }
}

/** The draft is not in a state that can be approved, or the actor may not approve it. */
export class ApprovalRefusedError extends AppError {
  readonly code = 'APPROVAL_REFUSED';
  override readonly expose = true;
}
