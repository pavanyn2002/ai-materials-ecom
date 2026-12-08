// Event-driven notifications (design §4.1): inside the consumer's transaction, each routed event
// becomes one notification per recipient and one queued delivery per allowed channel. Sending
// happens in the dispatcher, so a slow provider never holds up the event queue. Each person gets
// the template in their language when it is published (R3-02, docs/design/i18n.md §5); the
// notification names that template, so the dispatcher and the provider registration follow it.
import { MessageContent, type AppDomains, type KnownEvent } from '@platform/contracts';
import { DEFAULT_LOCALE, parseLanguageCode } from '@platform/contracts/locales';
import { AppError, newId, type Clock, type Edition } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import { validateVariables } from '@platform/templating';
import { channelDeliveries, notifications, type ChannelKind } from './db/schema';
import { channelsOff } from './preferences';
import { quietUntil, releaseAt } from './quiet-hours';
import { currentTemplate, templateIn } from './read-model';
import { subscriptionsOf } from './push';
import { linkAppOf } from './in-app';
import { pushAppOf } from './push-devices';
import { approvedRegistration } from './registrations';
import { isList, type Recipient, type RecipientResolver } from './recipients';
import { routesFor, variablesFor } from './routing';
import { textNow, type LiveText } from './brand';
import { shippedCommsSettings, type CommsSettings } from './settings';

/** The channels that reach a phone; `comms.phone.channel_order` ranks them. */
const PHONE_CHANNELS: readonly ChannelKind[] = ['sms', 'whatsapp'];

export interface NotifierDeps {
  clock: Clock;
  /** The product's name for `{{brand.name}}`, read at each send (R2-75). */
  brandName: LiveText;
  resolver: RecipientResolver;
  /** Channels with a configured provider; others are skipped. */
  channels: ChannelKind[];
  /** This environment's app domains, for deep links. */
  domains: AppDomains;
  /**
   * Phone channels whose provider takes only registered templates, by provider name: they are
   * queued only when the template's current version is approved there (messaging.md M1). Read at
   * each event: with provider instances (adaptability.md §8) the name of the one taking new
   * messages, none while that one takes messages without registration.
   */
  registered?: Partial<Record<ChannelKind, string | undefined>>;
  /** `comms.phone.channel_order` on core-api's register (configuration.md S3). */
  settings?: CommsSettings | undefined;
  /**
   * A language's template that cannot be sent (its variables or content invalid): its readers get
   * English, and this says so. Defaults to nothing.
   */
  onLanguageFailed?: ((templateKey: string, error: unknown) => void) | undefined;
  /** The edition (editions.md): a link into another app only where it has the page. */
  edition?: Edition | undefined;
}

