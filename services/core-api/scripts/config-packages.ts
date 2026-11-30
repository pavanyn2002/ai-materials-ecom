// `pnpm config:diff`, `pnpm config:promote`, `pnpm config:refresh` (docs/design/adaptability.md
// §10.4, R3-39): staging as the sandbox. The work is config-kit.ts's; this wires it to the real
// network, files and terminal. Tokens are read from CONFIG_SOURCE_TOKEN, CONFIG_TARGET_TOKEN and
// CONFIG_ACTIVATOR_TOKEN (staff sessions), never from the command line.
//
//   pnpm config:diff staging.json production.json
//   pnpm config:diff --source https://api.staging… --target https://api… --kinds stage_template
//   pnpm config:promote --source https://api.staging… --target https://api… --kinds setting,…
//   pnpm config:refresh --source https://api… --target https://api.staging… --kinds … --activate
import { readFileSync } from 'node:fs';
import { runCli } from './config-kit';

process.exitCode = await runCli(process.argv.slice(2), {
  fetch: (request) => fetch(request, { signal: AbortSignal.timeout(60_000) }),
  readFile: (path) => readFileSync(path, 'utf8'),
  env: process.env,
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
});
