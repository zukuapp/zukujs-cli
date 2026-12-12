// SPDX-License-Identifier: Apache-2.0
// Independent offline checks of the local Aist bridge. No real account or remote endpoint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startWeb } from '../aist/server.mjs';
import { runAist } from '../aist/index.mjs';
import { produce, report } from '../aist/runtime.mjs';
import { demoText } from '../aist/pipeline/index.mjs';

async function project(t) {
  const base = await mkdtemp(join(tmpdir(), 'aist-check-'));
  t.after(() => rm(base, { recursive:true, force:true }));
  return base;
}

async function bridge(t, provider = {}) {
  const cwd = await project(t);
  let clock = 10000;
  const permissions = [];
  const state = { allow: true };
  const local = await startWeb({ cwd, provider, now: () => clock,
    approve: async (code, signal) => {
      permissions.push(code);
      return state.allow && !signal.aborted;
    },
    open: async () => { throw Error('Unexpected launcher'); },
  });
  t.after(() => local.close());
  const {origin} = local;
  assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
  let session;
  const post = (name, counter, data = {}, extra = {}) => fetch(origin + '/api/' + name, {
    method:'POST', headers:{ origin,'content-type':'application/json',
      ...(session ? { authorization: 'Bearer ' + session } : {}),
      ...(counter ? {'x-aist-counter':String(counter)} : {}), ...extra },
    body: JSON.stringify(data), signal: AbortSignal.timeout(10000),
  });
  const pair = async () => {
    const response = await post('pair');
    assert.equal(response.status,200);
    const events = (await response.text()).trim().split('\n').map(x => JSON.parse(x));
    assert.equal(events.length, 2);
    const [{code}, decision] = events;
    assert.match(code,/^\d{6}$/);
    assert.equal(permissions.at(-1),code);
    if (state.allow) {
      assert.match(decision.id,/^[a-zA-Z0-9_-]{43}$/);
      session = decision.id;
    } else assert.deepEqual(decision,{denied:true});
  };
  return {origin, post, pair, permissions, state, cwd, expire() {clock += 15 * 60 * 1000;} };
}

test('local CLI rejects incorrect input and redacts foreign exceptions', async () => {
  for (const args of [['web','--host','localhost'], ['web','--port','65536'], ['web','--key','key'],
    ['create','game','--out','one','--out','two'], ['login','chatgpt','--profile','../other'], ['constructor']]) {
    let log = '';
    const sink = {write: text => {log += text;}};
    const code = await runAist(args, {json:true, stdout:sink, stderr:sink});
    assert.equal(code, 2);
    assert.equal(JSON.parse(log).error.code, 'INVALID_INPUT');
  }
  const error = Object.assign(new Error('synthetic-secret'), {code:'EEXIST',syscall:'open'});
  assert.doesNotMatch(JSON.stringify(report(error)), /synthetic-secret/);
});

test('no invocation or draft without explicit consent and confirmed completion', async t => {
  const root = await project(t);
  const request = {outDir:join(root,'new'), model:'model-x', prompt:'새 게임'};
  let calls = 0;
  const provider = {generate:async () => {
    calls++;
    return {status:'incomplete',text:demoText};
  }};
  for (const consent of ['true', 1, null, false]) {
    await assert.rejects(produce({...request,consent},provider),{code:'CONSENT'});
  }
  assert.equal(calls,0);
  await assert.rejects(produce({...request,consent:true},provider),{code:'INCOMPLETE_GAME'});
  assert.equal(calls,1);
  assert.deepEqual(await readdir(root),[]);
});

test('runtime checks the account revision again between generation and publish', async t => {
  const root = await project(t);
  let checked = false;
  const provider = {generate: async () => Object.defineProperty({status:'completed', text:demoText},
    'beforePublish', {enumerable:false, value: async () => {
      checked = true;
      throw Object.assign(new Error('New session'), {code:'CHANGED'});
    }})};
  await assert.rejects(produce({outDir:join(root,'new'), model:'model-x', prompt:'새 게임', consent:true},
    provider), {code:'CHANGED'});
  assert.equal(checked,true);
  assert.deepEqual(await readdir(root),[]);
});

