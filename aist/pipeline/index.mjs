// SPDX-License-Identifier: Apache-2.0
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  renameSync, rmdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SDK_VERSION, projectConfig } from './game.mjs';
import { openPackage } from './vendor/zgis/src/public/package.mjs';
import { readWebStage } from './vendor/zgis/src/stage-2d.mjs';

export { SDK_VERSION, instructions, demoText } from './game.mjs';

const exec = promisify(execFile);
const sdkRoot = fileURLToPath(new URL('./vendor/zgis/', import.meta.url));
const cli = join(sdkRoot, 'bin', 'zgis.mjs');
const paths = ['src/main.zs', 'stage.json'];
const write = (path, value) => writeFileSync(path, value, { flag: 'wx', mode: 0o600 });
const json = (value) => JSON.stringify(value, null, 2) + '\n';
const digest = (data) => createHash('sha256').update(data).digest('hex');
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const exact = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const validString = (v, bytes) => typeof v === 'string' && v.trim() && v.isWellFormed()
  && Buffer.byteLength(v) <= bytes && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(v);

function invalidReply() {
  fail('INVALID_GAME_REPLY', '게임 소스와 스테이지 형식을 확인해 주세요.');
}

// Never dispatch on a route from the response. The caller supplies the trusted
// project type. Exactly two model-controlled files are allowed in a new game.
export function parseGame(text) {
  if (!validString(text, 96 * 1024)) invalidReply();
  let reply;
  try { reply = JSON.parse(text); } catch { invalidReply(); }
  if (!exact(reply, ['assistant_message', 'patches']) || !validString(reply.assistant_message, 4096)
      || !Array.isArray(reply.patches) || reply.patches.length !== 2) invalidReply();
  const files = new Map();
  for (const patch of reply.patches) {
    if (!exact(patch, ['path', 'op', 'content']) || patch.op !== 'write' || !paths.includes(patch.path)
        || files.has(patch.path) || !validString(patch.content, 40 * 1024)) invalidReply();
    files.set(patch.path, patch.content);
  }
  let stage;
  try {
    stage = JSON.parse(files.get('stage.json'));
    if (!exact(stage, ['width', 'height', 'rectangles', 'background', 'bindings'])
        || !stage.rectangles.length || !stage.bindings.length
        || !stage.rectangles.every(r => exact(r, ['x', 'y', 'width', 'height', 'color']))
        || !stage.bindings.every(b => exact(b, ['channel', 'rectangle', 'axis']))) invalidReply();
    readWebStage(stage);
  } catch { invalidReply(); }
  return { files, stage, message: reply.assistant_message.trim().replaceAll('\r', '') };
}

export function checkDestination(outDir) {
  if (typeof outDir !== 'string' || !outDir.trim() || outDir.includes('\0')) {
    fail('INVALID_DESTINATION', '새 게임 폴더의 경로를 입력해 주세요.');
  }
  const directory = resolve(outDir);
  if (lstatSync(directory, { throwIfNoEntry: false })) {
    fail('EEXIST', '이미 있는 폴더예요. 새 폴더 이름을 입력해 주세요.');
  }
  if (!statSync(dirname(directory), { throwIfNoEntry: false })?.isDirectory()) {
    fail('INVALID_DESTINATION', '새 게임을 저장할 상위 폴더를 먼저 만들어 주세요.');
  }
  return directory;
}

// No inherited NODE_OPTIONS, proxy credentials or account tokens. The SDK
// command and every argument come from this module, never from generated text.
async function sdk(cwd, signal, command, ...args) {
  signal?.throwIfAborted();
  let result;
  try {
    const { stdout } = await exec(process.execPath,
      ['--max-old-space-size=128', cli, '--json', command, ...args], {
        cwd, env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {},
        windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024, signal,
      });
    result = JSON.parse(stdout);
    if (result?.ok === false || result?.error) throw new Error();
  } catch {
    signal?.throwIfAborted();
    fail('ZGIS_' + command.toUpperCase(), 'ZGIS ' + command + ' 단계에서 게임을 확인하지 못했어요.');
  }
  return result;
}

// The SDK reads chunks lazily. Verify the exported public key and load the
// scene and stage as well as the bytecode used by the headless runner.
async function verifyExport(web, sha256, stage) {
  const config = JSON.parse(readFileSync(join(web, 'player.json'), 'utf8'));
  const bytes = readFileSync(join(web, 'game.zwf'));
  if (config.sha256 !== sha256 || digest(bytes) !== sha256) return false;
  const publicKey = await crypto.subtle.importKey('spki', Buffer.from(config.publicKey, 'base64'),
    'Ed25519', false, ['verify']);
  const game = await openPackage(bytes, {
    resolveKey: id => id === config.keyId ? publicKey : null,
  });
  await game.readChunk(game.manifest.entry.module);
  await game.readChunk(game.manifest.entry.scene);
  const stageBytes = await game.readChunk(game.manifest.extensions['zgis.webStage']);
  return new TextDecoder().decode(stageBytes) === JSON.stringify(stage);
}

