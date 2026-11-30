// Languages' routes (docs/design/adaptability.md §9; R3-34). Public, for the apps: the list in
// force and a language's pack for an app, each with an ETag and the Cache-Control the apps
// revalidate on (60 seconds for the list, 5 minutes for a pack). Admin, for the Customise console
// (R3-35 builds its screens): a pack checked before import, the import (a `translation_pack`
// draft), a language's coverage, and its message templates made drafts in Templates.
import { requirePrincipal } from '@platform/authz';
import type { FastifyReply, FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { ITEM } from '../customise';
import { settingsActorOf } from '../settings';
import { MAX_PACK_BYTES } from './definitions';
import { etagOf, type Languages } from './service';

const tags = ['languages'];
const LIST_MAX_AGE_S = 60;
const PACK_MAX_AGE_S = 300;
const READ = { auth: { permission: 'customise:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'customise:manage', kinds: ['staff'] } } as const;
/** Per person, not per address: staff share an office's network. */
const perPerson = (request: FastifyRequest) =>
  request.principal && 'userId' in request.principal ? request.principal.userId : request.ip;
/**
 * A check or an import parses every message of a pack of up to 2 MB (R3-11 I18N-2): a person
 * checks or imports a few packs a minute at most, far below this.
 */
const PACK_CHECKS_PER_MINUTE = 10;
const PACK_LIMIT = {
  max: PACK_CHECKS_PER_MINUTE,
  timeWindow: '1 minute',
  keyGenerator: perPerson,
} as const;

const Code = z.string().regex(/^[a-z]{2,3}$/);
const Entry = z.object({
  code: z.string(),
  tag: z.string(),
  endonym: z.string(),
  script: z.string(),
  dir: z.enum(['ltr', 'rtl']),
  status: z.enum(['draft', 'live']),
});
const Coverage = z.object({
  translated: z.number().int(),
  total: z.number().int(),
  percent: z.number(),
  namespaces: z.record(
    z.string(),
    z.object({
      translated: z.number().int(),
      total: z.number().int(),
      missing: z.array(z.string()),
    }),
  ),
});
const AppsCoverage = z.object({ web: Coverage, pro: Coverage });

/**
 * Sends `body` with a strong ETag (`etag` when the body's was computed already), or 304 when the
 * reader holds it already.
 */
function cached<T>(
  request: FastifyRequest,
  reply: FastifyReply,
  body: T,
  maxAge: number,
  etag = etagOf(body),
): T | FastifyReply {
  reply.header('cache-control', `public, max-age=${maxAge}`).header('etag', etag);
  if (request.headers['if-none-match'] === etag) return reply.code(304).send(null);
  return body;
}

export function registerLanguageRoutes(app: ZodApp, languages: Languages): void {
  app.get(
    '/v1/i18n/languages',
    {
      config: { auth: { public: true }, rateLimit: { max: 240, timeWindow: '1 minute' } },
      schema: {
        operationId: 'getLanguages',
        tags,
        response: { 200: z.object({ languages: z.array(Entry) }), 304: z.null() },
      },
    },
    async (request, reply) => {
      // Hidden languages are not served, so not named.
      const list = languages
        .languages()
        .flatMap((entry) =>
          entry.status === 'hidden' ? [] : [{ ...entry, status: entry.status }],
        );
      return cached(request, reply, { languages: list }, LIST_MAX_AGE_S);
    },
  );

  app.get(
    '/v1/i18n/:lang/:app',
    {
      config: { auth: { public: true }, rateLimit: { max: 240, timeWindow: '1 minute' } },
      schema: {
        operationId: 'getLanguagePack',
        tags,
        params: z.object({ lang: Code, app: z.enum(['web', 'pro']) }),
        response: {
          200: z.object({
            lang: z.string(),
            tag: z.string(),
            revision: z.number().int(),
            reviewStatus: z.enum(['draft-machine', 'reviewed']).nullable(),
            /** Namespace → key → message; only messages that fit this release. */
            messages: z.record(z.string(), z.record(z.string(), z.string())),
            /** Of the app's keys, the share the pack translates (one decimal). */
            coverage: z.number(),
          }),
          304: z.null(),
        },
      },
    },
    async (request, reply) => {
      const { lang, app: appName } = request.params;
      // Built and hashed once per pack revision, not per request.
      const { pack, etag } = languages.servedPack(lang, appName);
      return cached(request, reply, pack, PACK_MAX_AGE_S, etag);
    },
  );

  app.post(
    '/admin/i18n/packs/check',
    {
      config: { ...READ, rateLimit: PACK_LIMIT },
      // A reader's check: no larger than a pack may be.
      bodyLimit: MAX_PACK_BYTES,
      schema: {
        operationId: 'checkLanguagePack',
        tags,
        body: z.object({ pack: z.unknown() }),
        response: {
          200: z.object({
            ok: z.boolean(),
            /** Each as `app.namespace.key: what differs` (or `templates.<key>…`). */
            problems: z.array(z.string()),
            coverage: AppsCoverage.nullable(),
          }),
        },
      },
    },
    async (request) => languages.check(request.body.pack),
  );

  app.post(
    '/admin/i18n/packs',
    {
      config: { ...MANAGE, rateLimit: PACK_LIMIT },
      bodyLimit: MAX_PACK_BYTES * 2,
      schema: {
        operationId: 'importLanguagePack',
        tags,
        body: z.object({ pack: z.unknown() }),
        response: {
          201: z.object({
            item: z.object({
              id: z.string(),
              key: z.string(),
              revision: z.number().int(),
              status: z.enum(ITEM.states),
              /** A second person activates it (D-ADAPT-3). */
              twoPerson: z.boolean(),
            }),
            coverage: AppsCoverage.nullable(),
          }),
        },
      },
    },
    async (request, reply) => {
      const { item, coverage } = await languages.import(
        request.body.pack,
        settingsActorOf(request),
      );
      const { id, key, revision, status, twoPerson } = item;
      return reply.code(201).send({ item: { id, key, revision, status, twoPerson }, coverage });
    },
  );

  app.get(
    '/admin/i18n/packs/:lang/coverage',
    {
      config: READ,
      schema: {
        operationId: 'getLanguagePackCoverage',
        tags,
        params: z.object({ lang: Code }),
        response: {
          200: z.object({
            revision: z.number().int(),
            reviewStatus: z.enum(['draft-machine', 'reviewed']),
            apps: AppsCoverage,
          }),
        },
      },
    },
    async (request) => {
      const coverage = languages.coverage(request.params.lang);
      if (!coverage)
        throw new AppError('NOT_FOUND', 404, 'No translation pack is in force for it.');
      return coverage;
    },
  );

  app.post(
    '/admin/i18n/packs/:lang/templates',
    {
      config: { auth: { permission: 'templates:manage', kinds: ['staff'] } },
      schema: {
        operationId: 'draftLanguagePackTemplates',
        tags,
        params: z.object({ lang: Code }),
        response: {
          200: z.object({
            /** `<key>.<lang>` drafts made, to publish in Templates. */
            created: z.array(z.string()),
            /** Templates that existed already, left for Templates' own editing. */
            kept: z.array(z.string()),
          }),
        },
      },
    },
    async (request) => {
      const principal = requirePrincipal(request);
      const userId = principal.kind === 'staff' ? principal.userId : '';
      return languages.draftTemplates(request.params.lang, { userId, requestId: request.id });
    },
  );
}
