// `pnpm kit:check` and `pnpm kit:apply` (FE-10, docs/design/company-kit.md §5): the work, with
// every file, process and network call taken from `KitIo`, so tests run it in memory and
// scripts/kit.ts wires it to the real tree. Staff tokens come from KIT_TOKEN, never argv.
//
//   pnpm kit:check [--kit company-kit] [--production]
//   pnpm kit:apply [--kit company-kit] [--production] [--dry-run] [--api https://api.…]
import { buildPlan, companySetup, type CompanySetup } from './apply';
import { BRAND_SOURCE_PATH } from './brand-source';
import { findingLines } from './findings';
import { checkKit, type KitFiles } from './kit';
import { KIT_DIR } from './layout';

export const EXIT = { ok: 0, findings: 1, usage: 2, failed: 3 } as const;

export interface KitIo {
  /** Paths are relative to the repository's root, with forward slashes. */
  readText(path: string): string | null;
  readBytes(path: string): Uint8Array | null;
  folderExists(path: string): boolean;
  writeText(path: string, text: string): void;
  writeBytes(path: string, bytes: Uint8Array): void;
  /** Runs a command at the repository's root; resolves to its exit code. */
  run(command: string, args: readonly string[]): Promise<number>;
  /** Sends the setup to a running deployment; resolves to the lines to print. */
  applyOnline?: (setup: CompanySetup, api: string, token: string) => Promise<string[]>;
  env: Readonly<Record<string, string | undefined>>;
  now(): Date;
  out(line: string): void;
  err(line: string): void;
}

export interface KitOptions {
  command: 'check' | 'apply';
  kit: string;
  production: boolean;
  dryRun: boolean;
  api: string | null;
}

export class UsageError extends Error {}

const takesValue = (argv: readonly string[], i: number, flag: string): string => {
  const value = argv[i + 1];
  if (!value || value.startsWith('--')) throw new UsageError(`${flag} needs a value`);
  return value;
};

export function parseKitArgs(argv: readonly string[]): KitOptions {
  const [command, ...rest] = argv;
  if (command !== 'check' && command !== 'apply') {
    throw new UsageError(
      'usage: kit check|apply [--kit dir] [--production] [--dry-run] [--api url]',
    );
  }
  const options: KitOptions = {
    command,
    kit: KIT_DIR,
    production: false,
    dryRun: false,
    api: null,
  };
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    if (flag === '--production') options.production = true;
    else if (flag === '--dry-run' && command === 'apply') options.dryRun = true;
    else if (flag === '--kit') options.kit = takesValue(rest, i++, flag).replace(/\/+$/, '');
    else if (flag === '--api' && command === 'apply') {
      const api = takesValue(rest, i++, flag);
      if (!/^https?:\/\/[^\s/]+/.test(api)) throw new UsageError('--api takes the API address');
      options.api = api.replace(/\/+$/, '');
    } else throw new UsageError(`unknown option ${flag ?? ''}`);
  }
  return options;
}

const kitFiles = (io: KitIo, dir: string): KitFiles => ({
  text: (file) => io.readText(`${dir}/${file}`),
  bytes: (file) => io.readBytes(`${dir}/${file}`),
});

async function build(io: KitIo, plan: ReturnType<typeof buildPlan>, dryRun: boolean) {
  for (const write of plan.writes) {
    io.out(`${dryRun ? 'would write' : 'writes'} ${write.path}`);
    if (dryRun) continue;
    if (write.text !== undefined) io.writeText(write.path, write.text);
    else io.writeBytes(write.path, write.bytes);
  }
  for (const target of plan.skipped) io.out(`skips ${target}: this product has no such app`);
  if (dryRun) return EXIT.ok;
  const steps: [string, string[]][] = [
    ['pnpm', ['exec', 'prettier', '--write', BRAND_SOURCE_PATH]],
    ['pnpm', ['tokens:build']],
  ];
  for (const [command, args] of steps) {
    const code = await io.run(command, args);
    if (code !== 0) {
      io.err(`${command} ${args.join(' ')} failed (${code})`);
      return EXIT.failed;
    }
  }
  return EXIT.ok;
}

async function online(io: KitIo, setup: CompanySetup, options: KitOptions): Promise<number> {
  if (!options.api) {
    io.out('The brand is built. To import the configuration and create the cities and service');
    io.out('lines on a running deployment, apply again with --api and a staff token in KIT_TOKEN.');
    return EXIT.ok;
  }
  const token = io.env.KIT_TOKEN;
  if (!token) {
    io.err('KIT_TOKEN is not set: a staff session with config:manage and cities:manage');
    return EXIT.usage;
  }
  if (options.dryRun) {
    io.out(
      `would send ${setup.package?.items.length ?? 0} settings, ${setup.cities.length} cities`,
    );
    io.out(`and ${setup.serviceLines.length} service lines to ${options.api}`);
    return EXIT.ok;
  }
  if (!io.applyOnline) {
    io.err('this build cannot reach a deployment');
    return EXIT.failed;
  }
  try {
    for (const line of await io.applyOnline(setup, options.api, token)) io.out(line);
    return EXIT.ok;
  } catch (error) {
    io.err(`the deployment refused: ${error instanceof Error ? error.message : String(error)}`);
    return EXIT.failed;
  }
}

export async function runKitCli(argv: readonly string[], io: KitIo): Promise<number> {
  let options: KitOptions;
  try {
    options = parseKitArgs(argv);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    io.err(error.message);
    return EXIT.usage;
  }
  const { kit, findings } = checkKit(kitFiles(io, options.kit), {
    production: options.production,
  });
  for (const line of findingLines(findings)) io.out(line);
  if (!kit) {
    io.err(
      `${options.kit}: fix the errors above${options.command === 'apply' ? ' before applying' : ''}`,
    );
    return EXIT.findings;
  }
  io.out(`${options.kit}: no errors, ${findings.length} warnings`);
  if (options.command === 'check') return EXIT.ok;

  const built = await build(io, buildPlan(kit, io.folderExists), options.dryRun);
  if (built !== EXIT.ok) return built;
  return online(io, companySetup(kit, io.now()), options);
}
