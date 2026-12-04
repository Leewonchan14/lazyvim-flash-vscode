#!/usr/bin/env node
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { downloadAndUnzipVSCode } from '@vscode/test-electron';
import {
  captureX11,
  isNonBlankScreenshot,
  pngStats,
  runCommand,
  sleep,
  stopProcessGroup,
  waitForWindow,
} from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const artifactsDir = path.join(here, 'artifacts');
const logPath = path.join(artifactsDir, 'vscode.log');
const fixturePath = path.join(repoRoot, 'tests', 'fixtures', 'sample.ts');
const smokeOnly = process.env.UI_SMOKE === '1';
const screenshotNames = [
  '01-launch.png',
  '02-nav.png',
  '03-flash-labels.png',
  '04-after-jump.png',
  '05-korean.png',
];

if (!process.env.DISPLAY) {
  const { promise, resolve } = Promise.withResolvers();
  const child = spawn(
    'xvfb-run',
    ['-a', '-s', '-screen 0 1600x900x24', process.execPath, fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: 'inherit', env: process.env }
  );
  child.on('error', (error) => {
    console.error('[ui] failed to start xvfb-run:', error);
    resolve(1);
  });
  child.on('close', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  process.exit(await promise);
}

const display = process.env.DISPLAY;

fs.mkdirSync(artifactsDir, { recursive: true });
for (const name of screenshotNames) {
  fs.rmSync(path.join(artifactsDir, name), { force: true });
}
fs.rmSync(logPath, { force: true });
const logStream = fs.createWriteStream(logPath, { flags: 'a' });

const cachePath = path.join(repoRoot, '.vscode-test');
const executable = await downloadAndUnzipVSCode({ version: 'stable', cachePath });
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyvim-flash-ui-'));

if (!fs.existsSync(path.join(repoRoot, 'dist', 'extension.js'))) {
  console.warn('[ui] warning: dist/extension.js is missing — run `npm run build` first');
}

function freePort() {
  const { promise, resolve, reject } = Promise.withResolvers();
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    server.close(() => resolve(port));
  });
  return promise;
}

function launchVSCode({ port, cdp }) {
  const args = [
    `--extensionDevelopmentPath=${repoRoot}`,
    `--user-data-dir=${userDataDir}`,
    `--extensions-dir=${path.join(userDataDir, 'extensions')}`,
    '--disable-gpu',
    '--no-sandbox',
    '--skip-welcome',
    '--skip-release-notes',
    '--disable-workspace-trust',
    '--disable-updates',
    '--disable-telemetry',
    '--new-window',
  ];
  if (cdp) {
    args.push(`--remote-debugging-port=${port}`);
  }
  args.push(fixturePath);

  const child = spawn(executable, args, {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
  });
  child.stdout.pipe(logStream);
  child.stderr.pipe(logStream);
  child.on('exit', (code, signal) => {
    console.log(`[ui] VS Code exited (code=${code}, signal=${signal})`);
  });
  return child;
}

async function waitForDebugger(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) {
        return true;
      }
    } catch {
      // Not listening yet.
    }
    await sleep(500);
  }
  return false;
}

async function findWorkbenchPage(context, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const page of context.pages()) {
      try {
        if ((await page.locator('.monaco-workbench').count()) > 0) {
          return page;
        }
      } catch {
        // Page is navigating or closing.
      }
    }
    await sleep(500);
  }
  return null;
}

async function statusBarText(page) {
  try {
    return await page.locator('.statusbar').innerText({ timeout: 5000 });
  } catch {
    return '';
  }
}

async function capture(page, name, shots) {
  const file = path.join(artifactsDir, name);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (page) {
      await page.screenshot({ path: file });
    } else {
      await captureX11(file, display);
    }
    if (isNonBlankScreenshot(file)) {
      break;
    }
    await sleep(1000);
  }

  shots.push(file);
  let stats = null;
  try {
    stats = pngStats(file);
  } catch {
    // Reported by validateShots if it matters.
  }
  console.log(
    `[ui] screenshot: ${file}${stats ? ` (${stats.width}x${stats.height}, variance ${stats.variance.toFixed(2)})` : ''}`
  );
}

