// Drafting checks that read other modules (the register's `DraftCheck`, adaptability.md §3.1):
// a rule's notification names a published message template; a rule sets only custom fields its
// author may write; an endpoint's host is on the allow-list when the list is not empty.
import { checkWebhookUrl } from './webhook-signing';
import { isCoreField, type AutomationBody, type WebhookEndpointBody } from './kinds';
import { hostAllowed } from './settings';

export interface AutomationDraftReads {
  /** Whether a platform message template is published under the key. */
  templatePublished(key: string): Promise<boolean>;
  /** A custom field's staff write permissions, or null when none is in force. */
  fieldWriters(key: string): readonly string[] | null;
}

export async function automationDraftProblems(
  body: AutomationBody,
  author: { permissions: readonly string[] },
  reads: AutomationDraftReads,
): Promise<string[]> {
  const problems: string[] = [];
  const templateKeys = [
    ...new Set(body.then.flatMap((a) => (a.type === 'notify' ? [a.template] : []))),
  ];
  for (const key of templateKeys) {
    if (!(await reads.templatePublished(key))) {
      problems.push(`${key} is not a published message template`);
    }
  }
  for (const a of body.then) {
    if (a.type !== 'set_field' || isCoreField(a.field)) continue;
    const writers = reads.fieldWriters(a.field);
    if (writers && !writers.some((p) => author.permissions.includes(p))) {
      problems.push(`you cannot write ${a.field}, so a rule of yours cannot either`);
    }
  }
  return problems;
}

export function endpointDraftProblems(
  body: WebhookEndpointBody,
  allowedHosts: readonly string[],
): string[] {
  const checked = checkWebhookUrl(body.url);
  if (!checked.ok) return [];
  return hostAllowed(allowedHosts, checked.url.hostname)
    ? []
    : [`url: ${checked.url.hostname} is not on automations.webhooks.allowed_hosts`];
}
