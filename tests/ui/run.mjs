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
  '02-flash-labels.png',
  '03-after-jump.png',
  '04-korean-input.png',
  '05-korean-jamo.png',
  '06-selection.png',
  '07-symbols.png',
  '08-line-hints.png',
  '09-word-hints.png',
  '10-origin.png',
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

async function waitForStatusBar(page, includes, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let text = '';
  while (Date.now() < deadline) {
    text = await statusBarText(page);
    if (text.includes(includes)) return text;
    await sleep(500);
  }
  return text;
}

async function flashStatusBarItemText(page) {
  return page.evaluate(() => {
    const item = [...document.querySelectorAll('.statusbar-item')].find((element) =>
      element.textContent.includes('FLASH')
    );
    return item ? item.textContent : null;
  });
}

async function flashStatusBarBackground(page) {
  return page.evaluate(() => {
    const item = [...document.querySelectorAll('.statusbar-item')].find((element) =>
      element.textContent.includes('FLASH')
    );
    return item ? getComputedStyle(item).backgroundColor : null;
  });
}

/** The flash item is idle only when it shows FLASH without a query/count. */
async function waitForIdleFlash(page, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let text = null;
  while (Date.now() < deadline) {
    text = await flashStatusBarItemText(page);
    if (text && text.includes('FLASH') && !text.includes('·')) return text;
    await sleep(500);
  }
  return text;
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
  await waitForStatusBar(page, 'FLASH', 60_000);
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

  let status = await statusBarText(page);
  if (!status.includes('FLASH')) {
    throw new Error(`status bar does not contain FLASH while idle: ${JSON.stringify(status)}`);
  }

  await page.keyboard.press('Alt+f');
  status = await waitForStatusBar(page, 'FLASH … · 0');
  if (!status.includes('FLASH … · 0')) {
    throw new Error(`status bar is not the empty flash state: ${JSON.stringify(status)}`);
  }
  const flashBackground = await flashStatusBarBackground(page);
  if (
    !flashBackground ||
    flashBackground === 'rgba(0, 0, 0, 0)' ||
    flashBackground === 'transparent'
  ) {
    throw new Error(
      `flash status bar item has no background: ${JSON.stringify(flashBackground)}`
    );
  }

  await page.keyboard.type('fla', { delay: 150 });
  status = await waitForStatusBar(page, 'fla');
  await capture(page, '02-flash-labels.png', shots);
  if (!status.includes('fla')) {
    throw new Error(`status bar does not contain fla while flashing: ${JSON.stringify(status)}`);
  }
  const decorationCount = await page.locator('span[class*="ced-"]').count();
  console.log(`[ui] DOM elements matching span[class*="ced-"]: ${decorationCount} (informational)`);

  // Query `fla` excludes continuation `s`, so labels start a, d, f, ...; the
  // compatibility jamo `ㅁ` maps to dubeolsik `a` and selects the first label.
  await page.keyboard.insertText('ㅁ');
  status = await waitForIdleFlash(page);
  if (!status || !status.includes('FLASH')) {
    throw new Error(`status bar does not return to FLASH after the jump: ${JSON.stringify(status)}`);
  }
  const idleBackground = await flashStatusBarBackground(page);
  if (idleBackground !== 'rgba(0, 0, 0, 0)' && idleBackground !== 'transparent') {
    throw new Error(
      `idle status bar item background is not transparent: ${JSON.stringify(idleBackground)}`
    );
  }
  await capture(page, '03-after-jump.png', shots);

  // Korean evidence: Hangul input converts to dubeolsik keys while flash is
  // active (`한글` → `gksrmf`), and the same Korean text stays searchable with
  // dubeolsik keys. Playwright's insertText is best-effort evidence; the
  // integration suite drives compositionStart/replacePreviousChar
  // deterministically.
  await page.keyboard.press('Alt+f');
  status = await waitForStatusBar(page, 'FLASH … · 0');
  await page.keyboard.insertText('한글');
  await sleep(900);
  const koreanStatus = await flashStatusBarItemText(page);
  if (
    !koreanStatus ||
    koreanStatus.includes('한글') ||
    !koreanStatus.includes('gksrmf')
  ) {
    throw new Error(`Hangul did not convert to dubeolsik keys: ${JSON.stringify(koreanStatus)}`);
  }
  await capture(page, '04-korean-input.png', shots);
  await page.keyboard.press('Escape');
  await sleep(300);
  await page.keyboard.press('Alt+f');
  status = await waitForStatusBar(page, 'FLASH … · 0');
  await page.keyboard.type('gks', { delay: 150 });
  status = await waitForStatusBar(page, 'gks', 8_000);
  if (!status.includes('gks')) {
    throw new Error(`dubeolsik keys did not search Korean text: ${JSON.stringify(status)}`);
  }
  await capture(page, '05-korean-jamo.png', shots);
  await page.keyboard.press('Escape');
  await sleep(300);

  // Selection mode (Alt+S).
  await page.keyboard.press('Escape');
  await sleep(300);
  await page.keyboard.press('Alt+s');
  await sleep(500);
  await page.keyboard.type('fla', { delay: 120 });
  status = await waitForStatusBar(page, 'fla', 8_000);
  if (!status.includes('fla')) {
    throw new Error(`status bar does not show selection-mode flash: ${JSON.stringify(status)}`);
  }
  // Jump with the first label to show the anchor→target selection.
  await page.keyboard.press('a');
  status = await waitForIdleFlash(page, 8_000);
  if (!status || !status.includes('FLASH')) {
    throw new Error(`selection-mode jump did not finish: ${JSON.stringify(status)}`);
  }
  await capture(page, '06-selection.png', shots);
  await sleep(300);

  // Symbol mode (Alt+T). Labels are uppercase; Escape leaves the mode.
  await page.keyboard.press('Alt+t');
  status = await waitForStatusBar(page, 'SYM', 12_000);
  if (!status.includes('SYM')) {
    throw new Error(`status bar does not show symbol flash: ${JSON.stringify(status)}`);
  }
  await capture(page, '07-symbols.png', shots);
  await page.keyboard.press('Escape');
  await sleep(300);

  // Line hints (Alt+L).
  await page.keyboard.press('Alt+l');
  status = await waitForStatusBar(page, 'LINE', 8_000);
  if (!status.includes('LINE')) {
    throw new Error(`status bar does not show line hints: ${JSON.stringify(status)}`);
  }
  await capture(page, '08-line-hints.png', shots);
  await page.keyboard.press('Escape');
  await sleep(300);

  // Word hints (Alt+W).
  await page.keyboard.press('Alt+w');
  status = await waitForStatusBar(page, 'WORD', 8_000);
  if (!status.includes('WORD')) {
    throw new Error(`status bar does not show word hints: ${JSON.stringify(status)}`);
  }
  await capture(page, '09-word-hints.png', shots);
  await page.keyboard.press('Escape');
  await sleep(300);

  // Origin return: flash -> jump -> Alt+Backspace.
  await page.keyboard.press('Alt+f');
  await waitForStatusBar(page, 'FLASH … · 0', 8_000);
  await page.keyboard.type('fla', { delay: 120 });
  await waitForStatusBar(page, 'fla', 8_000);
  await page.keyboard.press('a');
  await waitForIdleFlash(page, 8_000);
  await page.keyboard.press('Alt+Backspace');
  await sleep(500);
  status = await statusBarText(page);
  if (!status.includes('FLASH')) {
    throw new Error(`status bar is not FLASH after origin return: ${JSON.stringify(status)}`);
  }
  await capture(page, '10-origin.png', shots);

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
  await runCommand('xdotool', ['key', 'alt+f'], { env });
  await sleep(800);
  await runCommand('xdotool', ['type', '--delay', '150', 'fla'], { env });
  await sleep(800);
  await capture(null, '02-flash-labels.png', shots);

  await runCommand('xdotool', ['key', 'a'], { env });
  await sleep(700);
  await capture(null, '03-after-jump.png', shots);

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
  const required = smokeOnly ? 1 : 3;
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
