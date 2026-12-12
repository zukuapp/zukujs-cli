// `zgis export`: writes a static web player next to the signed package.
//   index.html, player.json, game.zwf, zgis_vm.wasm, runtime/** (player modules)
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PLAYER_ASSETS, PLAYER_ENTRIES, SRC_ROOT, moduleClosure, playerConfig, renderPlayerPage } from './page.mjs';

export async function exportPlayer(out, built, wasm) {
  await rm(join(out, 'runtime'), { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const modules = await moduleClosure(PLAYER_ENTRIES);
  const files = [];
  for (const path of [...modules, ...PLAYER_ASSETS]) {
    const target = join(out, 'runtime', path);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(new URL(path, SRC_ROOT), target);
    files.push('runtime/' + path);
  }
  await writeFile(join(out, 'game.zwf'), built.bytes);
  await writeFile(join(out, 'zgis_vm.wasm'), wasm);
  await writeFile(join(out, 'player.json'), JSON.stringify(playerConfig(built), null, 2) + '\n');
  await writeFile(join(out, 'index.html'), renderPlayerPage({ title: built.manifest.gameId }));
  files.push('game.zwf', 'zgis_vm.wasm', 'player.json', 'index.html');
  return files.sort();
}

export async function readExportedPage(out) {
  return readFile(join(out, 'index.html'), 'utf8');
}
