// Automations' settings (docs/design/adaptability.md §6.3, D-ADAPT-11): the budgets, within hard
// bounds, and the webhook host allow-list. Pure.
import { defineSetting, int, listOf, text } from '../settings';
import { MAX_RULE_RUNS_PER_HOUR } from './kinds';

const common = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'customise:manage',
  scopes: ['default'],
  public: false,
} as const;

/** The deployment's budget: every rule's runs together in an hour. */
export const RUNS_PER_HOUR = defineSetting({
  ...common,
  key: 'automations.budget.runs_per_hour',
  type: int({ min: 1, max: 20_000 }),
  unit: 'count',
  default: 2_000,
  group: 'Customise › Automations',
  label: 'Automation runs an hour, all rules',
  help: 'Runs past this in an hour are logged as over budget and do nothing.',
});

/** A rule's budget unless the rule says less. */
export const RULE_RUNS_PER_HOUR = defineSetting({
  ...common,
  key: 'automations.budget.rule_runs_per_hour',
  type: int({ min: 1, max: MAX_RULE_RUNS_PER_HOUR }),
  unit: 'count',
  default: 100,
  group: 'Customise › Automations',
  label: 'Runs an hour, each rule',
  help: 'A rule’s runs past this in an hour are logged as over budget and do nothing; a rule may set a lower number.',
});

/** A host name, or `*.` and a domain for its subdomains. */
const HOST =
  '^(\\*\\.)?[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$';

/**
 * Where automations' webhooks may go (§6.3, Q7). The owner's input: empty means any public https
 * host that passes the SSRF checks (W1: no private, local or link-local address after DNS
 * resolution, pinned); a list narrows it to those hosts. External reach: two people.
 */
export const WEBHOOK_ALLOWED_HOSTS = defineSetting({
  ...common,
  approval: 'two',
  key: 'automations.webhooks.allowed_hosts',
  type: listOf(text(253, HOST), 50),
  unit: 'text',
  default: [] as string[],
  group: 'Customise › Automations',
  label: 'Webhook hosts allowed',
  help: 'Host names automations may call, such as hooks.example.com or *.example.com. Empty: any public https host. Private and local addresses are always refused.',
});

export const automationSettings = [RUNS_PER_HOUR, RULE_RUNS_PER_HOUR, WEBHOOK_ALLOWED_HOSTS];

/** Whether a host is on the allow-list; an empty list allows every (public) host. */
export function hostAllowed(allowed: readonly string[], host: string): boolean {
  if (allowed.length === 0) return true;
  const name = host.toLowerCase().replace(/\.$/, '');
  return allowed.some((entry) =>
    entry.startsWith('*.') ? name.endsWith(entry.slice(1)) : name === entry,
  );
}
