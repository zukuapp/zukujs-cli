// Writes player pages for `zgis export` and `zgis dev`. The page loads the
// player modules from runtime/, which mirrors the SDK src/ folder so the
// modules keep their relative imports.
import { readFile } from 'node:fs/promises';

export const SRC_ROOT = new URL('../', import.meta.url);
const importPattern = /(?:^|\n)\s*(?:import|export)\s[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]|(?:^|\n)\s*import\s+['"](\.{1,2}\/[^'"]+)['"]/g;

// Returns the src-relative paths of an entry module and everything it imports.
export async function moduleClosure(entries) {
  const seen = new Set();
  const queue = [...entries];
  while (queue.length) {
    const path = queue.shift();
    if (seen.has(path)) continue;
    seen.add(path);
    const text = await readFile(new URL(path, SRC_ROOT), 'utf8');
    for (const match of text.matchAll(importPattern)) {
      const target = match[1] ?? match[2];
      const resolved = new URL(target, new URL(path, SRC_ROOT)).href.slice(SRC_ROOT.href.length);
      if (resolved.startsWith('..')) throw new Error('Player module imports outside src: ' + target);
      queue.push(resolved);
    }
  }
  return [...seen].sort();
}

export const PLAYER_ENTRIES = Object.freeze(['player/boot.mjs']);
export const PLAYER_ASSETS = Object.freeze(['player/player.css']);
export const DEV_ENTRIES = Object.freeze(['player/dev.mjs']);

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

export function renderPlayerPage({ title, runtime = 'runtime', entry = 'player/boot.mjs', lang = 'en' }) {
  return [
    '<!doctype html>',
    `<html lang="${escapeHtml(lang)}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    `<title>${escapeHtml(title)}</title>`,
    '<link rel="icon" href="data:,">',
    `<link rel="stylesheet" href="${runtime}/player/player.css">`,
    '</head>',
    '<body>',
    '<main class="zgis-app">',
    `<h1 class="zgis-title">${escapeHtml(title)}</h1>`,
    '<div id="zgis-player" class="zgis-player"><canvas class="zgis-canvas" width="320" height="240"></canvas></div>',
    '</main>',
    `<script type="module" src="${runtime}/${entry}"></script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

export function playerConfig(built, { packageName = 'game.zwf', wasmName = 'zgis_vm.wasm' } = {}) {
  return {
    schema: 'zgis-player/1',
    title: built.manifest.gameId,
    package: packageName,
    wasm: wasmName,
    sha256: built.sha256,
    keyId: built.keyId,
    publicKey: Buffer.from(built.key.spki).toString('base64'),
    player: built.player,
  };
}
