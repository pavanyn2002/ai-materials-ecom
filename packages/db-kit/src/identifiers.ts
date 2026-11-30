const IDENTIFIER = /^[a-z][a-z0-9_]{0,40}$/;

/** Schema and service names go into DDL, so only plain lowercase identifiers are allowed. */
export function assertIdentifier(kind: string, value: string): void {
  if (!IDENTIFIER.test(value)) {
    throw new Error(`Invalid ${kind} name "${value}": use lowercase letters, digits and _`);
  }
}
