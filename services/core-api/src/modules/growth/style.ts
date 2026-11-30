// Style quiz and personalisation (docs/design/style-quiz.md): the styles and rooms (data Ops keep),
// Ops' tagged room photos and the deck made from them, and each person's profile: the quiz as
// answered, scored on read (ST2), plus boards and delivered orders while they consent (ST3). A
// signed-out quiz moves in once by its cookie's reference (ST4). Profiles are never logged (ST7).
import { randomInt } from 'node:crypto';
import type { KnownEvent } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, isNotNull, or } from 'drizzle-orm';
import { growthStyleImages, growthStyleProfiles, growthStyleTerms, type StyleTerm } from './schema';
import {
  DECK_CACHE_MS,
  deckOf,
  LEARNING_WINDOW_DAYS,
  newestDistinct,
  prefillOf,
  QUIZ_MIN_ANSWERS,
  quizMerge,
  quizTakenAt,
  styleProfile,
  type QuizAnswer,
  type StyleImageStatus,
  type StyleTermKind,
  type StyleTermStatus,
  type TaggedImage,
} from './style-rules';

/** What the profile reads from other modules (style-quiz.md §6), wired in app.ts. */
export interface StylePorts {
  /** Products the person saved to their own boards since `since`. */
  boardProducts(userId: string, since: Date): Promise<{ productId: string; at: Date }[]>;
  /** Products in their delivered marketplace orders since `since`. */
  orderProducts(userId: string, since: Date): Promise<{ productId: string; at: Date }[]>;
  /** Each product's styles, from the published collections holding it. */
  collectionStyles(productIds: readonly string[]): Promise<Map<string, string[]>>;
  /** Media's public catalogue images, as their medium variant; ids it does not return are not usable. */
  publicImages(
    ids: readonly string[],
  ): Promise<{ id: string; ready: boolean; url: string | null }[]>;
}

export interface StyleActor {
  userId: string;
  requestId?: string | undefined;
}

export interface StyleImageInput {
  style: string;
  room: string;
  alt: string;
}

const DAY_MS = 86_400_000;
const invalidQuiz = (message: string) => new AppError('QUIZ_INVALID', 400, message);