test('pairing requires same origin and approval, expires and cannot be replayed', async t => {
  let statuses = 0;
  const f = await bridge(t,{status:async () => ({signedIn:false, n:++statuses})});
  for (const headers of [{origin:'https://example.invalid'}, {origin:'null'},
    {'sec-fetch-site':'cross-site'}, {origin:''}]) {
    assert.equal((await f.post('pair',0,{},headers)).status,403);
  }
  assert.equal(f.permissions.length,0);
  assert.equal((await f.post('status',1)).status,401);
  f.state.allow = false;
  await f.pair();
  assert.equal((await f.post('status',1)).status,401);
  f.state.allow = true;
  await f.pair();
  assert.equal((await f.post('pair')).status,409);
  assert.equal((await f.post('status',1,{}, {authorization:'Bearer invalid'})).status,401);
  assert.equal((await f.post('status',1,{profile:'other'})).status,400);
  assert.equal((await f.post('status',1,{}, {'content-type':'text/plain'})).status,400);
  assert.equal((await f.post('status',1,[])).status,400);
  assert.equal((await f.post('create',1,{prompt:'x'.repeat(24576)})).status,400);
  assert.equal((await f.post('create',1,{outDir:'other'})).status,400);
  assert.equal((await f.post('constructor',1)).status,400);
  assert.equal((await f.post('status',2)).status,409);
  assert.equal((await f.post('status',1)).status,200);
  assert.equal((await f.post('status',1)).status,409);
  f.expire();
  assert.equal((await f.post('status',2)).status,401);
  assert.equal(statuses,1);
  await f.pair();
  assert.equal((await f.post('disconnect',1)).status,200);
  assert.equal((await f.post('status',2)).status,401);
});

test('session approval is distinct from login and inference consent; cancel before draft', {timeout:15000}, async t => {
  const entered = Promise.withResolvers();
  let generations = 0, logins = 0;
  const f = await bridge(t,{
    login: async () => {logins++;return {};},
    generate: async ({signal,profile}) => {
      generations++;
      entered.resolve(profile);
      await new Promise(done => signal.addEventListener('abort',done,{once:true}));
      return { status:'completed', text:demoText };
    },
  });
  await f.pair();
  assert.equal((await f.post('login',1,{accept:1})).status,422);
  const data = {model:'synthetic',prompt:'테스트'};
  assert.equal((await f.post('create',2,{...data,consent:'true'})).status,422);
  assert.equal(logins + generations,0);
  const active = f.post('create',3,{...data, consent:true});
  assert.equal(await entered.promise, 'default');
  assert.equal((await f.post('cancel',4)).status,200);
  const cancelled = await active;
  assert.equal(cancelled.status,422);
  assert.equal((await cancelled.json()).code,'CANCELLED');
  assert.equal(generations,1);
  assert.deepEqual(await readdir(f.cwd),[]);
});

test('offline game preview has independent origin, constrained snapshot and no account access', async t => {
  const f = await bridge(t);
  const base = await fetch(f.origin);
  assert.equal(base.status,200);
  assert.match(base.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.equal(base.headers.get('access-control-allow-origin'),null);
  await f.pair();
  const result = await f.post('demo',1);
  assert.equal(result.status,200);
  const game = await result.json();
  const preview = new URL(game.preview);
  assert.equal(preview.hostname,'127.0.0.1');
  assert.notEqual(preview.origin,f.origin);
  const page = await fetch(preview);
  assert.equal(page.status,200);
  assert.ok(page.headers.get('content-security-policy').includes('frame-ancestors '+f.origin));
  for (const target of ['/api/status','src/main.zs','dist/public.pem','private.pem']) {
    assert.equal((await fetch(new URL(target,preview))).status,404);
  }
  const packageFile = await fetch(new URL('game.zwf',preview));
  const bytes = Buffer.from(await packageFile.arrayBuffer());
  assert.equal(createHash('sha256').update(bytes).digest('hex'), game.sha256);
  assert.deepEqual(bytes,await readFile(join(f.cwd,game.folder,'dist/game.zwf')));
  assert.equal((await f.post('disconnect',2)).status,200);
  assert.equal((await fetch(preview)).status,404);
});

test('official local page remains paired separately from the isolated SIWC application', async t => {
  const { validateActor } = await import('../lib/agent-core/projects.mjs');
  const { createBrowserAdapter } = await import('../lib/browser-adapter/server.mjs');
  const adapter = await createBrowserAdapter({ port: 0, host: { getHealth: async () => ({
    status: 'ready', cliVersion:'0.4.1', studioVersion:'0.4.1', agentVersion:'0.4.1'
  }), getProjects() {}, getProviders() {}, getModels() {}, createSession() {}, input() {} }, approvePairing: async () => false });
  t.after(() => adapter.close());
  for (const origin of ['https://aist.zuku.kr','https://ai.zuzunza.com','https://aist.zuku.kr.invalid','http://aist.zuku.kr']) {
    const allowed = ['https://aist.zuku.kr','https://ai.zuzunza.com'].includes(origin);
    const actor = { kind:'browser', id:'browser', projectHandles:[], origin };
    if (allowed) assert.equal(validateActor(actor),actor);
    else assert.throws(() => validateActor(actor));
    const health = await fetch(adapter.origin+'/v1/health',{headers:{origin}});
    assert.equal(health.status,allowed ? 200 : 403);
    assert.equal(health.headers.get('access-control-allow-origin'),allowed ? origin : null);
    assert.notEqual((await fetch(adapter.origin+'/api/login',{headers:{origin}})).status,200);
  }
});
