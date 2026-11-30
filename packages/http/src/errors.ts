// Maps every failure to the error envelope. Unexpected errors are logged in full and shown to
// the caller only as INTERNAL, so messages, stack traces and secrets never leak.
import { AppError, isAppError } from '@platform/kernel';
import { reportError } from '@platform/telemetry';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
} from 'fastify-type-provider-zod';

/** Codes for framework errors that carry a 4xx status (bad JSON, wrong content type, …). */
const FRAMEWORK_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  406: 'NOT_ACCEPTABLE',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
};

function toAppError(error: FastifyError, request: FastifyRequest): AppError {
  if (isAppError(error)) return error;

  if (hasZodFastifySchemaValidationErrors(error)) {
    return new AppError('VALIDATION_FAILED', 400, 'The request is not valid.', {
      issues: error.validation.map((issue) => ({
        path: issue.instancePath,
        message: issue.message,
      })),
    });
  }

  if (isResponseSerializationError(error)) {
    request.log.error(
      { err: error, route: request.routeOptions.url },
      'response breaks its schema',
    );
    return new AppError('INTERNAL', 500, 'Something went wrong.');
  }

  const status = error.statusCode ?? 500;
  if (status >= 400 && status < 500) {
    return new AppError(FRAMEWORK_CODES[status] ?? 'BAD_REQUEST', status, error.message);
  }

  request.log.error({ err: error }, 'unhandled error');
  reportError(error, { requestId: request.id, route: request.routeOptions.url });
  return new AppError('INTERNAL', 500, 'Something went wrong.');
}

export async function errorHandler(
  error: FastifyError,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  const appError = toAppError(error, request);
  if (appError.status >= 500 && isAppError(error)) {
    request.log.error({ err: error }, 'service error');
    reportError(error, { requestId: request.id, code: appError.code });
  }
  return reply.code(appError.status).send(appError.toEnvelope(request.id));
}

export async function notFoundHandler(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  const error = new AppError('NOT_FOUND', 404, `No route for ${request.method} ${request.url}.`);
  return reply.code(404).send(error.toEnvelope(request.id));
}
