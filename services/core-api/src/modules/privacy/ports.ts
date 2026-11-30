// What the privacy module asks of the rest of the platform (docs/design/data-rights.md §6). Each
// core-api module that holds a person's data exports a factory for its own part from its index,
// reading only its own tables; Identity, Payments and Comms are parts through their clients.
// src/privacy-ports.ts lists them, in erasure order.
import type {
  ErasureBlocker,
  ErasureOutcome,
  PersonalRecords,
} from '@platform/contracts/data-rights';
import type { Principal } from '@platform/authz';
import type { Tx } from '@platform/outbox';

export interface ErasureContext {
  /** The request (`dsr_…`), for the part's own audit row. */
  requestId: string;
  at: Date;
}

/** A part's erasure: rows deleted and detached by data class, and what a law keeps. */
export type PartErasure = Omit<ErasureOutcome, 'part'>;

export interface PersonalDataPart {
  /** `identity`, `payments`, `comms`, `core-api.<module>`: the bundle's file name. */
  readonly name: string;
  /** Everything this part holds about the person, by kind; nobody else's (I2). */
  export(userId: string): Promise<PersonalRecords>;
  /** Open business that must close before erasure (I5); empty when there is none. */
  blockers(userId: string): Promise<ErasureBlocker[]>;
  /** Deletes, detaches or holds this part's data about the person (I4); idempotent. */
  erase(userId: string, context: ErasureContext): Promise<PartErasure>;
}

/** The media module's part in an export (§2): staging, the bundle, the owner's link. */
export interface BundlePort {
  /** Stores a part's JSON until the bundle is made; returns its key. */
  stage(requestId: string, part: string, body: Uint8Array): Promise<string>;
  /** Asks workers for the zip, within the caller's transaction; returns the bundle's media id. */
  request(
    input: { ownerId: string; partKeys: Record<string, string>; expiresAt: Date },
    requestId: string | undefined,
    tx: Tx,
  ): Promise<string>;
  /** Where the bundle is: still being made, stored, or failed (or gone). */
  state(mediaId: string): Promise<'rendering' | 'ready' | 'failed'>;
  /** A short-lived signed link for the bundle's owner. */
  link(principal: Principal, mediaId: string): Promise<{ url: string; expiresAt: Date }>;
  /** Deletes staged parts a closed request no longer needs. */
  discard(keys: readonly string[]): Promise<void>;
}

/** When the person's session last confirmed a step-up code with Identity (I1); null for never. */
export type StepUpLookup = (userId: string, sessionId: string) => Promise<Date | null>;

/**
 * The person's account consent in force with Identity, by its id and the notice's version: what a
 * request they open acts under (dpdp-loose-ends.md A3). Null when they have none.
 */
export type ConsentLookup = (
  userId: string,
) => Promise<{ id: string; noticeVersion: string } | null>;