export function createNotifier(deps: NotifierDeps) {
  const { clock } = deps;

  /** Everyone the event's routes name, from Identity: a network call, so outside any transaction. */
  async function recipientsOf(event: KnownEvent): Promise<Recipient[]> {
    const refs = [
      ...new Set(
        routesFor(event, deps.domains).flatMap((route) =>
          route.recipients.filter((ref) => !isList(ref)),
        ),
      ),
    ];
    return refs.length === 0 ? [] : deps.resolver.resolve(refs);
  }

  return {
    recipientsOf,

    /**
     * Returns how many notifications the event created (duplicates create none). `recipients`
     * comes from `recipientsOf`, called before the transaction; without it they are looked up here.
     */
    async handle(tx: Tx, event: KnownEvent, recipients?: Recipient[]): Promise<number> {
      const resolved = recipients ?? (await recipientsOf(event));
      // Phone channels are alternatives, not copies: the first of this order the person can get.
      const phoneOrder = await (deps.settings ?? shippedCommsSettings).list<ChannelKind>(
        'comms.phone.channel_order',
      );
      let created = 0;
      for (const route of routesFor(event, deps.domains)) {
        const template = await currentTemplate(tx, route.templateKey);
        if (!template) {
          // Thrown, so the event is retried and ends in the dead-letter queue if never published.
          throw new AppError('TEMPLATE_NOT_FOUND', 404, `No published "${route.templateKey}".`);
        }
        const variables = { ...route.variables, brand: { name: textNow(deps.brandName) } };
        /** The template in one language, its content and the channels its registration blocks. */
        const prepare = async (chosen: NonNullable<typeof template>) => {
          // The read model holds platform templates only; validators are cached by schema content.
          const check = validateVariables(chosen.variablesSchema, variables, { trust: 'trusted' });
          if (!check.ok) {
            throw new AppError('VARIABLES_INVALID', 422, `Variables for ${chosen.templateKey}.`, {
              errors: check.errors,
            });
          }
          const unregistered = new Set<ChannelKind>();
          for (const [channel, provider] of Object.entries(deps.registered ?? {})) {
            if (!provider) continue;
            const key = {
              templateKey: chosen.templateKey,
              version: chosen.version,
              channel,
              provider,
            };
            if (!(await approvedRegistration(tx, key))) unregistered.add(channel as ChannelKind);
          }
          return { template: chosen, content: MessageContent.parse(chosen.content), unregistered };
        };
        const english = await prepare(template);
        // A language that cannot be prepared maps to English: one broken translation never holds up
        // the event for its other readers (it would otherwise be retried and dead-lettered).
        const languages = new Map<string, Awaited<ReturnType<typeof prepare>>>();
        /** Each language's choice, worked out once per route rather than once per reader. */
        const picked = new Map<string, Promise<Awaited<ReturnType<typeof prepare>>>>();
        const inLanguage = (locale: string | null | undefined) => {
          const language = parseLanguageCode(locale) ?? DEFAULT_LOCALE;
          if (language === DEFAULT_LOCALE) return Promise.resolve(english);
          let found = picked.get(language);
          if (!found) {
            found = pickLanguage(language);
            picked.set(language, found);
          }
          return found;
        };
        const pickLanguage = async (locale: string) => {
          const chosen = await templateIn(tx, route.templateKey, locale);
          if (!chosen || chosen.templateKey === template.templateKey) return english;
          let prepared = languages.get(chosen.templateKey);
          if (!prepared) {
            try {
              prepared = await prepare(chosen);
            } catch (error) {
              // Only the template's own faults; a database error still aborts the transaction.
              if (
                !(error instanceof AppError) &&
                !(error instanceof Error && error.name === 'ZodError')
              ) {
                throw error;
              }
              deps.onLanguageFailed?.(chosen.templateKey, error);
              prepared = english;
            }
            languages.set(chosen.templateKey, prepared);
          }
          if (prepared === english) return english;
          // Until the provider approves the language's text on a channel English is approved on
          // (M1), the person gets English rather than lose that channel (i18n.md §9 Q6).
          const behind = [...prepared.unregistered].some(
            (channel) => english.content.channels[channel] && !english.unregistered.has(channel),
          );
          return behind ? english : prepared;
        };
        // Organisations become their owners, so preferences apply per person.
        const people = resolved.filter((p) => route.recipients.includes(p.ref));
        const targets = [
          ...new Set(people.flatMap((p) => (p.userId ? [p.userId] : []))),
          ...route.recipients.filter(isList),
        ];
        for (const ref of targets) {
          const userId = isList(ref) ? null : ref;
          const {
            template: picked,
            content,
            unregistered,
          } = await inLanguage(userId ? people.find((p) => p.userId === userId)?.locale : null);
          // The link by who reads it: a vendor's team opens its hires and purchases in Pro.
          const variables = variablesFor(
            route,
            userId ? people.find((p) => p.userId === userId)?.orgKinds : null,
            deps.edition,
          );
          const off = userId ? await channelsOff(tx, userId, content.category) : new Set();
          // Push goes only to someone with a device for the app the link opens (pwa.md A2).
          const pushApp = pushAppOf(variables['link'], deps.domains);
          const browsers = userId ? (await subscriptionsOf(tx, userId, pushApp)).length : 0;
          const usable = (Object.keys(content.channels) as ChannelKind[]).filter(
            (channel) =>
              deps.channels.includes(channel) &&
              !unregistered.has(channel) &&
              (channel !== 'push' || browsers > 0) &&
              // Staff lists are email addresses.
              (userId !== null || channel === 'email'),
          );
          const chosen = usable.filter((channel) => !off.has(channel));
          // N2: a money message the person's choices would silence goes on its own channels.
          const allowed =
            chosen.length === 0 && content.category === 'transactional' ? usable : chosen;
          // Phone channels are alternatives, not copies: SMS, or WhatsApp when SMS is off.
          const phone = phoneOrder.find((channel) => allowed.includes(channel));
          const channels = allowed.filter(
            (channel) => !PHONE_CHANNELS.includes(channel) || channel === phone,
          );
          const now = clock.now();
          const id = newId('ntf');
          const [inserted] = await tx
            .insert(notifications)
            .values({
              id,
              recipientUserId: userId,
              recipientRef: ref,
              category: content.category,
              templateKey: picked.templateKey,
              templateVersion: picked.version,
              payload: variables,
              dedupeKey: `${event.id}:${route.templateKey}:${ref}`,
              sourceEventId: event.id,
              status: channels.length ? 'created' : 'suppressed',
              // Which app's inbox lists it (TP-17), kept after the variables are purged.
              app: linkAppOf(variables['link'], deps.domains),
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing()
            .returning({ id: notifications.id });
          if (!inserted) continue;
          created += 1;
          if (channels.length === 0) continue;
          // N4: lifecycle and marketing due at night wait for the morning.
          const heldUntil = quietUntil(now, content.category);
          await tx.insert(channelDeliveries).values(
            channels.map((channel) => {
              const deliveryId = newId('dlv');
              return {
                id: deliveryId,
                notificationId: id,
                channel,
                provider: 'pending',
                addressHash: '',
                status: 'queued' as const,
                nextAttemptAt: heldUntil ? releaseAt(heldUntil, deliveryId) : now,
                createdAt: now,
                updatedAt: now,
              };
            }),
          );
        }
      }
      return created;
    },
  };
}

export type Notifier = ReturnType<typeof createNotifier>;
