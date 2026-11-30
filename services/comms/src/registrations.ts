// Provider template registrations (docs/design/messaging.md §2, §3, M1, M2): Ops submits a
// template's current version for SMS or WhatsApp, the provider decides, and phone messages go
// out only on an approved registration. Registrations are each provider's own (DLT template ids
// and Meta's templates belong to one provider account), so a provider instance (adaptability.md
// §8, R3-33) has its own under its name: Ops registers a template at an instance before switching
// to it, and until approved there a registered-only channel is skipped as before (M1).
import { MessageContent } from '@platform/contracts';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { renderExpressions, toPositional } from '@platform/templating';
import { and, asc, desc, eq } from 'drizzle-orm';
import { providerTemplates, type RegistrationStatus } from './db/schema';
import type { MessagingProvider, PhoneChannel } from './providers';
import { currentTemplate } from './read-model';
import { environmentSource, type SenderSource } from './senders';

export type Registration = typeof providerTemplates.$inferSelect;

/** The approved registration for a template version on a channel and provider, if any (M1). */
export async function approvedRegistration(
  db: Db | Tx,
  key: { templateKey: string; version: number; channel: string; provider: string },
): Promise<Registration | undefined> {
  const [row] = await db
    .select()
    .from(providerTemplates)
    .where(
      and(
        eq(providerTemplates.templateKey, key.templateKey),
        eq(providerTemplates.templateVersion, key.version),
        eq(providerTemplates.channel, key.channel as PhoneChannel),
        eq(providerTemplates.provider, key.provider),
        eq(providerTemplates.status, 'approved'),
      ),
    );
  return row;
}

/** What a registered message carries: the provider's ref and each placeholder's value (M2). */
export const registeredParts = (
  registration: Registration,
  variables: Record<string, unknown>,
) => ({
  providerTemplateRef: registration.providerRef,
  parameters: renderExpressions(registration.expressions, variables),
});

export function createRegistrations(deps: {
  db: Db;
  clock: Clock;
  providers: Partial<Record<PhoneChannel, MessagingProvider>>;
  /** The senders in force (§8); unset: the providers above alone. */
  senders?: SenderSource | undefined;
}) {
  const { db, clock } = deps;
  const senders = deps.senders ?? environmentSource({}, deps.providers);

  async function decide(row: Registration, status: RegistrationStatus, reason?: string) {
    if (row.status === status) return false;
    await db
      .update(providerTemplates)
      .set({ status, reason: reason ?? null, updatedAt: clock.now() })
      .where(eq(providerTemplates.id, row.id));
    return true;
  }

  return {
    list: () =>
      db
        .select()
        .from(providerTemplates)
        .orderBy(asc(providerTemplates.templateKey), desc(providerTemplates.templateVersion)),

    /**
     * Submits the template's current version for one phone channel (§3), at the named provider
     * (an instance in force, §8) or the one taking new messages now.
     */
    async submit(
      templateKey: string,
      channel: PhoneChannel,
      submittedBy: string,
      providerName?: string,
    ) {
      const provider = providerName
        ? senders.named(channel, providerName)
        : senders.messaging(channel);
      if (providerName && !provider) {
        throw new AppError('PROVIDER_NOT_FOUND', 404, `No ${channel} provider "${providerName}".`);
      }
      if (!provider?.requiresRegisteredTemplate) {
        throw new AppError(
          'NOT_NEEDED',
          422,
          `The ${channel} provider takes messages without registration.`,
        );
      }
      const template = await currentTemplate(db, templateKey);
      if (!template)
        throw new AppError('TEMPLATE_NOT_FOUND', 404, `No published "${templateKey}".`);
      const content = MessageContent.parse(template.content);
      const source = content.channels[channel]?.body;
      if (!source)
        throw new AppError('CHANNEL_MISSING', 422, `"${templateKey}" has no ${channel} text.`);
      let positional;
      try {
        positional = toPositional(source, channel === 'whatsapp' ? 'whatsapp' : 'dlt');
      } catch (error) {
        throw new AppError('TEMPLATE_NOT_SUBMITTABLE', 422, (error as Error).message);
      }
      const [existing] = await db
        .select()
        .from(providerTemplates)
        .where(
          and(
            eq(providerTemplates.templateKey, templateKey),
            eq(providerTemplates.channel, channel),
            eq(providerTemplates.templateVersion, template.version),
            eq(providerTemplates.provider, provider.name),
          ),
        );
      if (existing) {
        const message = `Version ${template.version} is already ${existing.status}; publish a new version to resubmit.`;
        throw new AppError('ALREADY_SUBMITTED', 409, message);
      }
      const { providerRef } = await provider.submitTemplate({
        channel,
        name: `${templateKey.replace(/\W/g, '_')}_v${template.version}`,
        body: positional.body,
        category: content.category,
      });
      const now = clock.now();
      const [row] = await db
        .insert(providerTemplates)
        .values({
          id: newId('ptp'),
          templateKey,
          channel,
          templateVersion: template.version,
          provider: provider.name,
          providerRef,
          body: positional.body,
          expressions: positional.expressions,
          status: 'submitted',
          submittedBy,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      return row as Registration;
    },

    /** Asks the provider about every pending registration; returns how many it decided. */
    async refresh(): Promise<number> {
      const pending = await db
        .select()
        .from(providerTemplates)
        .where(eq(providerTemplates.status, 'submitted'));
      let decided = 0;
      for (const row of pending) {
        const provider = senders.all().find((p) => p.name === row.provider);
        if (!provider) continue;
        const answer = await provider.templateStatus(row.providerRef);
        if (answer.status !== 'submitted' && (await decide(row, answer.status, answer.reason))) {
          decided += 1;
        }
      }
      return decided;
    },

    /** A decision the provider posted to the webhook. */
    async applyDecision(
      provider: string,
      providerRef: string,
      status: 'approved' | 'rejected',
      reason?: string,
    ) {
      const [row] = await db
        .select()
        .from(providerTemplates)
        .where(
          and(
            eq(providerTemplates.provider, provider),
            eq(providerTemplates.providerRef, providerRef),
          ),
        );
      return row ? decide(row, status, reason) : false;
    },
  };
}

export type Registrations = ReturnType<typeof createRegistrations>;
