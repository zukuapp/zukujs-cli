// SPDX-License-Identifier: Apache-2.0
// Synthetic auth server, disposable keys and a real 127.0.0.1 callback.
// No user credentials, API key, provider traffic or inference costs.
import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { chmod, link, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { hostname, tmpdir } from 'node:os';
import { status, login, logout, models, generate } from './siwc.mjs';
import { runAist } from '../index.mjs';
import { demoText } from '../pipeline/index.mjs';
import { produce } from '../runtime.mjs';
import { existsSync } from 'node:fs';

const posix = typeof process.getuid === 'function';
const test = (name, body) => nodeTest(name, { skip: !posix }, body);
if (!posix) nodeTest('fail closed without a POSIX secret store', async () => {
  await assert.rejects(status(), { code: 'UNSAFE_STORE' });
});

const issuer = 'https://auth.openai.com';
const resource = 'https://api.openai.com/v1';
const tokenUrl = issuer + '/api/accounts/oauth/token';
const revokeUrl = issuer + '/api/accounts/oauth/revoke';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const kid = 'synthetic';
const encode = part => Buffer.from(JSON.stringify(part)).toString('base64url');
const app = { model: 'test-a', instructions: 'Synthetic ZGIS only', input: '테스트', consent: true };
const loopback = globalThis.fetch;

function sse(frames) {
  const data = Buffer.from(frames.map(f => 'data: ' + (typeof f === 'string' ? f : JSON.stringify(f)) + '\r\n\r\n').join(''));
  const body = new ReadableStream({
    start(c) {
      for (let i = 0; i < data.length; i += 7) c.enqueue(data.subarray(i, i + 7));
      c.close();
    }
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
}
function completed(text = '게임') {
  return { type: 'response.completed', response: { status: 'completed',
    usage: { input_tokens: 11, output_tokens: 3, other: 'filtered' },
    output: [{ type: 'reasoning' }, { role: 'assistant', type: 'message', status: 'completed',
      content: [{ type: 'output_text', text }] }] } };
}
function phased(...messages) {
  const terminal = completed();
  terminal.response.output = messages;
  return terminal;
}
function message(id, phase, text) {
  return { type: 'message', id, phase, role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text }] };
}
function fragment(output_index, item_id, delta) {
  return { type: 'response.output_text.delta', output_index, item_id, content_index: 0, delta };
}
async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'zuku-local-'));
  const previousHome = process.env.HOME;
  process.env.HOME = home;
  const dir = join(home, '.zuku', 'siwc');
  const file = join(dir, 'accounts.json');
  const f = { dir, file, history: [], auth: [], token: {}, claims: {}, callbacks: [], response: () => sse([completed()]) };
  t.after(async () => {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    await rm(home, { recursive: true, force: true });
  });
  f.open = async href => {
    const url = new URL(href);
    assert.equal(url.origin + url.pathname, issuer + '/api/accounts/authorize');
    const auth = Object.fromEntries(url.searchParams);
    f.auth.push(auth);
    const cb = new URL(auth.redirect_uri);
    assert.equal(cb.hostname, '127.0.0.1');
    assert.equal(cb.protocol, 'http:');
    assert.equal(cb.pathname, '/auth/callback');
    cb.search = new URLSearchParams({ state: auth.state, code: 'code',
      ...(auth.client_id === 'dynamic_agent_client' ? { client_id: 'client-A' } : {}), ...f.params }).toString();
    if (f.before) await f.before(cb);
    f.callbacks.push(await loopback(cb));
  };
  f.connect = (options = {}) => login({ open: f.open, ...options });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    f.history.push({ url, ...options });
    assert.equal(options.redirect, 'error');
    if (url === issuer + '/.well-known/openid-configuration') {
      return Response.json({ issuer, revocation_endpoint: f.revokeUrl || revokeUrl });
    }
    if (url === revokeUrl) return new Response('');
    if (url === issuer + '/.well-known/jwks.json') {
      return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }] });
    }
    if (url === tokenUrl) {
      if (f.tokenError) return Response.json({ error: f.tokenError }, { status: 400 });
      const auth = f.auth.at(-1);
      const fields = Object.fromEntries(options.body);
      const now = Math.floor(Date.now() / 1000);
      const payload = { iss: issuer, sub: 'identity-A', aud: fields.client_id, nonce: auth.nonce,
        exp: now + 3600, iat: now, ...f.claims };
      const data = encode({ kid, alg: 'RS256' }) + '.' + encode(payload);
      const signature = sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url');
      return Response.json({ access_token: 'synthetic-access', refresh_token: 'synthetic-refresh',
        token_type: 'Bearer', id_token: data + '.' + (f.invalid ? 'AAAA' : signature),
        scope: auth.scope, expires_in: 3600, ...f.token });
    }
    if (url === resource + '/models') return Response.json({ models: [
      { slug: 'test-hidden', visibility: 'hide' },
      { slug: 'test-a', display_name: 'Test A', visibility: 'list', internal: true }
    ] });
    if (url === resource + '/responses') return f.response(options);
    throw new Error('Unexpected outbound request');
  });
  return f;
}

