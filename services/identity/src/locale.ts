// A person's language (R3-02, docs/design/i18n.md §5): English, Hindi or Kannada, chosen with the
// language switch on web or Pro, and since R3-34 any language a deployment adds at runtime
// (`ta-IN`, docs/design/adaptability.md §9; one of the fixed known languages, `isPersonLocale`).
// Their apps open in it after sign-in and Comms writes to them in it when that language's template
// is published. Stored as a tag (`users.locale`, default `en-IN`); a change is audited.
import { writeAudit } from '@platform/db-kit';
import { isPersonLocale, PERSON_LOCALES } from '@platform/contracts/locales';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { users } from './db/schema';

export { isPersonLocale, PERSON_LOCALES };

export function createLocaleService({ db, clock }: { db: Db; clock: Clock }) {
  return {
    /** Sets the person's language; the same language again changes and audits nothing. */
    /** `locale` is a known language's tag (`isPersonLocale`), checked by the route. */
    async set(userId: string, locale: string, requestId?: string): Promise<string> {
      await db.transaction(async (tx) => {
        const [user] = await tx
          .select({ locale: users.locale })
          .from(users)
          .where(eq(users.id, userId))
          .for('update');
        if (!user) throw new AppError('NOT_FOUND', 404, 'User not found.');
        if (user.locale === locale) return;
        await tx.update(users).set({ locale, updatedAt: clock.now() }).where(eq(users.id, userId));
        await writeAudit(
          tx,
          {
            actor: { type: 'user', id: userId },
            action: 'user.locale_changed',
            aggregate: { type: 'user', id: userId },
            before: { locale: user.locale },
            after: { locale },
            ...(requestId ? { requestId } : {}),
          },
          clock,
        );
      });
      return locale;
    },
  };
}

export type LocaleService = ReturnType<typeof createLocaleService>;