export function createStyleProfiles(deps: {
  db: Db;
  clock: Clock;
  ports: StylePorts;
  /** 0 ≤ pick(n) < n; the deck's randomness. */
  pick?: ((n: number) => number) | undefined;
}) {
  const { db, clock, ports } = deps;
  const pick = deps.pick ?? ((n: number) => randomInt(n));

  const audit = (
    tx: Tx,
    actor: StyleActor | null,
    action: string,
    aggregate: { type: string; id: string },
    after: Record<string, unknown>,
  ) =>
    writeAudit(
      tx,
      {
        actor: actor ? { type: 'user', id: actor.userId } : { type: 'system' },
        action,
        aggregate,
        after,
        ...(actor?.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /**
   * The deck's pool (active photos of active rooms, the active styles) and the URLs resolved so
   * far, kept DECK_CACHE_MS. Ops' writes here drop it; another instance's show within DECK_CACHE_MS.
   */
  let pool: {
    until: number;
    rows: (typeof growthStyleImages.$inferSelect)[];
    styles: string[];
    urls: Map<string, string | null>;
  } | null = null;

  async function deckPool() {
    const now = clock.now().getTime();
    if (pool && pool.until > now) return pool;
    const [t, rows] = await Promise.all([
      terms(),
      db.select().from(growthStyleImages).where(eq(growthStyleImages.status, 'active')),
    ]);
    pool = {
      until: now + DECK_CACHE_MS,
      rows: rows.filter((r) => t.rooms.some((x) => x.code === r.room)),
      styles: t.styles.map((s) => s.code),
      urls: new Map(),
    };
    return pool;
  }

  /** Fills `cache` with these media ids' URLs from Media; null when not ready. */
  async function resolveUrls(cache: Map<string, string | null>, mediaIds: readonly string[]) {
    const missing = mediaIds.filter((id) => !cache.has(id));
    if (missing.length === 0) return;
    const found = new Map((await ports.publicImages(missing)).map((i) => [i.id, i]));
    for (const id of missing) {
      const image = found.get(id);
      cache.set(id, image?.ready && image.url ? image.url : null);
    }
  }

  const allTerms = () =>
    db
      .select()
      .from(growthStyleTerms)
      .orderBy(
        asc(growthStyleTerms.kind),
        asc(growthStyleTerms.position),
        asc(growthStyleTerms.code),
      );

  /** The active styles and rooms, in their order. */
  async function terms() {
    const active = (await allTerms()).filter((t) => t.status === 'active');
    return {
      styles: active.filter((t) => t.kind === 'style'),
      rooms: active.filter((t) => t.kind === 'room'),
    };
  }

  /** ST1: tags only from the active lists. */
  async function checkTags(styles: readonly string[], rooms: readonly string[]) {
    const t = await terms();
    const unknown = [
      ...styles.filter((s) => !t.styles.some((x) => x.code === s)),
      ...rooms.filter((r) => !t.rooms.some((x) => x.code === r)),
    ];
    if (unknown.length > 0) {
      throw new AppError('STYLE_TAG_UNKNOWN', 422, 'Use the styles and rooms on the list.', {
        unknown,
      });
    }
  }

  /** The images answered, as they are now (ST2): a retired one counts for nothing. */
  async function tagged(ids: readonly string[]): Promise<Map<string, TaggedImage>> {
    if (ids.length === 0) return new Map();
    const rows = await db
      .select()
      .from(growthStyleImages)
      .where(inArray(growthStyleImages.id, [...ids]));
    return new Map(
      rows.map((r) => [
        r.id,
        { id: r.id, style: r.style, room: r.room, active: r.status === 'active' },
      ]),
    );
  }

  /** ST3: the newest distinct products of boards and delivered orders in the window. */
  async function learnt(userId: string): Promise<string[][]> {
    const since = new Date(clock.now().getTime() - LEARNING_WINDOW_DAYS * DAY_MS);
    const [boards, orders] = await Promise.all([
      ports.boardProducts(userId, since),
      ports.orderProducts(userId, since),
    ]);
    const ids = newestDistinct([...boards, ...orders]);
    if (ids.length === 0) return [];
    const styles = await ports.collectionStyles(ids);
    return ids.map((id) => styles.get(id) ?? []);
  }

  const labelled = (codes: readonly string[], list: readonly StyleTerm[]) =>
    codes.map((code) => ({ code, label: list.find((t) => t.code === code)?.label ?? code }));

  /** §5 on the answers (and what is learnt, when allowed), with labels. */
  async function score(answers: readonly QuizAnswer[] | null, learning: string[][] | null) {
    const [t, images] = await Promise.all([terms(), tagged((answers ?? []).map((a) => a.imageId))]);
    const profile = styleProfile({
      answers,
      images,
      learnt: learning,
      styles: t.styles.map((s) => s.code),
      rooms: t.rooms.map((r) => r.code),
    });
    return { styles: labelled(profile.styles, t.styles), rooms: labelled(profile.rooms, t.rooms) };
  }

  /** ST2: every answer on an image of the deck's pool (retired since or not). */
  async function checkAnswers(answers: readonly QuizAnswer[]) {
    const known = await tagged(answers.map((a) => a.imageId));
    if (answers.some((a) => !known.has(a.imageId))) {
      throw invalidQuiz('Some answers are not on the quiz’s images.');
    }
  }

  async function profileOf(userId: string) {
    const [row] = await db
      .select()
      .from(growthStyleProfiles)
      .where(eq(growthStyleProfiles.userId, userId));
    const learning = Boolean(row?.learningSince);
    const scored = await score(row?.answers ?? null, learning ? await learnt(userId) : null);
    return {
      ...scored,
      quizTakenAt: row?.quizTakenAt ?? null,
      learning,
      prefill: prefillOf(
        scored.styles.map((s) => s.label),
        scored.rooms.map((r) => r.label),
      ),
    };
  }

  async function lockImage(tx: Tx, id: string) {
    const [row] = await tx
      .select()
      .from(growthStyleImages)
      .where(eq(growthStyleImages.id, id))
      .for('update');
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such style image.');
    return row;
  }

  return {
    terms,
    allTerms,
    checkTags,

    /** Ops add, relabel, reorder or archive a style or room; archived ones tag nothing new. */
    async putTerm(
      kind: StyleTermKind,
      code: string,
      input: { label: string; status: StyleTermStatus; position: number },
      actor: StyleActor,
    ) {
      pool = null;
      return db.transaction(async (tx) => {
        const now = clock.now();
        const [row] = await tx
          .insert(growthStyleTerms)
          .values({ kind, code, ...input, createdBy: actor.userId, createdAt: now, updatedAt: now })
          .onConflictDoUpdate({
            target: [growthStyleTerms.kind, growthStyleTerms.code],
            set: { ...input, updatedAt: now },
          })
          .returning();
        await audit(
          tx,
          actor,
          'growth.style_term.saved',
          { type: 'style_term', id: `${kind}:${code}` },
          input,
        );
        return row!;
      });
    },

    /** Ops' list, newest first, with each image's URL when Media has it ready. */
    async images() {
      const rows = await db
        .select()
        .from(growthStyleImages)
        .orderBy(desc(growthStyleImages.createdAt), desc(growthStyleImages.id));
      const urls = new Map(
        (await ports.publicImages(rows.map((r) => r.mediaId))).map((i) => [i.id, i.url]),
      );
      return rows.map((r) => ({ ...r, url: urls.get(r.mediaId) ?? null }));
    },

    async addImage(input: StyleImageInput & { mediaId: string }, actor: StyleActor) {
      await checkTags([input.style], [input.room]);
      const [media] = await ports.publicImages([input.mediaId]);
      if (!media)
        throw new AppError('MEDIA_UNKNOWN', 422, 'Upload the photo as a catalogue image.');
      pool = null;
      return db.transaction(async (tx) => {
        const now = clock.now();
        const [row] = await tx
          .insert(growthStyleImages)
          .values({
            id: newId('sti'),
            ...input,
            status: 'active',
            createdBy: actor.userId,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing({ target: growthStyleImages.mediaId })
          .returning();
        if (!row)
          throw new AppError('STYLE_IMAGE_TAKEN', 409, 'This photo is already in the quiz.');
        await audit(
          tx,
          actor,
          'growth.style_image.added',
          { type: 'style_image', id: row.id },
          {
            style: row.style,
            room: row.room,
          },
        );
        return { ...row, url: media.url };
      });
    },

    /** Retag, re-describe, retire or restore an image (§3); its answers count as it is now. */
    async updateImage(
      id: string,
      input: StyleImageInput & { status: StyleImageStatus },
      actor: StyleActor,
    ) {
      if (input.status === 'active') await checkTags([input.style], [input.room]);
      pool = null;
      const row = await db.transaction(async (tx) => {
        await lockImage(tx, id);
        const [updated] = await tx
          .update(growthStyleImages)
          .set({ ...input, updatedAt: clock.now() })
          .where(eq(growthStyleImages.id, id))
          .returning();
        await audit(
          tx,
          actor,
          'growth.style_image.updated',
          { type: 'style_image', id },
          {
            style: input.style,
            room: input.room,
            status: input.status,
          },
        );
        return updated!;
      });
      const [media] = await ports.publicImages([row.mediaId]);
      return { ...row, url: media?.url ?? null };
    },

    /** §4: active, ready images of active styles and rooms; too few for a quiz is a 404. */
    async deck() {
      const p = await deckPool();
      // Chooses first and resolves only those; a photo Media has not made ready leaves the pool
      // and the deck is drawn again (each round drops at least one, so this ends).
      for (;;) {
        const chosen = deckOf(p.rows, p.styles, pick).map((id) => p.rows.find((r) => r.id === id)!);
        await resolveUrls(
          p.urls,
          chosen.map((r) => r.mediaId),
        );
        const unready = new Set(chosen.filter((r) => !p.urls.get(r.mediaId)).map((r) => r.id));
        if (unready.size > 0) {
          p.rows = p.rows.filter((r) => !unready.has(r.id));
          continue;
        }
        if (chosen.length < QUIZ_MIN_ANSWERS) {
          throw new AppError('QUIZ_UNAVAILABLE', 404, 'The style quiz is not available.');
        }
        return chosen.map((r) => ({ id: r.id, url: p.urls.get(r.mediaId)!, alt: r.alt }));
      }
    },

    /** A signed-out visitor's result; nothing is stored. */
    async preview(answers: readonly QuizAnswer[]) {
      await checkAnswers(answers);
      return score(answers, null);
    },

    profile: profileOf,

    /**
     * Takes a quiz taken signed in, or moves one in from the guest cookie (ST4): the same reference
     * again answers the profile as it is, a newer quiz replaces the account's, an older one is
     * dropped. Under the profile's row lock, so two tabs agree.
     */
    async saveQuiz(
      userId: string,
      input: { answers: QuizAnswer[]; takenAt: Date; clientRef: string | null },
      actor: StyleActor,
    ) {
      // M2: a little clock skew is now; a quiz taken signed in is stamped now, so it replaces.
      const takenAt = quizTakenAt(input.takenAt, clock.now(), input.clientRef);
      if (!takenAt) throw invalidQuiz('The quiz cannot be taken in the future.');
      await checkAnswers(input.answers);
      await db.transaction(async (tx) => {
        const now = clock.now();
        await tx
          .insert(growthStyleProfiles)
          .values({ userId, updatedAt: now })
          .onConflictDoNothing();
        const [row] = await tx
          .select()
          .from(growthStyleProfiles)
          .where(eq(growthStyleProfiles.userId, userId))
          .for('update');
        const merge = quizMerge(
          { takenAt: row!.quizTakenAt, ref: row!.quizRef },
          { takenAt, ref: input.clientRef },
        );
        if (merge !== 'replace') return;
        await tx
          .update(growthStyleProfiles)
          .set({
            answers: input.answers,
            quizTakenAt: takenAt,
            quizRef: input.clientRef,
            updatedAt: now,
          })
          .where(eq(growthStyleProfiles.userId, userId));
        // ST7: counts only.
        await audit(
          tx,
          actor,
          'growth.style.quiz_saved',
          { type: 'style_profile', id: userId },
          {
            answers: input.answers.length,
            moved: input.clientRef !== null,
          },
        );
      });
      return profileOf(userId);
    },

    /**
     * ST7: the answers and learning go; the row keeps only `consent_at`, so a consent event older
     * than the newest one applied still changes nothing after the delete.
     */
    async remove(userId: string, actor: StyleActor) {
      await db.transaction(async (tx) => {
        const gone = await tx
          .update(growthStyleProfiles)
          .set({
            answers: null,
            quizTakenAt: null,
            quizRef: null,
            learningSince: null,
            updatedAt: clock.now(),
          })
          .where(
            and(
              eq(growthStyleProfiles.userId, userId),
              or(
                isNotNull(growthStyleProfiles.answers),
                isNotNull(growthStyleProfiles.learningSince),
              ),
            ),
          )
          .returning({ userId: growthStyleProfiles.userId });
        if (gone.length > 0) {
          await audit(tx, actor, 'growth.style.deleted', { type: 'style_profile', id: userId }, {});
        }
      });
    },

    /**
     * ST3: Identity's `personalisation` consent mirrored as `learning_since`, in the consumer's
     * transaction (applied once per event). Events may arrive out of order: the row keeps the
     * newest one's time (`consent_at`) and older ones change nothing, so a withdrawal that arrives
     * first still wins. Given again while given, it keeps its first date. Audited on a change only.
     */
    async handleEvent(event: KnownEvent, tx?: Tx) {
      if (event.type !== 'identity.consent.recorded.v1') return;
      if (event.data.purpose !== 'personalisation') return;
      const { userId, granted } = event.data;
      const at = new Date(event.occurredAt);
      const work = async (t: Tx) => {
        const now = clock.now();
        await t
          .insert(growthStyleProfiles)
          .values({ userId, consentAt: at, updatedAt: now })
          .onConflictDoNothing();
        const [row] = await t
          .select()
          .from(growthStyleProfiles)
          .where(eq(growthStyleProfiles.userId, userId))
          .for('update');
        if (row!.consentAt && at < row!.consentAt) return;
        await t
          .update(growthStyleProfiles)
          .set({
            learningSince: granted ? (row!.learningSince ?? now) : null,
            consentAt: at,
            updatedAt: now,
          })
          .where(eq(growthStyleProfiles.userId, userId));
        if (Boolean(row!.learningSince) === granted) return;
        await audit(
          t,
          null,
          granted ? 'growth.style.learning_started' : 'growth.style.learning_stopped',
          { type: 'style_profile', id: userId },
          {},
        );
      };
      if (tx) await work(tx);
      else await db.transaction(work);
    },
  };
}

export type StyleProfiles = ReturnType<typeof createStyleProfiles>;
