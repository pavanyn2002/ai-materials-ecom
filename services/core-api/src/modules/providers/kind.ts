// The `provider_instance` definition kind (docs/design/adaptability.md §8, D-ADAPT-3, D-ADAPT-14):
// which adapter a kind of work uses, its non-secret settings and the Secrets Manager names of its
// credentials. Always two people; activation also needs a passed test (the guard in service.ts).
// Environment-specific: a configuration package (R3-36) leaves it out unless asked. Pure.
import {
  INSTANCE_KEY,
  PROVIDER_KINDS,
  ProviderInstanceBody,
  REMOTE_ADAPTERS,
  secretProblems,
  type AdapterRegistry,
} from '@platform/kernel/providers';
import { defineItemKind } from '../customise';

export const PROVIDER_INSTANCE_KIND = 'provider_instance';

const issueText = (issue: { path: PropertyKey[]; message: string }) =>
  `config.${issue.path.map(String).join('.')}: ${issue.message}`;

/**
 * A5 and §8: what a body names that this release does not offer, and anything that is or looks
 * like a secret. `key`, when known, must be `<body.kind>:<name>` and the secrets live under it.
 */
export function instanceProblems(
  body: ProviderInstanceBody,
  key: string | undefined,
  adapters: AdapterRegistry,
): string[] {
  const problems: string[] = [];
  const name = key === undefined ? undefined : INSTANCE_KEY.exec(key)?.[2];
  if (key !== undefined && (!name || !key.startsWith(`${body.kind}:`))) {
    problems.push(`the key is <kind>:<name> with the body's kind: ${body.kind}:<name>`);
  }
  // The environment's default provider takes its webhooks at its adapter's name: an instance of
  // that name would take them over, and the default's in-flight work would hear nothing more.
  const adapterNames = [
    ...adapters.ofKind(body.kind).map((a) => a.name),
    ...(REMOTE_ADAPTERS[body.kind] ?? []),
  ];
  if (name !== undefined && adapterNames.includes(name)) {
    problems.push(`the name "${name}" is an adapter's, whose webhooks the default takes`);
  }
  for (const field of ['secretRef', 'webhookSecretRef'] as const) {
    const ref = body[field];
    if (!ref) continue;
    const [, , kind, owner] = ref.split('/');
    if (kind !== body.kind || (name !== undefined && owner !== name)) {
      problems.push(`${field} is not under <env>/providers/${body.kind}/${name ?? '<name>'}`);
    }
  }
  problems.push(...secretProblems(body.config));
  if (PROVIDER_KINDS[body.kind] !== 'core-api') {
    if (!(REMOTE_ADAPTERS[body.kind] ?? []).includes(body.adapter)) {
      problems.push(`${body.kind} has no adapter "${body.adapter}" in this release`);
    }
    return problems;
  }
  const adapter = adapters.get(body.kind, body.adapter);
  if (!adapter) {
    problems.push(`${body.kind} has no adapter "${body.adapter}" in this release`);
    return problems;
  }
  const config = adapter.configSchema.safeParse(body.config);
  if (!config.success) problems.push(...config.error.issues.map(issueText));
  if (adapter.secretNames.length > 0 && !body.secretRef) {
    problems.push(`secretRef: ${adapter.label} reads ${adapter.secretNames.join(', ')}`);
  }
  if (adapter.webhooks && !body.secretRef && !body.webhookSecretRef) {
    problems.push(`webhookSecretRef: ${adapter.label} takes signed webhooks`);
  }
  return problems;
}

/** The kind over this release's adapters (core-api's own, and other services' by name). */
export const providerInstanceKind = (adapters: AdapterRegistry) =>
  defineItemKind({
    kind: PROVIDER_INSTANCE_KIND,
    label: 'Provider instance',
    help: 'Which provider a kind of work uses: its settings and the names of its secrets.',
    schema: ProviderInstanceBody,
    permission: 'providers:manage',
    keyPattern: INSTANCE_KEY,
    // D-ADAPT-3: external reach and money; always a second person.
    twoPerson: () => true,
    validate: (body, ctx) => instanceProblems(body, ctx.key, adapters),
    // §10.1 (D-ADAPT-14): an instance's account, settings and secret names are this
    // deployment's; a package leaves it out unless asked, and imported it stays a draft.
    packaging: { environmentSpecific: () => true },
  });

export type ProviderInstanceKind = ReturnType<typeof providerInstanceKind>;
