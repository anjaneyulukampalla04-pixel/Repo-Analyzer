import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const RASTERIZERS = [
  { cmd: 'rsvg-convert', args: (svg, png) => ['-o', png, svg] },
  { cmd: 'inkscape', args: (svg, png) => [svg, '--export-type=png', `--export-filename=${png}`] },
  { cmd: 'magick', args: (svg, png) => [svg, png] },
];

const CHROMIUM_BINS =
  process.platform === 'win32'
    ? [
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      ]
    : ['google-chrome', 'chromium', 'chromium-browser'];

function commandExists(cmd) {
  try {
    if (path.isAbsolute(cmd)) return fs.existsSync(cmd);
    const locator = process.platform === 'win32' ? 'where' : 'which';
    execFileSync(locator, [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Attempt practical CLI PNG export using locally installed SVG rasterizers or headless Chromium.
 * Falls back gracefully without failing when no rasterizer is available.
 * @param {{ svgPath: string, pngPath: string }} options
 * @returns {{ exported: boolean, method: string|null, pngPath: string|null, message: string }}
 */
export function exportPngWithFallback({ svgPath, pngPath }) {
  if (!fs.existsSync(svgPath)) {
    return {
      exported: false,
      method: null,
      pngPath: null,
      message: `PNG export skipped: source SVG not found (${svgPath}).`,
    };
  }

  for (const tool of RASTERIZERS) {
    if (!commandExists(tool.cmd)) continue;
    try {
      execFileSync(tool.cmd, tool.args(svgPath, pngPath), { stdio: 'ignore', timeout: 15000 });
      if (fs.existsSync(pngPath)) {
        return {
          exported: true,
          method: tool.cmd,
          pngPath,
          message: `Exported PNG via ${tool.cmd}.`,
        };
      }
    } catch {
      // Try next available rasterizer
    }
  }

  for (const bin of CHROMIUM_BINS) {
    if (!commandExists(bin)) continue;
    try {
      const fileUrl = `file://${path.resolve(svgPath).replace(/\\/g, '/')}`;
      execFileSync(
        bin,
        ['--headless', '--disable-gpu', `--screenshot=${pngPath}`, '--window-size=1400,900', fileUrl],
        { stdio: 'ignore', timeout: 15000 }
      );
      if (fs.existsSync(pngPath)) {
        return {
          exported: true,
          method: path.basename(bin),
          pngPath,
          message: `Exported PNG via headless ${path.basename(bin)}.`,
        };
      }
    } catch {
      // Try next browser binary or fall back
    }
  }

  return {
    exported: false,
    method: null,
    pngPath: null,
    message:
      'CLI PNG rasterizer (rsvg-convert/inkscape/magick/headless Chrome) unavailable; SVG, Mermaid, and in-browser PNG export in ARCHITECTURE_INTERACTIVE.html remain available.',
  };
}
