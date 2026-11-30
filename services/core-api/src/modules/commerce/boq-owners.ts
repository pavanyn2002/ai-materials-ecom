// Who owns a BOQ and who may act on it (docs/design/boq.md B11, purchasing.md P1; plan TD-02
// item 1, the TD-01 audit §4.1, owner's decision 2026-11-08). A personal BOQ is its customer's
// alone. A business's BOQ is the business's: a member whose active organisation it is reads it with
// `org:purchases:read` and works on it with `org:purchases:prepare`. Anyone else is told it does
// not exist (404), as another buyer's BOQ always was. Pure, so the services and tests share it.
import { AppError } from '@platform/kernel';
import { and, eq, isNull, type SQL } from 'drizzle-orm';
import { commerceBoqImports, type BoqImport } from './schema-boqs';

/** The signed-in buyer, and what their active organisation lets them do with its purchases. */
export interface BoqAccess {
  customerId: string;
  org: { id: string; read: boolean; prepare: boolean } | null;
}

/** Whose BOQs: a person's own, or a business's. */
export type BoqOwner = { kind: 'person'; customerId: string } | { kind: 'org'; orgId: string };

export type BoqNeed = 'read' | 'prepare';

export const ownerOf = (b: Pick<BoqImport, 'customerId' | 'buyerOrgId'>): BoqOwner =>
  b.buyerOrgId === null
    ? { kind: 'person', customerId: b.customerId }
    : { kind: 'org', orgId: b.buyerOrgId };

/** The key one owner's BOQs are made under in turn (§7's limit). */
export const ownerKey = (owner: BoqOwner): string =>
  owner.kind === 'org' ? `org:${owner.orgId}` : `user:${owner.customerId}`;

/** The rows of one owner: a person's own exclude the businesses' BOQs they made. */
export const ownedBy = (owner: BoqOwner): SQL =>
  owner.kind === 'org'
    ? eq(commerceBoqImports.buyerOrgId, owner.orgId)
    : and(
        eq(commerceBoqImports.customerId, owner.customerId),
        isNull(commerceBoqImports.buyerOrgId),
      )!;

const allows = (access: BoqAccess, orgId: string, need: BoqNeed): boolean => {
  const org = access.org;
  return org !== null && org.id === orgId && (need === 'read' ? org.read : org.prepare);
};

/** Whether `access` may read or prepare this BOQ (B11). */
export function mayUse(
  b: Pick<BoqImport, 'customerId' | 'buyerOrgId'>,
  access: BoqAccess,
  need: BoqNeed,
): boolean {
  if (b.buyerOrgId === null) return b.customerId === access.customerId;
  return allows(access, b.buyerOrgId, need);
}

/**
 * The owner a buyer works as: themselves, or the business named, which must be their active
 * organisation and let them `need` (403 otherwise: they named it, so it is no secret).
 */
export function ownerFor(access: BoqAccess, orgId: string | undefined, need: BoqNeed): BoqOwner {
  if (orgId === undefined) return { kind: 'person', customerId: access.customerId };
  if (!allows(access, orgId, need)) {
    throw new AppError(
      'FORBIDDEN',
      403,
      need === 'read'
        ? 'Switch to that business to see its BOQs; you may not see them now.'
        : 'Switch to that business to prepare its purchases; your role may not.',
      { reason: 'org_purchases', orgId },
    );
  }
  return { kind: 'org', orgId };
}
