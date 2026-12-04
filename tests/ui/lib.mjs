import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as zlib from 'node:zlib';

export function sleep(ms) {
  const { promise, resolve } = Promise.withResolvers();
  setTimeout(resolve, ms);
  return promise;
}

/** Run a command and collect stdout/stderr. */
export function runCommand(command, args, options = {}) {
  const { promise, resolve, reject } = Promise.withResolvers();
  const child = spawn(command, args, {
    ...options,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.setEncoding('utf8').on('data', (chunk) => {
    stderr += chunk;
  });
  child.on('error', reject);
  child.on('close', (code) => resolve({ code, stdout, stderr }));
  return promise;
}

/** Wait until an X11 window whose title contains "Visual Studio Code" maps. */
export async function waitForWindow(display, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const result = await runCommand(
        'xdotool',
        ['search', '--onlyvisible', '--name', 'Visual Studio Code'],
        { env: { ...process.env, DISPLAY: display } }
      );
      const ids = result.stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      if (result.code === 0 && ids.length > 0) {
        return ids[ids.length - 1];
      }
    } catch {
      // xdotool missing or X not ready yet; keep polling.
    }
    await sleep(500);
  }
  return null;
}

/** Capture the X display with scrot. */
export async function captureX11(file, display) {
  const result = await runCommand('scrot', ['-o', file], {
    env: { ...process.env, DISPLAY: display },
  });
  if (result.code !== 0) {
    throw new Error(`scrot failed (${result.code}): ${result.stderr.trim()}`);
  }
}

/** Terminate the whole VS Code process group, escalating to SIGKILL. */
export async function stopProcessGroup(child, graceMs = 6000) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  const exited = Promise.withResolvers();
  const onExit = () => exited.resolve(true);
  child.once('exit', onExit);
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    try {
      child.kill('SIGTERM');
    } catch {
      // Already gone.
    }
  }

  const graceful = await Promise.race([exited.promise, sleep(graceMs).then(() => false)]);
  child.off('exit', onExit);
  if (!graceful) {
    const killed = Promise.withResolvers();
    child.once('exit', () => killed.resolve(true));
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // Already gone.
      }
    }
    await Promise.race([killed.promise, sleep(2000)]);
  }
}

function paeth(left, up, upLeft) {
  const estimate = left + up - upLeft;
  const dLeft = Math.abs(estimate - left);
  const dUp = Math.abs(estimate - up);
  const dUpLeft = Math.abs(estimate - upLeft);
  if (dLeft <= dUp && dLeft <= dUpLeft) {
    return left;
  }
  if (dUp <= dUpLeft) {
    return up;
  }
  return upLeft;
}

/**
 * Minimal 8-bit non-interlaced PNG decoder (grayscale, RGB, RGBA).
 * Enough for Playwright screenshots and scrot output; avoids image deps.
 */
export function decodePng(buffer) {
  if (buffer.length < 8 || buffer.readUInt32BE(0) !== 0x89504e47) {
    throw new Error('not a PNG file');
  }

  let width = 0;
  let height = 0;
  let colorType = 0;
  let channels = 0;
  const idat = [];
  let offset = 8;

  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;

    if (type === 'IHDR') {
      width = buffer.readUInt32BE(dataStart);
      height = buffer.readUInt32BE(dataStart + 4);
      const bitDepth = buffer[dataStart + 8];
      colorType = buffer[dataStart + 9];
      const interlace = buffer[dataStart + 12];
      if (bitDepth !== 8 || interlace !== 0) {
        throw new Error(`unsupported PNG (bitDepth=${bitDepth}, interlace=${interlace})`);
      }
      channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 6 ? 4 : 0;
      if (channels === 0) {
        throw new Error(`unsupported PNG color type ${colorType}`);
      }
    } else if (type === 'IDAT') {
      idat.push(buffer.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4;
  }

  if (width === 0 || height === 0 || idat.length === 0) {
    throw new Error('incomplete PNG (no IHDR/IDAT)');
  }

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const data = Buffer.alloc(height * stride);
  let position = 0;

  for (let y = 0; y < height; y += 1) {
    const filter = raw[position];
    position += 1;
    const rowStart = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const value = raw[position];
      position += 1;
      const left = x >= channels ? data[rowStart + x - channels] : 0;
      const up = y > 0 ? data[rowStart - stride + x] : 0;
      const upLeft = y > 0 && x >= channels ? data[rowStart - stride + x - channels] : 0;
      let result;
      switch (filter) {
        case 0:
          result = value;
          break;
        case 1:
          result = value + left;
          break;
        case 2:
          result = value + up;
          break;
        case 3:
          result = value + ((left + up) >> 1);
          break;
        case 4:
          result = value + paeth(left, up, upLeft);
          break;
        default:
          throw new Error(`unsupported PNG filter ${filter}`);
      }
      data[rowStart + x] = result & 0xff;
    }
  }

  return { width, height, channels, data };
}

/** Pixel luminance variance of a PNG; > 0 means the image is not a flat fill. */
export function pngStats(file) {
  const { width, height, channels, data } = decodePng(fs.readFileSync(file));
  let count = 0;
  let sum = 0;
  let sumSquares = 0;

  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const index = (y * width + x) * channels;
      const luminance =
        channels === 1
          ? data[index]
          : 0.299 * data[index] + 0.587 * data[index + 1] + 0.114 * data[index + 2];
      count += 1;
      sum += luminance;
      sumSquares += luminance * luminance;
    }
  }

  const mean = count > 0 ? sum / count : 0;
  const variance = count > 0 ? sumSquares / count - mean * mean : 0;
  return { width, height, mean, variance };
}

export function isNonBlankScreenshot(file) {
  try {
    if (!fs.existsSync(file) || fs.statSync(file).size === 0) {
      return false;
    }
    return pngStats(file).variance > 0.01;
  } catch (error) {
    console.warn(`[ui] could not measure ${file}: ${error.message}`);
    return false;
  }
}