test('PKCE, state rejection, OIDC, private storage and user-visible model catalog', async t => {
  const f = await fixture(t);
  f.before = async cb => {
    const invalid = new URL(cb);
    invalid.searchParams.append('state', 'bogus');
    assert.equal((await loopback(invalid)).status, 400);
    invalid.searchParams.set('state', 'bogus');
    assert.equal((await loopback(invalid)).status, 400);
    assert.equal(f.history.length, 0);
  };
  assert.deepEqual(await status(), { profile: 'default', signedIn: false, planEnabled: false, profiles: [] });
  assert.deepEqual(await f.connect(), { profile: 'default', signedIn: true, planEnabled: true, profiles: ['default'], firstUse: true });
  const auth = f.auth[0];
  assert.equal(auth.client_id, 'dynamic_agent_client');
  assert.equal(auth.agent_name_hint, 'ZUKU Aist');
  assert.equal(auth.resource, resource);
  assert.match(auth.ext_agent_host_id, /^urn:uuid:[a-f0-9-]+$/);
  assert.equal(auth.code_challenge_method, 'S256');
  assert.match(auth.scope, /chatgpt\.tokens\.use\.direct/);
  const grant = Object.fromEntries(f.history[0].body);
  assert.equal(grant.client_id, 'client-A');
  assert.equal(grant.redirect_uri, auth.redirect_uri);
  assert.equal(grant.resource, auth.resource);
  assert.equal(grant.grant_type, 'authorization_code');
  assert.equal(createHash('sha256').update(grant.code_verifier).digest('base64url'), auth.code_challenge);
  assert.equal((await stat(f.dir)).mode & 0o777, 0o700);
  assert.equal((await stat(f.file)).mode & 0o777, 0o600);
  assert.deepEqual(await models(), [{ slug: 'test-a', display_name: 'Test A' }]);
  assert.equal(f.history.at(-1).headers.Authorization, 'Bearer synthetic-access');
});

test('decline, invalid registration and launcher errors never exchange a code', async t => {
  const f = await fixture(t);
  f.params = { error: 'access_denied' };
  await assert.rejects(f.connect(), { code: 'DENIED' });
  f.params = { client_id: 'dynamic_agent_client' };
  await assert.rejects(f.connect(), { code: 'IDENTITY' });
  await assert.rejects(login({ open: () => { throw Error('sensitive detail'); } }), { code: 'BROWSER' });
  assert.equal(f.history.length, 0);
  assert.equal((await status()).signedIn, false);
});

test('canceling login shuts down the loopback listener without exchanging a code', async t => {
  const f = await fixture(t);
  const controller = new AbortController();
  let callback;
  await assert.rejects(login({
    signal: controller.signal,
    open: async url => {
      callback = new URL(url).searchParams.get('redirect_uri');
      controller.abort();
    }
  }), { code: 'CANCELLED' });
  assert.equal(new URL(callback).hostname, '127.0.0.1');
  await assert.rejects(loopback(callback));
  assert.equal(f.history.length, 0);
  assert.equal((await status()).signedIn, false);
});

