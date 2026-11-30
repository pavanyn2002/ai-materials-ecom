// One error type for every expected failure; the HTTP factory turns it into the error envelope.
import { z } from 'zod';

const CODE = /^[A-Z][A-Z0-9_]*$/;

export const ErrorEnvelope = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
    requestId: z.string(),
  }),
});
export type ErrorEnvelope = z.infer<typeof ErrorEnvelope>;

export class AppError extends Error {
  override readonly name = 'AppError';

  constructor(
    /** Stable, documented code, e.g. `HOLD_DISPUTED`. Clients branch on this, never on text. */
    readonly code: string,
    readonly status: number,
    message: string,
    /** Safe to show to the caller: never PII, secrets or internal state. */
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    if (!CODE.test(code)) throw new Error(`AppError code must be UPPER_SNAKE_CASE, got "${code}"`);
    if (!Number.isInteger(status) || status < 400 || status > 599) {
      throw new Error(`AppError status must be 4xx or 5xx, got ${status}`);
    }
  }

  /** Same as `status`; lets plain Fastify and other frameworks pick the HTTP status. */
  get statusCode(): number {
    return this.status;
  }

  toEnvelope(requestId: string): ErrorEnvelope {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details ? { details: this.details } : {}),
        requestId,
      },
    };
  }
}

export const isAppError = (value: unknown): value is AppError => value instanceof AppError;
