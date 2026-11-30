// Secrets Manager helpers for the AWS tools task (scripts/provision-*.ts). Every secret holds a
// JSON object; writes merge into it so keys added by hand or by Terraform are kept.
import {
  GetSecretValueCommand,
  PutSecretValueCommand,
  ResourceNotFoundException,
  SecretsManagerClient,
} from '@aws-sdk/client-secrets-manager';

const sm = new SecretsManagerClient({});

export const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

/** Service name to its secret ARN, from a JSON env var the tools task definition sets. */
export const secretMap = (name: string): Record<string, string> =>
  JSON.parse(required(name)) as Record<string, string>;

/** Names given on the command line (all of `known` when none), refusing unknown ones. */
export function selected(known: readonly string[]): string[] {
  const wanted = process.argv.slice(2);
  const unknown = wanted.filter((name) => !known.includes(name));
  if (unknown.length) throw new Error(`Unknown: ${unknown.join(', ')}`);
  return wanted.length ? wanted : [...known];
}

export async function readSecret(secretId: string): Promise<Record<string, string>> {
  try {
    const { SecretString } = await sm.send(new GetSecretValueCommand({ SecretId: secretId }));
    return SecretString ? (JSON.parse(SecretString) as Record<string, string>) : {};
  } catch (error) {
    // A secret Terraform created without seeding a value has no version yet.
    if (error instanceof ResourceNotFoundException) return {};
    throw error;
  }
}

export async function writeSecret(secretId: string, value: Record<string, string>): Promise<void> {
  await sm.send(
    new PutSecretValueCommand({ SecretId: secretId, SecretString: JSON.stringify(value) }),
  );
}

export async function mergeSecret(secretId: string, patch: Record<string, string>): Promise<void> {
  await writeSecret(secretId, { ...(await readSecret(secretId)), ...patch });
}
