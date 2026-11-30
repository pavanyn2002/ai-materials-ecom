// The `Idempotency-Key` header (Stripe's model): routes that create something declare it, so a
// client's retry or double click with the same key gets the first result (db-kit `idempotent`).
import { IDEMPOTENCY_KEY_PATTERN } from '@platform/kernel';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';

/** Loose, so the other headers (authorization, request id) pass through untouched. */
export const IdempotencyHeaders = z.looseObject({
  'idempotency-key': z
    .string()
    .regex(IDEMPOTENCY_KEY_PATTERN)
    .optional()
    .describe(
      'A unique key per user action (a UUID). A retry with the same key returns the first result instead of acting twice.',
    ),
});

export const idempotencyKeyOf = (request: FastifyRequest): string | undefined => {
  const value = request.headers['idempotency-key'];
  return typeof value === 'string' ? value : undefined;
};
