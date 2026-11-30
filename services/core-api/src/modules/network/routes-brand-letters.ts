// Brand-authorisation letters over HTTP (docs/design/buyer-extras.md §4; FG-13). A seller's
// owners upload and withdraw their own organisation's letters (org-scoped); its members read them;
// Ops read the queue (`network:read`) and decide (`network:manage`). Rate-limited per person as
// the supply chain's routes are (NET-3).
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import {
  LETTER_DECISIONS,
  LETTER_ROLES,
  LETTER_STATUSES,
  MAX_LETTER_STATES,
} from './brand-letter-rules';
import type { BrandLetter } from './brand-letters';
import type { NetworkService } from './service';
import { GST_STATE_CODE } from './supply-rules';

const perPerson = (request: FastifyRequest) => {
  const principal = request.principal as { userId?: string } | null;
  return principal?.userId ? `brand-letters:${principal.userId}` : request.ip;
};
const WRITE_LIMIT = { max: 30, timeWindow: '1 minute', keyGenerator: perPerson };
const READ_LIMIT = { max: 120, timeWindow: '1 minute', keyGenerator: perPerson };
const OWNER_READ = {
  auth: { permission: 'org:network:read', kinds: ['user'], orgScoped: true },
  rateLimit: READ_LIMIT,
} as const;
const OWNER_MANAGE = {
  auth: { permission: 'org:network:manage', kinds: ['user'], orgScoped: true },
  rateLimit: WRITE_LIMIT,
} as const;
const OPS_READ = {
  auth: { permission: 'network:read', kinds: ['staff'] },
  rateLimit: READ_LIMIT,
} as const;
const OPS_MANAGE = {
  auth: { permission: 'network:manage', kinds: ['staff'] },
  rateLimit: WRITE_LIMIT,
} as const;
const tags = ['supply-chain'];

const ulid = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`));
const OrgParams = z.object({ orgId: ulid('org') });
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a day as YYYY-MM-DD');
const Note = z.string().trim().min(3).max(500);

export const BrandLetterDto = z.object({
  id: z.string(),
  orgId: z.string(),
  brand: z.string(),
  role: z.enum(LETTER_ROLES).describe('What the letter makes the seller: distributor or dealer'),
  stateCodes: z.array(z.string()),
  issuedOn: z.string(),
  validUntil: z.string(),
  status: z.enum(LETTER_STATUSES).describe('Where the letter is: pending, verified, rejected, …'),
  statusNote: z.string().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  /** The letter's file: Media's state and a short-lived link once it is ready. */
  file: z
    .object({
      status: z.string().describe('Media’s state of the file'),
      url: z.string().nullable(),
    })
    .nullable(),
});

const UploadBody = z.object({
  brand: z.string().trim().min(2).max(80),
  role: z.enum(LETTER_ROLES),
  stateCodes: z
    .array(z.string().regex(GST_STATE_CODE, 'a GST state code'))
    .min(1)
    .max(MAX_LETTER_STATES),
  fileId: ulid('med'),
  issuedOn: Day,
  validUntil: Day,
});

const actorOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return { type: principal.kind, id: principal.userId, requestId: request.id };
};

export function registerBrandLetterRoutes(app: ZodApp, network: NetworkService): void {
  const { brandLetters } = network;
  const out = async (letters: readonly BrandLetter[]) => {
    const urls = await brandLetters.fileUrls(letters.map((l) => l.fileId));
    return letters.map((l) => ({
      id: l.id,
      orgId: l.orgId,
      brand: l.brandName,
      role: l.role,
      stateCodes: l.stateCodes,
      issuedOn: l.issuedOn,
      validUntil: l.validUntil,
      status: l.status,
      statusNote: l.statusNote,
      decidedAt: l.decidedAt?.toISOString() ?? null,
      createdAt: l.createdAt.toISOString(),
      file: urls.get(l.fileId) ?? null,
    }));
  };
  const one = async (letter: BrandLetter) => (await out([letter]))[0]!;

  app.get(
    '/v1/orgs/:orgId/brand-letters',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'listOwnBrandLetters',
        tags,
        params: OrgParams,
        response: { 200: z.object({ letters: z.array(BrandLetterDto) }) },
      },
    },
    async (request) => ({
      letters: await out(await brandLetters.lettersOf(request.params.orgId)),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/brand-letters',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'uploadBrandLetter',
        tags,
        params: OrgParams,
        /**
         * DL8: 422 `LETTER_INVALID` (`problem` one of the letter problems), `FILE_NOT_FOUND`,
         * `LETTER_OWNER_INVALID`; 409 `BRAND_ON_PLATFORM`, `LETTER_EXISTS`, `LETTER_LIMIT`.
         */
        body: UploadBody,
        response: { 201: BrandLetterDto },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          await one(
            await brandLetters.upload(request.params.orgId, request.body, actorOf(request)),
          ),
        ),
  );

  app.post(
    '/v1/orgs/:orgId/brand-letters/:letterId/withdraw',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'withdrawBrandLetter',
        tags,
        params: OrgParams.extend({ letterId: ulid('blt') }),
        response: { 200: BrandLetterDto },
      },
    },
    async (request) =>
      one(
        await brandLetters.withdraw(
          request.params.orgId,
          request.params.letterId,
          actorOf(request),
        ),
      ),
  );

  app.get(
    '/admin/network/brand-letters',
    {
      config: OPS_READ,
      schema: {
        operationId: 'opsListBrandLetters',
        tags,
        querystring: z.object({ status: z.enum(LETTER_STATUSES).optional() }),
        response: {
          200: z.object({
            letters: z.array(z.object({ letter: BrandLetterDto, sellerName: z.string() })),
          }),
        },
      },
    },
    async (request) => {
      const rows = await brandLetters.opsLetters(request.query.status);
      const letters = await out(rows.map((r) => r.letter));
      return { letters: rows.map((r, i) => ({ letter: letters[i]!, sellerName: r.sellerName })) };
    },
  );

  app.post(
    '/admin/network/brand-letters/:letterId/decision',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'opsDecideBrandLetter',
        tags,
        params: z.object({ letterId: ulid('blt') }),
        /** DL9: 409 `INVALID_TRANSITION`; verifying a brand now on the platform, `BRAND_ON_PLATFORM`. */
        body: z.object({ decision: z.enum(LETTER_DECISIONS), note: Note }),
        response: { 200: BrandLetterDto },
      },
    },
    async (request) =>
      one(
        await brandLetters.decide(
          request.params.letterId,
          request.body.decision,
          request.body.note,
          actorOf(request),
        ),
      ),
  );
}