test('reject forged, expired, wrong issuer, nonce, authorized party or audience without activation', async t => {
  const f = await fixture(t);
  f.invalid = true;
  await assert.rejects(f.connect(), { code: 'IDENTITY' });
  f.invalid = false;
  for (const claims of [{ exp: 1 }, { iss: 'https://example.invalid' }, { aud: 'B' }, { nonce: 'B' },
    { aud: ['client-A', 'B'] }, { azp: 'B' }, { iat: 999999999999 }]) {
    f.claims = claims;
    await assert.rejects(f.connect(), { code: 'IDENTITY' });
  }
  assert.equal((await status()).signedIn, false);
});

test('identity-only approval preserves sign-in, requires reconsent and keeps host and registration', async t => {
  const f = await fixture(t);
  f.token.scope = 'openid email profile';
  const initial = await f.connect();
  assert.equal(initial.signedIn, true);
  assert.equal(initial.planEnabled, false);
  await assert.rejects(generate(app), { code: 'PLAN' });
  assert.equal(f.history.length, 2);
  f.token = {};
  assert.equal((await f.connect({ reconsent: true })).firstUse, true);
  assert.equal(f.auth[1].prompt, 'consent');
  assert.equal(f.auth[1].client_id, 'client-A');
  assert.equal(f.auth[1].ext_agent_host_id, f.auth[0].ext_agent_host_id);
  assert.notEqual(f.auth[1].nonce, f.auth[0].nonce);
  assert.notEqual(f.auth[1].state, f.auth[0].state);
  assert.equal(f.auth[1].agent_name_hint, undefined);
  f.claims.sub = 'other';
  await assert.rejects(f.connect(), { code: 'IDENTITY' });
  f.claims = {};
  f.params = { client_id: 'client-B' };
  await assert.rejects(f.connect(), { code: 'IDENTITY' });
  assert.equal((await status()).planEnabled, true);
});

test('ID-token-only login stays usable for identity, never grants inference', async t => {
  const f = await fixture(t);
  f.token = { scope: 'openid', refresh_token: null, access_token: null };
  const active = await f.connect();
  assert.equal(active.signedIn, true);
  assert.equal(active.planEnabled, false);
  await assert.rejects(generate(app), { code: 'PLAN' });
});

test('expired authorization code gets one fresh attempt bound to issued client', async t => {
  const f = await fixture(t);
  f.tokenError = 'invalid_grant';
  await assert.rejects(f.connect(), { code: 'SIGN_IN' });
  assert.equal(f.auth.length, 2);
  assert.equal(f.auth[1].client_id, 'client-A');
  assert.notEqual(f.auth[0].code_challenge, f.auth[1].code_challenge);
  assert.equal((await status()).signedIn, false);
});

test('a crashed process cannot leave an unusable account lock', async t => {
  const f = await fixture(t);
  await f.connect();
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  const host = createHash('sha256').update(hostname()).digest('hex').slice(0, 16);
  await mkdir(join(f.dir, 'writing', [host, dead, 'Q'.repeat(43)].join('.')), { recursive: true, mode: 0o700 });
  assert.equal((await models())[0].slug, app.model);
});

test('profile isolation, revocation, stable labels and local sign-out even if discovery is unsafe', async t => {
  const f = await fixture(t);
  await f.connect();
  f.params = { client_id: 'client-B' };
  await f.connect({ profile: 'other' });
  assert.deepEqual((await status()).profiles, ['default', 'other']);
  assert.deepEqual(await logout(), { revoked: true });
  assert.equal(f.history.at(-1).url, revokeUrl);
  assert.deepEqual(Object.fromEntries(f.history.at(-1).body), {
    token: 'synthetic-refresh', token_type_hint: 'refresh_token', client_id: 'client-A'
  });
  assert.equal((await status()).signedIn, false);
  assert.equal((await status({ profile: 'other' })).signedIn, true);
  f.revokeUrl = 'https://example.invalid/redirect';
  assert.deepEqual(await logout({ profile: 'other' }), { revoked: false });
  assert.doesNotMatch(await readFile(f.file, 'utf8'), /synthetic-|identity-A.*tokens/);
  f.params = {};
  assert.equal((await f.connect()).firstUse, false);
  assert.equal(f.auth.at(-1).client_id, 'client-A');
});

