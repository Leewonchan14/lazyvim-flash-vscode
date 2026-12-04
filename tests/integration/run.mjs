#!/usr/bin/env node
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { downloadAndUnzipVSCode, runTests } from '@vscode/test-electron';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const reportPath = path.join(here, 'artifacts', 'report.json');
const smokeOnly = process.env.SMOKE_ONLY === '1';

if (!process.env.DISPLAY) {
  const { promise, resolve } = Promise.withResolvers();
  const child = spawn(
    'xvfb-run',
    ['-a', '-s', '-screen 0 1600x900x24', process.execPath, fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: 'inherit', env: process.env }
  );
  child.on('error', (error) => {
    console.error('[integration] failed to start xvfb-run:', error);
    resolve(1);
  });
  child.on('close', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  process.exit(await promise);
}

fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.rmSync(reportPath, { force: true });

await build({
  entryPoints: [path.join(here, 'suite', 'index.ts')],
  outfile: path.join(repoRoot, 'dist-test', 'integration.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['vscode'],
  sourcemap: 'inline',
  logLevel: 'warning',
});
console.log('[integration] bundled suite → dist-test/integration.cjs');

if (!fs.existsSync(path.join(repoRoot, 'dist', 'extension.js'))) {
  console.warn('[integration] warning: dist/extension.js is missing — run `npm run build` first');
}

const cachePath = path.join(repoRoot, '.vscode-test');
const vscodeExecutablePath = await downloadAndUnzipVSCode({ version: 'stable', cachePath });
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyvim-flash-it-'));
let exitCode = 0;

try {
  await runTests({
    vscodeExecutablePath,
    extensionDevelopmentPath: repoRoot,
    extensionTestsPath: path.join(repoRoot, 'dist-test', 'integration.cjs'),
    launchArgs: [`--user-data-dir=${userDataDir}`, '--disable-gpu', repoRoot],
    extensionTestsEnv: {
      ...process.env,
      SMOKE_ONLY: smokeOnly ? '1' : '',
      LAZYVIM_FLASH_REPO_ROOT: repoRoot,
      LAZYVIM_FLASH_REPORT: reportPath,
    },
  });
} catch (error) {
  console.error(
    '[integration] extension host run failed:',
    error instanceof Error ? error.message : error
  );
  exitCode = 1;
} finally {
  fs.rmSync(userDataDir, { recursive: true, force: true });
}

let report = null;
if (fs.existsSync(reportPath)) {
  report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
}

if (!report) {
  report = {
    generatedAt: new Date().toISOString(),
    smokeOnly,
    total: 0,
    passed: 0,
    failed: 1,
    skipped: 0,
    error: 'extension host produced no report.json',
    tests: [],
  };
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

const failures = (report.tests ?? []).filter((test) => test.status === 'failed');
console.log(
  `[integration] ${smokeOnly ? 'smoke' : 'full'} result: ${report.passed} passed, ${report.failed} failed, ${report.skipped} skipped`
);
for (const failure of failures) {
  const firstLine = String(failure.message ?? '').split('\n')[0];
  console.log(`[integration] FAILED: ${failure.name}${firstLine ? ` — ${firstLine}` : ''}`);
}
console.log(`[integration] report: ${reportPath}`);

if (report.failed > 0 || report.error) {
  exitCode = 1;
}
process.exit(exitCode);
