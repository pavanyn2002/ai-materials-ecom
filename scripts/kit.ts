// `pnpm kit:check` and `pnpm kit:apply` (FE-10, docs/design/company-kit.md): the company setup
// kit's work is @platform/company-kit's and core-api's `company-setup.ts`; this wires them to the
// repository's tree, child processes and the network. Run from the repository's root.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runKitCli } from '../packages/company-kit/src/cli';
import { applyCompanySetup } from '../services/core-api/scripts/company-setup';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const at = (path: string) => resolve(root, path);

const readOrNull = <T>(path: string, read: (p: string) => T): T | null =>
  existsSync(at(path)) && statSync(at(path)).isFile() ? read(at(path)) : null;

const write = (path: string, content: string | Uint8Array) => {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), content);
};

process.exitCode = await runKitCli(process.argv.slice(2), {
  readText: (path) => readOrNull(path, (p) => readFileSync(p, 'utf8')),
  readBytes: (path) => readOrNull(path, (p) => new Uint8Array(readFileSync(p))),
  folderExists: (path) => existsSync(at(path)) && statSync(at(path)).isDirectory(),
  writeText: write,
  writeBytes: write,
  run: (command, args) =>
    new Promise((done) => {
      const child = spawn(command, [...args], {
        cwd: root,
        stdio: 'inherit',
        shell: process.platform === 'win32',
      });
      child.on('close', (code) => done(code ?? 1));
      child.on('error', () => done(1));
    }),
  applyOnline: (setup, api, token) =>
    applyCompanySetup(setup, {
      fetch: (request) => fetch(request, { signal: AbortSignal.timeout(60_000) }),
      api,
      token,
    }),
  env: process.env,
  now: () => new Date(),
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
});