test('near-expiry concurrent refresh rotates once and uses only the replacement grant', async t => {
  const f = await fixture(t);
  f.token.expires_in = 3;
  await f.connect();
  f.token = { access_token: 'new-access', refresh_token: 'new-refresh' };
  await Promise.all([models(), models()]);
  const grants = f.history.filter(r => r.url === tokenUrl);
  assert.equal(grants.length, 2);
  assert.deepEqual(Object.fromEntries(grants[1].body), { grant_type: 'refresh_token',
    client_id: 'client-A', resource, refresh_token: 'synthetic-refresh' });
  assert.equal(f.history.at(-1).headers.Authorization, 'Bearer new-access');
  assert.doesNotMatch(await readFile(f.file, 'utf8'), /synthetic-/);
});

test('terminal refresh failure clears stale grant, without replacing the account', async t => {
  const f = await fixture(t);
  f.token.expires_in = 1;
  await f.connect();
  f.tokenError = 'invalid_grant';
  await assert.rejects(models(), { code: 'SIGN_IN' });
  assert.deepEqual(await status(), { profile: 'default', signedIn: false, planEnabled: false, profiles: ['default'] });
  assert.doesNotMatch(await readFile(f.file, 'utf8'), /synthetic-/);
});

test('explicit per-request consent, model allowlist and one completed direct SSE response', async t => {
  const f = await fixture(t);
  await f.connect();
  await assert.rejects(generate({ ...app, consent: 'yes' }), { code: 'CONSENT' });
  await assert.rejects(generate({ ...app, model: 'test-hidden' }), { code: 'MODEL' });
  assert.equal(f.history.length, 3);
  f.response = () => sse([{ type: 'response.output_text.delta', delta: '게임' }, completed(), '[DONE]']);
  const result = await generate(app);
  assert.deepEqual(result, { text: '게임', model: 'test-a', status: 'completed', usage: { input_tokens: 11, output_tokens: 3 } });
  const request = f.history.at(-1);
  assert.equal(request.url, resource + '/responses');
  assert.equal(request.headers.Authorization, 'Bearer synthetic-access');
  assert.deepEqual(JSON.parse(request.body), { model: 'test-a', instructions: app.instructions,
    input: [{ role: 'user', content: app.input }], store: false, stream: true });
});

test('only the final answer survives interleaved commentary, reasoning and indexed text fragments', async t => {
  const f = await fixture(t);
  await f.connect();
  const terminal = phased({ type: 'reasoning' }, message('first', 'commentary', '시작합니다.'),
    { type: 'reasoning' }, message('second', 'commentary', '잠시만요.'),
    message('answer', 'final_answer', '게임'));
  f.response = () => sse([
    fragment(1, 'first', '시작'), fragment(1, 'first', '합니다.'),
    fragment(3, 'second', '잠시'), fragment(4, 'answer', '게'),
    fragment(3, 'second', '만요.'), fragment(4, 'answer', '임'), terminal, '[DONE]'
  ]);
  const reply = await generate(app);
  assert.equal(reply.text, '게임');
  assert.doesNotMatch(JSON.stringify(reply), /시작|잠시/);
  f.response = () => sse([terminal]);
  assert.equal((await generate(app)).text, '게임');
});

test('a single final message supports nullable, explicit and omitted phases, with or without indexes', async t => {
  const f = await fixture(t);
  await f.connect();
  for (const phase of [null, 'final_answer', undefined]) {
    const terminal = phased(message('answer', phase, '게임'));
    for (const frames of [[terminal], [fragment(0, 'answer', '게임'), terminal],
      [fragment(undefined, undefined, '게'), fragment(undefined, undefined, '임'), terminal]]) {
      f.response = () => sse(frames);
      assert.equal((await generate(app)).text, '게임');
    }
  }
});