// Replay the signed bytes. Compare actual rectangle motion, not only a return
// value or an assertion chosen by the model.
async function verifyControls(cwd, stage, signal) {
  let ticks = 0;
  async function frames(button) {
    const inputs = Array.from({length: 9}, (_, i) => i === button ? '1' : '0');
    const result = await sdk(cwd, signal, 'run', 'dist/game.zwf', ...inputs, '--ticks', '2');
    if (result.ticks?.length !== 2) fail('ZGIS_RUN', '게임을 다시 실행해 주세요.');
    ticks += result.ticks.length;
    const screen = readWebStage(stage);
    return JSON.stringify(result.ticks.map(tick => screen.frame(tick.events).rects.map(r =>
      r.x < stage.width && r.y < stage.height && r.x + r.width > 0 && r.y + r.height > 0
        ? [r.x, r.y] : null)));
  }
  const idle = await frames(-1);
  for (const index of [1, 0, 2, 3]) {
    const keyboard = await frames(index);
    if (keyboard !== idle && keyboard === await frames(index + 4)) {
      return { ticks, direction: ['left', 'right', 'up', 'down'][index] };
    }
  }
  fail('ZGIS_INPUT', '방향키와 화면 버튼으로 게임을 조작할 수 있는지 확인해 주세요.');
}

function publish(project, directory) {
  // Reserve exclusively after all checks. In particular, an existing empty
  // folder, regular file or dangling symlink must stay untouched.
  mkdirSync(directory, { mode: 0o700 });
  try {
    if (process.platform === 'win32') {
      cpSync(project, directory, { recursive: true, errorOnExist: true, force: false });
    } else {
      renameSync(project, directory);
    }
  } catch (error) {
    try { rmdirSync(directory); } catch { /* Never remove unexpected contents. */ }
    throw error;
  }
}

export async function buildGame({ route, status, text, outDir, signal, legacy, beforePublish, preparePreview }) {
  signal?.throwIfAborted();
  if (status !== 'completed') fail('INCOMPLETE_GAME', '게임 응답을 끝까지 받아야 저장할 수 있어요.');
  if (route === 'existing-html5' && typeof legacy === 'function') return legacy(text);
  if (route !== 'new-zgis') fail('UNSUPPORTED_GAME', '새 ZGIS 게임을 선택해 주세요.');
  const { files, stage, message } = parseGame(text);
  const directory = checkDestination(outDir);
  const sdkMeta = JSON.parse(readFileSync(join(sdkRoot, 'package.json'), 'utf8'));
  if (sdkMeta.name !== '@zuku/zgis' || sdkMeta.version !== SDK_VERSION) {
    fail('SDK_MISMATCH', 'ZGIS SDK ' + SDK_VERSION + ' 버전이 필요해요.');
  }
  const gameId = 'aist-' + randomUUID().slice(0, 12);
  const project = mkdtempSync(join(dirname(directory), '.zuku-aist-'));
  let moved = false;
  try {
    for (const dir of ['src', 'tests']) mkdirSync(join(project, dir), { mode: 0o700 });
    for (const file of paths) write(join(project, file), files.get(file));
    write(join(project, 'zgis.config.json'), json(projectConfig(gameId)));
    write(join(project, '.gitignore'), '.zgis/\ndist/\n');
    write(join(project, 'tests', 'start.test.json'), json({
      name: 'A new game starts in play',
      ticks: [0, 1].map(frame => ({
        inputs: [0,0,0,0,0,0,0,0,frame], expect: { state: { score: 0, won: 0, lost: 0 } },
      })),
    }));
    const run = (...args) => sdk(project, signal, ...args);
    const check = await run('check');
    const test = await run('test');
    if (!check.ok || check.gameId !== gameId || !test.ok || test.results?.length !== 1
        || !test.results[0].passed || test.results[0].ticks !== 2) {
      fail('ZGIS_TEST', '게임 시작 상태를 확인해 주세요.');
    }
    const build = await run('build');
    const inspect = await run('inspect', 'dist/game.zwf');
    const sha256 = digest(readFileSync(join(project, 'dist/game.zwf')));
    if (!build.ok || build.sdkVersion !== SDK_VERSION || build.gameId !== gameId ||
        build.sha256 !== sha256 || !inspect.verified || inspect.sha256 !== sha256) {
      fail('ZGIS_INTEGRITY', '게임 파일의 서명과 내용을 확인해 주세요.');
    }
    const { ticks, direction } = await verifyControls(project, stage, signal);
    const preview = await run('export');
    const web = join(project, 'dist/web');
    if (!preview.ok || preview.sha256 !== sha256 || !await verifyExport(web, sha256, stage)) {
      fail('ZGIS_EXPORT', '미리보기와 게임 파일이 일치하는지 확인해 주세요.');
    }
    for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES']) copyFileSync(join(sdkRoot, file), join(web, file));
    copyFileSync(join(project, '.zgis/keys/public.pem'), join(project, 'dist/public.pem'));
    rmSync(join(project, '.zgis'), { recursive: true });
    const receipt = {
      gameId, sdkVersion: SDK_VERSION, sha256, status, ticks, direction,
      checks: ['check', 'test', 'build', 'inspect', 'run', 'export'],
    };
    write(join(project, 'dist/aist.json'), json(receipt));
    write(join(project, 'play.txt'), message + '\n');
    signal?.throwIfAborted();
    if (preparePreview) await preparePreview({ directory: project, webDir: web });
    signal?.throwIfAborted();
    // Another client may have disconnected this account during the build.
    // This check belongs to the caller, never to the generated document.
    if (beforePublish !== undefined) {
      if (typeof beforePublish !== 'function' || await beforePublish() === false) {
        fail('ZGIS_CONSENT', '저장하기 전에 계정 연결과 사용 동의를 확인해 주세요.');
      }
      signal?.throwIfAborted();
    }
    publish(project, directory);
    moved = process.platform !== 'win32';
    return { ...receipt, directory, message, zwf: join(directory, 'dist/game.zwf'), webDir: join(directory, 'dist/web') };
  } finally {
    if (!moved) rmSync(project, { recursive: true, force: true });
  }
}
