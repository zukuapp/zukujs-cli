// SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildGame, parseGame, checkDestination, demoText, SDK_VERSION } from '../index.mjs';
import { openPackage } from '../vendor/zgis/src/public/package.mjs';

const sdkBin = fileURLToPath(new URL('../vendor/zgis/bin/zgis.mjs', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const initial = {status: 'completed', route: 'new-zgis', text: demoText};
const modify = fn => {
  const reply = JSON.parse(demoText);
  fn(reply, reply.patches);
  return JSON.stringify(reply);
};
function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), 'aist-zgis-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, outDir: join(root, 'game') };
}

test('synthetic demo and SDK version are pinned', () => {
  assert.equal(sha(demoText), '41ce582ed1a18a061f661a9380546d710a8d0c2d54146676343b8e919b56f015');
  assert.equal(SDK_VERSION, '27.261207.3');
  assert.equal(parseGame(demoText).files.size, 2);
});

test('only complete source and stage writes are permitted', () => {
  const invalid = [
    null, '', '{}', 'prefix\n' + demoText, ' '.repeat(96 * 1024) + demoText,
    ...[
      r => r.route = 'existing-html5',
      r => r.assistant_message = '  ',
      r => r.assistant_message = 'erase\x1b[2J',
      r => r.assistant_message = '가'.repeat(1400),
      (_, p) => p.pop(),
      (_, p) => p.push(p[1]),
      (_, p) => p[0].op = 'delete',
      (_, p) => p[0].path = '../main.zs',
      (_, p) => p[0].path = 'stage.json',
      (_, p) => p[1].path = 'zgis.config.json',
      (_, p) => p[0].shell = 'unexpected',
      (_, p) => p[0].content = 'x'.repeat(40961),
      (_, p) => p[0].content = 'x\0',
      (_, p) => p[1].content = '{}',
      (_, p) => p[1].content = '[]',
      (_, p) => p[1].content = 'not json',
      (_, p) => p[1].content = p[1].content.replace('"width": 320', '"width": 4096'),
      (_, p) => p[1].content = p[1].content.replace('"height": 240', '"height": 240,"url":"objection"'),
    ].map(modify),
  ];
  for (const text of invalid) assert.throws(() => parseGame(text), { code: 'INVALID_GAME_REPLY' });
});

test('provider must complete and route is selected by the caller', async t => {
  const {root, outDir} = sandbox(t);
  for (const status of [undefined, 'failed', 'incomplete', 'cancelled', 'usage_unavailable']) {
    await assert.rejects(buildGame({...initial, status, outDir}), {code:'INCOMPLETE_GAME'});
  }
  await assert.rejects(buildGame({...initial, route:undefined, outDir}), {code:'UNSUPPORTED_GAME'});
  const text = '{"patches":[{"path":"main.js"}]}';
  const result = await buildGame({...initial, route:'existing-html5', text, legacy: body => {
    assert.equal(body, text);
    return 'legacy accepted';
  }});
  assert.equal(result, 'legacy accepted');
  assert.deepEqual(readdirSync(root), []);
});

test('destinations are never reused, including empty folders and broken links', async t => {
  const {root, outDir} = sandbox(t);
  mkdirSync(outDir);
  await assert.rejects(buildGame({...initial, outDir}), {code:'EEXIST'});
  const file = join(outDir, 'marker');
  writeFileSync(file, 'existing');
  assert.throws(() => checkDestination(file), {code:'EEXIST'});
  if (process.platform !== 'win32') {
    const link = join(root, 'link');
    symlinkSync(join(root, 'missing'), link);
    assert.throws(() => checkDestination(link), {code:'EEXIST'});
  }
  assert.equal(readFileSync(file, 'utf8'), 'existing');
  assert.deepEqual(readdirSync(outDir), ['marker']);
});

test('a new destination created during verification cannot be replaced', async t => {
  const {root, outDir} = sandbox(t);
  const result = buildGame({...initial, outDir});
  mkdirSync(outDir);
  await assert.rejects(result, {code:'EEXIST'});
  assert.deepEqual(readdirSync(root), ['game']);
  assert.deepEqual(readdirSync(outDir), []);
});

test('cancellation before or during compilation removes temporary output', async t => {
  const {root, outDir} = sandbox(t);
  const controller = new AbortController();
  const req = {...initial, outDir, signal: controller.signal};
  const ongoing = buildGame(req);
  controller.abort();
  await assert.rejects(ongoing, {name:'AbortError'});
  await assert.rejects(buildGame(req), {name:'AbortError'});
  assert.deepEqual(readdirSync(root), []);
});

test('invalid program, immediate loss and inert stage fail closed', async t => {
  const {root, outDir} = sandbox(t);
  for (const [program, code] of [
    ['invalid source', 'ZGIS_CHECK'],
    ['module game.main; export fn main(): i32 { emit(20,1); return 0; }', 'ZGIS_TEST'],
    ['module game.main; export fn main(): i32 { return input(1); }', 'ZGIS_INPUT'],
  ]) {
    const text = modify((_, p) => p[0].content = program);
    await assert.rejects(buildGame({...initial, text, outDir}), {code});
    assert.deepEqual(readdirSync(root), []);
  }
});