test('reject commentary-only, ambiguous, refused, out-of-order and unfinished answers', async t => {
  const f = await fixture(t);
  await f.connect();
  const note = message('note', 'commentary', '안내');
  const answer = message('answer', 'final_answer', '게임');
  for (const items of [
    [note], [message('note', 'commentary', demoText)], [note, { type: 'reasoning' }],
    [answer, note], [answer, answer], [message('other', null, '게임'), answer],
    [{ ...note, status: 'in_progress' }, answer], [{ ...note, role: 'user' }, answer],
    [{ ...note, content: [{ type: 'refusal' }] }, answer], [{ type: 'function_call' }, answer],
    [{ ...answer, phase: 'unknown' }], [note, { ...answer, status: 'incomplete' }],
    [note, { ...answer, content: [{ type: 'refusal' }] }]
  ]) {
    f.response = () => sse([phased(...items)]);
    await assert.rejects(generate(app), { code: 'INCOMPLETE' });
  }
});

test('reject fragments bound to the wrong output, id, content or text even with a completed event', async t => {
  const f = await fixture(t);
  await f.connect();
  const terminal = phased({ type: 'reasoning' }, message('note', 'commentary', '안내'),
    message('answer', 'final_answer', '게임'));
  const valid = fragment(2, 'answer', '게임');
  for (const fragments of [
    [fragment(1, 'note', '안내')], [fragment(1, 'note', '다름'), valid],
    [fragment(2, 'answer', '다름')], [fragment(2, 'note', '게임')],
    [fragment(2, 'answer', '게'), fragment(2, 'other', '임')],
    [fragment(undefined, undefined, '게임')], [fragment(0, undefined, '게임'), valid],
    [fragment(3, undefined, '게임'), valid], [{ ...valid, content_index: 1 }],
    ...[-1, 1.5, null, '2'].map(index => [fragment(index, 'answer', '게임')])
  ]) {
    f.response = () => sse([...fragments, terminal]);
    await assert.rejects(generate(app), { code: 'INCOMPLETE' });
  }
});

test('no result on truncated, malformed, conflicting, failed, refused or duplicate events', async t => {
  const f = await fixture(t);
  await f.connect();
  const refusal = completed(), incomplete = completed();
  refusal.response.output[1].content[0].type = 'refusal';
  incomplete.response.status = 'incomplete';
  const delta = { type: 'response.output_text.delta', delta: 'other' };
  for (const frames of [[delta], ['[DONE]'], [delta, completed()], ['{bad'], [refusal], [incomplete],
    [{ type: 'error' }], [{ type: 'response.failed' }, completed()], [{ type: 'response.incomplete' }],
    [completed(), completed()], [completed(), { type: 'response.cancelled' }]]) {
    f.response = () => sse(frames);
    await assert.rejects(generate(app), { code: 'INCOMPLETE' });
  }
});

test('the non-serialized pre-commit check rejects logout or reauthorization during a build', async t => {
  const f = await fixture(t);
  await f.connect();
  const reply = await generate(app);
  await reply.beforePublish();
  assert.equal(Object.getOwnPropertyDescriptor(reply, 'beforePublish').enumerable, false);
  assert.doesNotMatch(JSON.stringify(reply), /beforePublish|session|synthetic-|identity-A/);
  const controller = new AbortController();
  const cancelled = await generate({ ...app, signal: controller.signal });
  controller.abort();
  await assert.rejects(cancelled.beforePublish(), { code: 'CANCELLED' });
  await logout();
  await assert.rejects(reply.beforePublish(), { code: 'CHANGED' });
  await f.connect();
  await assert.rejects(reply.beforePublish(), { code: 'CHANGED' });
});

