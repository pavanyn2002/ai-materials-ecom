// What `pnpm kit:check` finds (FE-10, docs/design/company-kit.md §4): an error stops `kit:apply`;
// a warning is printed and the kit still applies. `--production` turns the warnings that would ship
// a placeholder or a stand-in to customers into errors.

export type FindingLevel = 'error' | 'warning';

export interface Finding {
  level: FindingLevel;
  /** The kit's file the finding is about, relative to the kit folder (`brand.json`, `logos/…`). */
  file: string;
  message: string;
}

export interface CheckOptions {
  /** Checked for a production deployment: placeholders and stand-ins are errors. */
  production: boolean;
}

export const error = (file: string, message: string): Finding => ({
  level: 'error',
  file,
  message,
});

export const warning = (file: string, message: string): Finding => ({
  level: 'warning',
  file,
  message,
});

/** An error for production, a warning otherwise: what may only ship once it is real. */
export const forProduction = (options: CheckOptions, file: string, message: string): Finding =>
  options.production ? error(file, message) : warning(file, message);

export const hasErrors = (findings: readonly Finding[]): boolean =>
  findings.some((f) => f.level === 'error');

/** One line per finding, errors first, in the order found. */
export function findingLines(findings: readonly Finding[]): string[] {
  const ordered = [
    ...findings.filter((f) => f.level === 'error'),
    ...findings.filter((f) => f.level === 'warning'),
  ];
  return ordered.map(
    (f) => `${f.level === 'error' ? 'ERROR  ' : 'warning'} ${f.file}: ${f.message}`,
  );
}