test('revocation and cancellation after SDK verification prevent publication', async t => {
  const { root, outDir } = sandbox(t);
  const controller = new AbortController();
  const req = {...initial, outDir, signal:controller.signal};
  let calls = 0;
  const beforePublish = async () => {
    calls++;
    assert.equal(existsSync(outDir), false);
    const [staging] = readdirSync(root);
    assert.equal(existsSync(join(root, staging, 'dist/web/game.zwf')), true);
    assert.equal(existsSync(join(root, staging, '.zgis')), false);
    if (calls === 1) throw Object.assign(new Error('Profile changed'), { code: 'CHANGED' });
    if (calls === 2) return false;
    controller.abort();
  };
  await assert.rejects(buildGame({...req, beforePublish}), { code: 'CHANGED' });
  await assert.rejects(buildGame({...req, beforePublish}), { code: 'ZGIS_CONSENT' });
  await assert.rejects(buildGame({...req, beforePublish}), { name: 'AbortError' });
  assert.equal(calls, 3);
  assert.deepEqual(readdirSync(root), []);
});

test('the signed ZWF runs and matches the exported player; exercise both endings and restart', async t => {
  const {root, outDir} = sandbox(t);
  const built = await buildGame({...initial, outDir});
  const sdk = (...args) => JSON.parse(execFileSync(process.execPath, [sdkBin, '--json', ...args],
    {cwd:outDir, timeout:15000, encoding:'utf8'}));
  assert.equal(built.directory, outDir);
  assert.equal(built.sdkVersion, SDK_VERSION);
  assert.equal(built.ticks, 6);
  assert.equal(built.direction, 'right');
  assert.equal(sha(readFileSync(built.zwf)), built.sha256);
  assert.equal(sha(readFileSync(join(built.webDir,'game.zwf'))), built.sha256);
  assert.equal(JSON.parse(readFileSync(join(built.webDir,'player.json'))).sha256, built.sha256);
  assert.equal(JSON.parse(readFileSync(join(outDir,'dist/aist.json'))).sha256, built.sha256);
  assert.equal(existsSync(join(outDir,'.zgis')), false);
  assert.equal(existsSync(join(built.webDir,'LICENSE')), true);
  assert.equal(existsSync(join(built.webDir,'THIRD_PARTY_NOTICES')), true);
  assert.deepEqual(readdirSync(root), ['game']);
  for (const [name, content] of parseGame(demoText).files) {
    assert.equal(readFileSync(join(outDir,name),'utf8'), content);
  }
  const key = ['--key','dist/public.pem'];
  assert.equal(sdk('inspect',built.zwf,...key).verified, true);
  const replay = sdk('run',built.zwf,'0','1','--ticks','81',...key);
  assert.equal(replay.ticks[80].state.lost, 1);
  const tick = (inputs, repeat, state) => ({inputs, repeat, expect:{state}});
  const left = [1], right = [0,1], touchLeft = [0,0,0,0,1], touchRight = [0,0,0,0,0,1];
  writeFileSync(join(outDir,'tests/outcomes.test.json'), JSON.stringify({
    name:'Collect three stars with keyboard and touch, restart, miss, restart',
    ticks:[
      tick([], 120, {x:148, score:0, clock:0}),
      tick(left, 36, {x:40}), tick([], 45, {score:1}),
      tick(touchRight, 72, {x:256}), tick([],9,{score:2}),
      tick(touchLeft,36,{x:148}), tick([],45,{score:3, won:1, lost:0}),
      tick(right,1,{score:0, won:0, lost:0, clock:0}),
      tick(right,81,{score:0, lost:1}),
      tick(touchLeft,10,{lost:1}), tick([],1,{held:0}),
      tick(touchRight,1,{lost:0, x:148, clock:0}),
    ],
  }));
  assert.equal(sdk('test').results.every(r => r.passed), true);
  const modified = readFileSync(built.zwf);
  modified[modified.length - 1] ^= 1;
  const config = JSON.parse(readFileSync(join(built.webDir, 'player.json')));
  const keyForPlayer = await crypto.subtle.importKey('spki', Buffer.from(config.publicKey, 'base64'),
    'Ed25519', false, ['verify']);
  const opened = await openPackage(modified,{resolveKey:() => keyForPlayer});
  await assert.rejects(opened.readChunk(opened.manifest.extensions['zgis.webStage']), {code:'InvalidChunk'});
  const idOffset = modified.indexOf(built.gameId);
  assert.ok(idOffset > 0);
  modified[idOffset] ^= 1;
  writeFileSync(join(outDir,'invalid.zwf'), modified);
  assert.throws(() => sdk('run','invalid.zwf',...key));
});