test('quota, canceled request and concurrent logout stop inference without fallback', async t => {
  const f = await fixture(t);
  await f.connect();
  f.response = () => Response.json({ error: { code: 'subscription_sharing_usage_limit_exceeded',
    message: 'sensitive' } }, { status: 429 });
  await assert.rejects(generate(app), e => e.code === 'LIMIT' && !e.message.includes('sensitive'));
  await assert.rejects(generate({ ...app, signal: AbortSignal.abort() }), { code: 'CANCELLED' });
  assert.equal(f.history.filter(r => r.url.endsWith('/responses')).length, 1);
  f.response = async () => { await logout(); return sse([completed()]); };
  await assert.rejects(generate(app), { code: 'CANCELLED' });
});

test('fail closed on unsafe permissions, symbolic links, bad profile and corrupt store', async t => {
  const f = await fixture(t);
  await assert.rejects(status({ profile: '../a' }), { code: 'BAD_PROFILE' });
  await f.connect();
  await chmod(f.dir, 0o755);
  await assert.rejects(status(), { code: 'UNSAFE_STORE' });
  await chmod(f.dir, 0o700);
  const linked = join(f.dir, 'linked');
  await link(f.file, linked);
  await assert.rejects(status(), { code: 'UNSAFE_STORE' });
  await rm(linked);
  await chmod(f.file, 0o644);
  await assert.rejects(status(), { code: 'UNSAFE_STORE' });
  await chmod(f.file, 0o600);
  await writeFile(f.file, '{');
  await assert.rejects(status(), { code: 'UNSAFE_STORE' });
  await rm(f.file);
  await symlink('no-file', f.file);
  await assert.rejects(status(), { code: 'UNSAFE_STORE' });
});

test('synthetic SIWC login and direct SSE through CLI to signed, playable ZWF, plus logout', async t => {
  const f = await fixture(t);
  const invoke = async (args, expected = 0) => {
    let output = '', errors = '';
    const exit = await runAist(args, {
      open: f.open,
      cwd: process.env.HOME,
      json: true,
      stdout: { write(s) { output += s; } },
      stderr: { write(s) { errors += s; } }
    });
    assert.doesNotMatch(output + errors, /synthetic-|identity-A|client-A|urn:uuid|[?&]state=/);
    assert.equal(exit, expected, errors);
    return expected ? undefined : JSON.parse(output).data;
  };
  const active = await invoke(['login', 'chatgpt']);
  assert.equal(active.planEnabled, true);
  assert.equal((await invoke(['models']))[0].slug, app.model);
  const command = ['create', app.input, '--model', app.model, '--out', 'test', '--use-chatgpt-plan'];
  f.response = () => sse([{type:'response.failed'}]);
  await invoke(command, 1);
  assert.equal(existsSync(join(process.env.HOME, 'test')), false);
  f.response = () => sse([phased(message('note', 'commentary', demoText))]);
  await invoke(command, 1);
  assert.equal(existsSync(join(process.env.HOME, 'test')), false);
  f.response = () => sse([fragment(0, 'note', '준비'), fragment(1, 'answer', demoText),
    phased(message('note', 'commentary', '준비'), message('answer', 'final_answer', demoText))]);
  const result = await invoke(command);
  assert.equal(result.status, 'completed');
  assert.equal(result.model, app.model);
  assert.equal(result.sdkVersion, '27.261207.3');
  assert.equal(createHash('sha256').update(await readFile(result.zwf)).digest('hex'), result.sha256);
  assert.equal(existsSync(join(process.env.HOME, 'test', '.zgis')), false);
  assert.equal((await invoke(['logout', 'chatgpt'])).revoked, true);
  assert.equal((await invoke(['status'])).signedIn, false);
});

test('the real SDK discards the entire staged game if the account disconnects after a complete response', async t => {
  const f = await fixture(t);
  await f.connect();
  f.response = () => sse([completed(demoText)]);
  const workspace = join(process.env.HOME, 'games');
  await mkdir(workspace, { mode: 0o700 });
  const outDir = join(workspace, 'cancelled');
  const disconnected = {
    async generate(options) {
      const reply = await generate(options);
      await logout();
      return reply;
    }
  };
  await assert.rejects(produce({ prompt: app.input, model: app.model, consent: true, outDir }, disconnected),
    { code: 'CHANGED' });
  assert.deepEqual(await readdir(workspace), []);
});
