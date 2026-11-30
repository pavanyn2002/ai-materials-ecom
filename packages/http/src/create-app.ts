// The one way to build a service's HTTP app: Zod validation and serialisation, OpenAPI,
// request ids, deny-by-default authorization, the error envelope, opt-in rate limits and a
// health route.
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import rateLimit from '@fastify/rate-limit';
import {
  context,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
  type Span,
} from '@opentelemetry/api';
import swagger from '@fastify/swagger';
import {
  API_KEY_SECURITY_SCHEME,
  installAuthz,
  SECURITY_SCHEME,
  type AuthzOptions,
} from '@platform/authz';
import { AppError, ErrorEnvelope, newId } from '@platform/kernel';
import { createLogger, type Logger } from '@platform/kernel/logger';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { z } from 'zod';
import { errorHandler, notFoundHandler } from './errors';

export type ZodApp = FastifyInstance<
  Server,
  IncomingMessage,
  ServerResponse,
  FastifyBaseLogger,
  ZodTypeProvider
>;

export interface CreateAppOptions {
  /** Short service name, e.g. `identity`. Tags logs and the health response. */
  service: string;
  /** Human title for the OpenAPI document. */
  title: string;
  version?: string;
  /** A logger, or `false` to disable logging (tests). Defaults to `createLogger({ service })`. */
  logger?: Logger | false;
  /** Resolves bearer tokens to principals. Every route must declare `config.auth`. */
  auth: AuthzOptions;
}

const REQUEST_ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Hops whose X-Forwarded-For is believed (R1-52): the load balancer and the apps' servers, which
 * reach the services over private addresses. `request.ip`, and so every per-client rate limit, is
 * then the visitor's address rather than the server that relayed the call; a public address
 * cannot choose its own.
 */
const TRUSTED_PROXIES = 'loopback, linklocal, uniquelocal';

/**
 * Every API response (R0-15). The services return JSON only, so the policy forbids loading
 * anything and being framed; HSTS is honoured by browsers only over HTTPS.
 */
export const SECURITY_HEADERS = {
  'strict-transport-security': 'max-age=31536000; includeSubDomains; preload',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'cross-origin-resource-policy': 'same-site',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'cache-control': 'no-store',
} as const;
const ERROR_RESPONSES = ['4xx', '5xx'] as const;

export async function createApp(
  options: CreateAppOptions,
  registerRoutes: (app: ZodApp) => void | Promise<void>,
): Promise<ZodApp> {
  const logger =
    options.logger === undefined ? createLogger({ service: options.service }) : options.logger;
  const app = Fastify<Server, IncomingMessage, ServerResponse, FastifyBaseLogger>({
    ...(logger ? { loggerInstance: logger } : { logger: false }),
    requestIdHeader: false,
    genReqId: (request) => {
      const given = request.headers['x-request-id'];
      return typeof given === 'string' && REQUEST_ID.test(given) ? given : newId('req');
    },
    trustProxy: TRUSTED_PROXIES,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: options.title, version: options.version ?? '0.0.0' },
      components: {
        securitySchemes: {
          [SECURITY_SCHEME]: {
            type: 'http',
            scheme: 'bearer',
            description: 'Session token or service JWT. Scopes list the required permission.',
          },
          [API_KEY_SECURITY_SCHEME]: {
            type: 'http',
            scheme: 'bearer',
            description:
              "A seller's API key (sak_….secret), made in Seller Hub. Scopes list the key's required scope.",
          },
        },
      },
    },
    transform: jsonSchemaTransform,
  });

  // One server span per request, continuing the caller's trace (R0-13). The handler runs inside
  // it, so outgoing calls and events it enqueues join the same trace. No-op without an SDK.
  const tracer = trace.getTracer('@platform/http');
  const spans = new WeakMap<object, Span>();
  app.addHook('onRequest', (request, _reply, done) => {
    const parent = propagation.extract(context.active(), request.headers);
    const route = request.routeOptions.url ?? 'unmatched';
    const span = tracer.startSpan(
      `${request.method} ${route}`,
      {
        kind: SpanKind.SERVER,
        attributes: {
          'http.request.method': request.method,
          'http.route': route,
          'service.name': options.service,
          'request.id': request.id,
        },
      },
      parent,
    );
    spans.set(request, span);
    context.with(trace.setSpan(parent, span), done);
  });
  app.addHook('onResponse', (request, reply, done) => {
    const span = spans.get(request);
    if (span) {
      span.setAttribute('http.response.status_code', reply.statusCode);
      if (reply.statusCode >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
      span.end();
    }
    done();
  });

  installAuthz(app, options.auth);

  // Routes opt in with `config: { rateLimit: { max, timeWindow } }`; the store moves to Redis
  // when services run more than one instance.
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_request, context) =>
      new AppError('RATE_LIMITED', 429, `Too many requests. Try again in ${context.after}.`, {
        retryAfterSeconds: Math.ceil(context.ttl / 1000),
      }),
  });

  // Every route documents and serialises the error envelope for 4xx and 5xx responses.
  app.addHook('onRoute', (route) => {
    const response: Record<string, unknown> = { ...(route.schema?.response as object | undefined) };
    for (const key of ERROR_RESPONSES) response[key] ??= ErrorEnvelope;
    route.schema = { ...route.schema, response };
  });

  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
    // A route that sets one of these (e.g. a cacheable JWKS) keeps its own value.
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      if (!reply.hasHeader(name)) reply.header(name, value);
    }
  });

  app.get(
    '/v1/health',
    {
      config: { auth: { public: true } },
      schema: {
        operationId: 'getHealth',
        tags: ['ops'],
        response: {
          200: z.object({ status: z.literal('ok'), service: z.literal(options.service) }),
        },
      },
    },
    async () => ({ status: 'ok' as const, service: options.service }),
  );

  await registerRoutes(app);
  await app.ready();
  return app;
}