async function runCdpScenario(page) {
  const shots = [];

  await page.waitForSelector('.monaco-workbench', { timeout: 90_000 });
  await page.waitForSelector('.monaco-editor', { timeout: 60_000 });
  await sleep(1500);
  await page
    .locator('.monaco-editor .view-lines')
    .first()
    .click({ position: { x: 250, y: 120 } })
    .catch(async () => {
      await page.mouse.click(800, 450);
    });
  await sleep(700);
  await capture(page, '01-launch.png', shots);

  if (smokeOnly) {
    return shots;
  }

  await page.keyboard.press('Control+Alt+N');
  await sleep(800);
  await capture(page, '02-nav.png', shots);
  let status = await statusBarText(page);
  if (!status.includes('NAV')) {
    throw new Error(`status bar does not contain NAV after the toggle: ${JSON.stringify(status)}`);
  }

  await page.keyboard.press('s');
  await sleep(300);
  await page.keyboard.type('fla', { delay: 150 });
  await sleep(600);
  await capture(page, '03-flash-labels.png', shots);
  status = await statusBarText(page);
  if (!status.includes('fla')) {
    throw new Error(`status bar does not contain fla while flashing: ${JSON.stringify(status)}`);
  }
  const decorationCount = await page.locator('span[class*="ced-"]').count();
  console.log(`[ui] DOM elements matching span[class*="ced-"]: ${decorationCount} (informational)`);

  await page.keyboard.press('a');
  await sleep(600);
  await capture(page, '04-after-jump.png', shots);

  // Korean IME commit through CDP; best effort.
  await page.keyboard.press('s');
  await sleep(300);
  let koreanWorked = false;
  try {
    const session = await page.context().newCDPSession(page);
    await session.send('Input.imeSetComposition', {
      text: '한',
      selectionStart: 1,
      selectionEnd: 1,
    });
    await session.send('Input.imeSetComposition', {
      text: '한글',
      selectionStart: 2,
      selectionEnd: 2,
    });
    await session.send('Input.insertText', { text: '한글' });
    await sleep(700);
    koreanWorked = (await statusBarText(page)).includes('한글');
    await session.detach().catch(() => undefined);
  } catch (error) {
    console.log(`[ui] Korean IME injection unavailable: ${error.message}`);
  }
  if (koreanWorked) {
    await capture(page, '05-korean.png', shots);
  } else {
    await page.keyboard.press('Escape');
    await sleep(300);
  }

  return shots;
}

async function runFallbackScenario() {
  const shots = [];
  const windowId = await waitForWindow(display, 90_000);
  if (!windowId) {
    throw new Error('VS Code window did not appear on the X display');
  }

  try {
    await runCommand('xdotool', ['windowfocus', windowId], {
      env: { ...process.env, DISPLAY: display },
    });
  } catch {
    // No window manager; the click below still focuses the editor.
  }
  await sleep(2500);
  await runCommand('xdotool', ['mousemove', '800', '450', 'click', '1'], {
    env: { ...process.env, DISPLAY: display },
  }).catch(() => undefined);
  await sleep(700);
  await capture(null, '01-launch.png', shots);

  if (smokeOnly) {
    return shots;
  }

  const env = { ...process.env, DISPLAY: display };
  await runCommand('xdotool', ['key', 'ctrl+alt+n'], { env });
  await sleep(900);
  await capture(null, '02-nav.png', shots);

  await runCommand('xdotool', ['key', 's'], { env });
  await sleep(350);
  await runCommand('xdotool', ['type', '--delay', '150', 'fla'], { env });
  await sleep(700);
  await capture(null, '03-flash-labels.png', shots);

  await runCommand('xdotool', ['key', 'a'], { env });
  await sleep(600);
  await capture(null, '04-after-jump.png', shots);

  // No IME injection in the X11 path; 05-korean is intentionally skipped.
  return shots;
}

function validateShots(shots) {
  for (const file of shots) {
    if (!fs.existsSync(file)) {
      throw new Error(`missing screenshot ${file}`);
    }
    if (!isNonBlankScreenshot(file)) {
      throw new Error(`screenshot is blank: ${file}`);
    }
  }
}

let child = null;
let browser = null;
let shots = [];

try {
  const port = await freePort();
  child = launchVSCode({ port, cdp: true });
  let page = null;

  if (await waitForDebugger(port, 90_000)) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      const context = browser.contexts()[0];
      page = context ? await findWorkbenchPage(context, 60_000) : null;
    } catch (error) {
      console.log(`[ui] CDP connection failed: ${error.message}`);
    }
  } else {
    console.log('[ui] remote debugging endpoint did not open');
  }

  if (page) {
    console.log('[ui] driving VS Code through CDP + Playwright');
    shots = await runCdpScenario(page);
    if (child.exitCode !== null) {
      throw new Error(`VS Code exited during the scenario (code=${child.exitCode})`);
    }
  } else {
    console.log('[ui] falling back to xdotool + scrot');
    if (browser) {
      await browser.close().catch(() => undefined);
      browser = null;
    }
    await stopProcessGroup(child);
    child = launchVSCode({ port: 0, cdp: false });
    shots = await runFallbackScenario();
  }

  validateShots(shots);
  const required = smokeOnly ? 1 : 4;
  if (shots.length < required) {
    throw new Error(`expected at least ${required} screenshots, got ${shots.length}`);
  }
} finally {
  if (browser) {
    await browser.close().catch(() => undefined);
  }
  if (child) {
    await stopProcessGroup(child);
  }
  fs.rmSync(userDataDir, { recursive: true, force: true });
  logStream.end();
}

console.log(`[ui] ${smokeOnly ? 'smoke' : 'full'} run OK`);
for (const file of shots) {
  console.log(`[ui] artifact: ${file}`);
}
console.log(`[ui] VS Code log: ${logPath}`);
