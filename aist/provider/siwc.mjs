// SPDX-License-Identifier: Apache-2.0
// ZUKU Aist local Sign in with ChatGPT client. Only the public OpenAI
// authorization, token, discovery and Responses endpoints are used here.
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open as openFile, readdir, rename, rmdir, unlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir, hostname } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const issuer = 'https://auth.openai.com';
const resource = 'https://api.openai.com/v1';
const dynamic = 'dynamic_agent_client';
const direct = 'chatgpt.tokens.use.direct';
const scope = 'openid profile email offline_access resource.invoke ' + direct;
const usageUrl = 'https://chatgpt.com/settings/usage';
const random = () => randomBytes(32).toString('base64url');
const timeout = (signal, ms) => AbortSignal.any([AbortSignal.timeout(ms), ...(signal ? [signal] : [])]);
const profileName = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,31}$/.test(value);
const nonempty = value => typeof value === 'string' && value.length > 0 && value.length <= 65536 && !/\s/.test(value);

const messages = {
  BAD_PROFILE: '프로필 이름은 영문 소문자나 숫자로 시작하고 영문 소문자, 숫자, 밑줄, 붙임표로 32자까지 입력해 주세요.',
  UNSAFE_STORE: 'ChatGPT 로그인 정보를 안전하게 보관할 수 없습니다. 이 기기의 사용자 폴더 권한을 확인해 주세요.',
  BUSY: '다른 창에서 ChatGPT 계정을 변경하고 있습니다. 잠시 후 다시 시도해 주세요.',
  CANCELLED: 'ChatGPT 연결을 중단했습니다.',
  TIMEOUT: '응답 시간이 지났습니다. 다시 시도해 주세요.',
  BROWSER: '이 기기에서 기본 브라우저를 열 수 없습니다. 브라우저 설정을 확인해 주세요.',
  DENIED: 'ChatGPT 연결을 승인하지 않아 로그인을 취소했습니다.',
  SIGN_IN: 'ChatGPT에 다시 로그인해 주세요.',
  IDENTITY: '선택한 ChatGPT 계정을 확인할 수 없습니다. 계정과 프로필을 확인해 주세요.',
  PLAN: '이 프로필에서 ChatGPT 요금제 사용을 승인해 주세요.',
  CONSENT: '이번 요청에 ChatGPT 요금제를 사용하려면 먼저 동의해 주세요.',
  CHANGED: '연결한 ChatGPT 계정이 변경되었습니다. 계정을 확인하고 다시 시도해 주세요.',
  MODEL: '이 계정에서 사용할 수 있는 모델을 선택해 주세요.',
  REQUEST: '생성할 게임의 설명을 확인해 주세요.',
  NETWORK: 'OpenAI에 연결할 수 없습니다. 네트워크를 확인해 주세요.',
  LIMIT: 'ChatGPT 사용 한도에 도달했습니다. 사용량과 앱별 한도를 확인해 주세요. ' + usageUrl,
  FORBIDDEN: '이 계정 또는 워크스페이스에서 ChatGPT 요금제 사용이 제한됩니다.',
  UNAVAILABLE: '지금은 ChatGPT를 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.',
  INCOMPLETE: 'ChatGPT에서 완성된 답변을 받지 못했습니다. 다시 시도해 주세요.'
};
class LocalError extends Error {
  constructor(code, info = {}) { super(messages[code]); this.code = code; Object.assign(this, info); }
}
function check(ok, code) { if (!ok) throw new LocalError(code); }
function checkSignal(signal) {
  if (signal?.aborted) throw new LocalError(signal.reason?.name === 'TimeoutError' ? 'TIMEOUT' : 'CANCELLED');
}

// One atomic snapshot per installation. No credential directory, endpoints or
// token values come from the project, browser payload or other CLI logins.
async function directory(create) {
  const home = homedir();
  check(isAbsolute(home) && process.getuid && constants.O_NOFOLLOW, 'UNSAFE_STORE');
  const base = join(home, '.zuku');
  const dir = join(base, 'siwc');
  for (const path of [home, base, dir]) {
    if (create && path !== home) {
      await mkdir(path, { mode: 0o700 }).catch(e => { if (e.code !== 'EEXIST') throw e; });
    }
    const stat = await lstat(path);
    check(stat.isDirectory() && stat.uid === process.getuid() &&
      !(stat.mode & 0o022) && (path !== dir || (stat.mode & 0o777) === 0o700), 'UNSAFE_STORE');
  }
  return dir;
}

const maxStore = 4 * 1024 * 1024;
async function readStore() {
  let file;
  try {
    const path = join(await directory(false), 'accounts.json');
    file = await openFile(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await file.stat();
    check(stat.isFile() && stat.uid === process.getuid() && stat.nlink === 1 &&
      (stat.mode & 0o777) === 0o600 && stat.size <= maxStore, 'UNSAFE_STORE');
    const data = JSON.parse(await file.readFile('utf8'));
    check(/^urn:uuid:[0-9a-f-]{36}$/.test(data?.host) && Array.isArray(data.accounts) &&
      data.accounts.every(a => profileName(a?.profile) && nonempty(a.session) &&
        (!a.tokens || (nonempty(a.subject) && nonempty(a.clientId) && Array.isArray(a.tokens.scopes)))), 'UNSAFE_STORE');
    return data;
  } catch (e) {
    if (e.code === 'ENOENT') return { accounts: [] };
    throw new LocalError('UNSAFE_STORE');
  } finally { await file?.close(); }
}

async function save(dir, data) {
  const contents = JSON.stringify(data);
  check(Buffer.byteLength(contents) <= maxStore, 'UNSAFE_STORE');
  const tmp = join(dir, '.' + random());
  const file = await openFile(tmp, 'wx', 0o600);
  try {
    try { await file.writeFile(contents); await file.sync(); } finally { await file.close(); }
    await rename(tmp, join(dir, 'accounts.json'));
  } finally { await unlink(tmp).catch(() => {}); }
}

// Rename a *nonempty* directory to acquire the lock atomically. On a crash,
// remove only the unique marker of a confirmed dead local process. A second
// contender cannot remove a replacement lock by using a stale owner's name.
async function locked(dir, fn) {
  const host = createHash('sha256').update(hostname()).digest('hex').slice(0, 16);
  const marker = [host, process.pid, random()].join('.');
  const lock = join(dir, 'writing');
  const candidate = join(dir, '.waiting-' + marker);
  let owned = candidate;
  await mkdir(candidate, { mode: 0o700 });
  try {
    await mkdir(join(candidate, marker), { mode: 0o700 });
    for (let i = 0; ; i++) {
      try { await rename(candidate, lock); owned = lock; break; }
      catch (e) {
        if (!['EEXIST', 'ENOTEMPTY'].includes(e.code)) throw e;
        check(i < 250, 'BUSY');
        const [name] = await readdir(lock).catch(() => []);
        if (name?.startsWith(host + '.') && /^[a-f0-9]{16}\.\d{1,10}\.[\w-]{43}$/.test(name)) {
          const pid = Number(name.split('.')[1]);
          try { process.kill(pid, 0); }
          catch (err) {
            if (err.code === 'ESRCH') await rmdir(join(lock, name)).catch(() => {});
          }
        }
        await delay(50);
      }
    }
    return await fn();
  } finally {
    await rmdir(join(owned, marker)).catch(() => {});
    // Another process may already have replaced the empty directory.
    await rmdir(owned).catch(() => {});
  }
}

// Never hold a lock during interactive login or while streaming a response.
async function update(fn) {
  try {
    const dir = await directory(true);
    return await locked(dir, async () => {
      const data = await readStore();
      return await fn(data, () => save(dir, data));
    });
  } catch (e) {
    if (e instanceof LocalError) throw e;
    throw new LocalError('UNSAFE_STORE');
  }
}

function account(data, profile) {
  check(profileName(profile), 'BAD_PROFILE');
  return data.accounts.find(a => a.profile === profile);
}
function planAllowed(tokens) {
  return !!(tokens && nonempty(tokens.access) && tokens.scopes.includes(direct) && tokens.scopes.includes('resource.invoke'));
}
function summary(data, profile) {
  const tokens = account(data, profile)?.tokens;
  const signedIn = !!tokens && (tokens.expires > Date.now() || !!tokens.refresh);
  return { profile, signedIn, planEnabled: signedIn && planAllowed(tokens),
    profiles: data.accounts.filter(a => a.clientId).map(a => a.profile) };
}
export async function status({ profile = 'default' } = {}) {
  return summary(await readStore(), profile);
}

const terminalRefresh = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired',
  'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']);
async function request(url, options = {}) {
  const signal = timeout(options.signal, url === resource + '/responses' ? 180000 : 10000);
  checkSignal(signal);
  let response;
  try { response = await fetch(url, { ...options, redirect: 'error', signal }); }
  catch { checkSignal(signal); throw new LocalError('NETWORK'); }
  if (response.ok) return response;
  const body = await response.json().catch(() => null);
  const status = response.status;
  const code = body?.error?.code ?? body?.error;
  const error = status === 429 || code === 'subscription_sharing_usage_limit_exceeded' ? 'LIMIT' :
    status === 401 || terminalRefresh.has(code) ? 'SIGN_IN' :
    status === 403 ? 'FORBIDDEN' : status >= 500 ? 'UNAVAILABLE' : 'REQUEST';
  // No provider messages, personal identifiers or response bodies in errors.
  const details = { status, shape: body?.detail ? 'detail' : body?.error ? 'error' : 'other' };
  if (typeof code === 'string' && /^[a-z0-9_]{1,100}$/.test(code)) details.providerCode = code;
  const id = response.headers.get('x-request-id');
  if (id && /^req_[A-Za-z0-9_-]{1,100}$/.test(id)) details.requestId = id;
  throw new LocalError(error, details);
}

async function json(url, options) {
  const response = await request(url, options);
  try { return await response.json(); }
  catch { throw new LocalError('INCOMPLETE'); }
}
const form = (fields, signal) => ({ method: 'POST', body: new URLSearchParams(fields), signal });
const exchange = (fields, signal) => json(issuer + '/api/accounts/oauth/token', form({ ...fields, resource }, signal));

async function identity(token, clientId, nonce, signal) {
  check(nonempty(token) && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token), 'IDENTITY');
  const [header, payload, signature] = token.split('.');
  const jwks = await json(issuer + '/.well-known/jwks.json', { signal });
  try {
    const meta = JSON.parse(Buffer.from(header, 'base64url'));
    check(meta.alg === 'RS256' && nonempty(meta.kid) && !meta.crit, 'IDENTITY');
    const matches = jwks.keys.filter(key => key.kid === meta.kid && key.kty === 'RSA' &&
      (!key.alg || key.alg === 'RS256') && (!key.use || key.use === 'sig'));
    check(matches.length === 1, 'IDENTITY');
    const key = createPublicKey({ format: 'jwk', key: matches[0] });
    check(verify('RSA-SHA256', Buffer.from(header + '.' + payload), key, Buffer.from(signature, 'base64url')), 'IDENTITY');
    const claims = JSON.parse(Buffer.from(payload, 'base64url'));
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const now = Date.now() / 1000;
    check(claims.iss === issuer && nonempty(claims.sub) && aud.includes(clientId) &&
      ((aud.length === 1 && claims.azp === undefined) || claims.azp === clientId) &&
      Number.isFinite(claims.exp) && claims.exp > now &&
      (claims.nbf === undefined || (Number.isFinite(claims.nbf) && claims.nbf <= now + 30)) &&
      Number.isFinite(claims.iat) && claims.iat <= now + 30 &&
      (nonce === undefined || claims.nonce === nonce), 'IDENTITY');
    return { subject: claims.sub, expires: claims.exp * 1000 };
  } catch { throw new LocalError('IDENTITY'); }
}

function credentials(raw, previous, identityExpiry) {
  const scopes = typeof raw?.scope === 'string' ? raw.scope.trim().split(/\s+/) : previous?.scopes ?? [];
  if (!scopes.includes(direct) && !raw?.access_token && identityExpiry) {
    return { scopes, expires: identityExpiry };
  }
  check(typeof raw?.token_type === 'string' && raw.token_type.toLowerCase() === 'bearer' && nonempty(raw.access_token) &&
    Number.isSafeInteger(raw.expires_in) && raw.expires_in > 0 &&
    (!raw.refresh_token || nonempty(raw.refresh_token)) &&
    (!scopes.includes('offline_access') || nonempty(raw.refresh_token)), 'SIGN_IN');
  return { access: raw.access_token, refresh: raw.refresh_token, scopes,
    expires: Date.now() + raw.expires_in * 1000 };
}

function authorize({ open, host, clientId, reconsent, signal }) {
  check(typeof open === 'function', 'BROWSER');
  checkSignal(signal);
  const state = random(), nonce = random(), verifier = random();
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return new Promise((resolve, reject) => {
    const server = createServer({ headersTimeout: 5000, requestTimeout: 5000 });
    let callback, closed = false;
    function done(error, value) {
      if (closed) return;
      closed = true;
      signal.removeEventListener('abort', abort);
      server.close();
      server.closeIdleConnections();
      if (error) reject(error);
      else resolve(value);
    }
    function abort() { done(new LocalError(signal.reason?.name === 'TimeoutError' ? 'TIMEOUT' : 'CANCELLED')); }
    signal.addEventListener('abort', abort, { once: true });
    server.on('error', () => done(new LocalError('BROWSER')));
    server.on('request', (req, res) => {
      const reply = (code, message) => {
        res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Referrer-Policy': 'no-referrer',
          'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", Connection: 'close' });
        res.end(message);
      };
      if (closed || req.method !== 'GET' || req.headers.host !== callback.host || !req.url.startsWith('/auth/callback?')) {
        return reply(404, '연결 주소를 확인해 주세요.');
      }
      const params = new URLSearchParams(req.url.slice(req.url.indexOf('?') + 1));
      if (params.getAll('state').length !== 1 || params.get('state') !== state) {
        return reply(400, '로그인을 시작한 창에서 다시 시도해 주세요.');
      }
      const id = params.has('client_id') ? params.get('client_id') : clientId;
      const code = params.get('code');
      if (params.has('error') || !nonempty(code) || !nonempty(id) || id === dynamic ||
          (clientId && clientId !== id) || params.getAll('code').length !== 1 || params.getAll('client_id').length > 1) {
        reply(400, 'ZUKU Aist에서 연결 결과를 확인해 주세요.');
        return done(new LocalError(params.get('error') === 'access_denied' ? 'DENIED' : 'IDENTITY'));
      }
      reply(200, 'ZUKU Aist로 돌아가서 연결 결과를 확인해 주세요. 이 창은 닫아도 됩니다.');
      done(null, { code, nonce, verifier, callback: callback.href, id });
    });
    server.listen(0, '127.0.0.1', () => {
      if (closed) return;
      callback = new URL('http://127.0.0.1:' + server.address().port + '/auth/callback');
      const auth = new URL(issuer + '/api/accounts/authorize');
      // Omit optional account hints so no token ever appears in argv or browser history.
      auth.search = new URLSearchParams({ client_id: clientId || dynamic,
        ...(!clientId ? { agent_name_hint: 'ZUKU Aist' } : {}), ext_agent_host_id: host,
        response_type: 'code', redirect_uri: callback.href, scope, resource, state, nonce,
        code_challenge_method: 'S256', code_challenge: challenge,
        ...(clientId && reconsent ? { prompt: 'consent' } : {}) }).toString();
      Promise.resolve().then(() => open(auth.href)).catch(() => done(new LocalError('BROWSER')));
    });
  });
}

export async function login({ profile = 'default', open, signal, reconsent = false } = {}) {
  check(profileName(profile), 'BAD_PROFILE');
  signal = timeout(signal, 180000);
  const { host, previous } = await update(async (data, commit) => {
    if (!data.host) { data.host = 'urn:uuid:' + randomUUID(); await commit(); }
    return { host: data.host, previous: account(data, profile) };
  });
  let id = previous?.clientId, raw, nonce;
  for (let attempt = 0; ; attempt++) {
    const auth = await authorize({ open, host, clientId: id, reconsent: reconsent === true, signal });
    id = auth.id;
    nonce = auth.nonce;
    try {
      raw = await exchange({ grant_type: 'authorization_code', client_id: id, code: auth.code,
        code_verifier: auth.verifier, redirect_uri: auth.callback }, signal);
      break;
    } catch (e) {
      // Never replay a used code, retry at most once with fresh PKCE and state.
      if (attempt || e.providerCode !== 'invalid_grant') throw e;
    }
  }
  const { subject, expires } = await identity(raw?.id_token, id, nonce, signal);
  check(!previous?.subject || previous.subject === subject, 'IDENTITY');
  const tokens = credentials(raw, undefined, expires);
  return update(async (data, commit) => {
    checkSignal(signal);
    const current = account(data, profile);
    check(data.host === host && current?.session === previous?.session, 'CHANGED');
    check(!data.accounts.some(a => a.profile !== profile && a.clientId === id), 'IDENTITY');
    const firstUse = planAllowed(tokens) && !previous?.welcomed;
    const next = { profile, subject, clientId: id, session: randomUUID(), tokens,
      welcomed: firstUse || !!previous?.welcomed };
    if (current) Object.assign(current, next);
    else data.accounts.push(next);
    await commit();
    return { ...summary(data, profile), firstUse };
  });
}

async function revoke(clientId, token) {
  if (!token) return true;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const signal = AbortSignal.timeout(5000);
      const endpoint = (await json(issuer + '/.well-known/openid-configuration', { signal })).revocation_endpoint;
      if (endpoint !== issuer + '/api/accounts/oauth/revoke') return false;
      const res = await request(endpoint, form({
        token, token_type_hint: 'refresh_token', client_id: clientId
      }, signal));
      return res.status === 200;
    } catch (e) {
      if (e.status < 500 || attempt) return false;
      await delay(300);
    }
  }
}

const running = new Map();
export async function logout({ profile = 'default' } = {}) {
  check(profileName(profile), 'BAD_PROFILE');
  for (const [controller, name] of running) {
    if (profile === name) controller.abort();
  }
  const previous = await update(async (data, commit) => {
    const entry = account(data, profile);
    if (!data.host) return;
    const active = entry ?? { profile };
    const refresh = active.tokens?.refresh;
    delete active.tokens;
    active.session = randomUUID();
    if (!entry) data.accounts.push(active);
    await commit();
    return { clientId: active.clientId, refresh };
  });
  // The local record cannot be reused while disconnected, even if offline.
  return { revoked: await revoke(previous?.clientId, previous?.refresh) };
}

async function access(profile, signal) {
  return update(async (data, commit) => {
    checkSignal(signal);
    const entry = account(data, profile);
    check(entry?.tokens, 'SIGN_IN');
    check(planAllowed(entry.tokens), 'PLAN');
    if (entry.tokens.expires <= Date.now() + 60000) {
      check(entry.tokens.refresh, 'SIGN_IN');
      try {
        const raw = await exchange({ grant_type: 'refresh_token', client_id: entry.clientId,
          refresh_token: entry.tokens.refresh }, signal);
        if (raw?.id_token) {
          check((await identity(raw.id_token, entry.clientId, undefined, signal)).subject === entry.subject, 'IDENTITY');
        }
        entry.tokens = credentials(raw, entry.tokens);
        await commit();
        check(planAllowed(entry.tokens), 'PLAN');
      } catch (e) {
        if (terminalRefresh.has(e.providerCode) || e.code === 'IDENTITY') {
          delete entry.tokens;
          entry.session = randomUUID();
          await commit();
        }
        throw e;
      }
    }
    return entry;
  });
}

async function current(entry, signal) {
  checkSignal(signal);
  const active = account(await readStore(), entry.profile);
  checkSignal(signal);
  check(active?.session === entry.session && planAllowed(active.tokens), 'CHANGED');
}
const bearer = entry => ({ Authorization: 'Bearer ' + entry.tokens.access });
async function catalog(entry, signal) {
  checkSignal(signal);
  const result = await json(resource + '/models', { headers: bearer(entry), signal });
  check(Array.isArray(result?.models), 'MODEL');
  return result.models.filter(item => item?.visibility === 'list' &&
    typeof item.slug === 'string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(item.slug))
    .map(({ slug, display_name }) => ({
      slug, display_name: typeof display_name === 'string' && /^[^\p{C}]{1,160}$/u.test(display_name) ? display_name : slug
    }));
}

async function useAccount(profile, signal, operation) {
  check(profileName(profile), 'BAD_PROFILE');
  const controller = new AbortController();
  running.set(controller, profile);
  try {
    const linked = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const entry = await access(profile, linked);
    const result = await operation(entry, linked);
    await current(entry, linked);
    return result;
  } finally { running.delete(controller); }
}
export async function models({ profile = 'default', signal } = {}) {
  return useAccount(profile, signal, catalog);
}

// The API's output_index counts every item, including reasoning. Keep it
// intact until the terminal event identifies the phase of each message.
function appendDelta(deltas, event) {
  const { output_index: index, content_index: part, item_id: id, delta } = event;
  check((index === undefined || (Number.isSafeInteger(index) && index >= 0)) &&
    (part === undefined || part === 0) && (id === undefined || nonempty(id)) &&
    typeof delta === 'string', 'INCOMPLETE');
  const chunk = deltas.get(index) ?? { text: '', id };
  check(!chunk.id || !id || chunk.id === id, 'INCOMPLETE');
  chunk.id ??= id;
  chunk.text += delta;
  deltas.set(index, chunk);
}

// Only an explicit response.completed may supply the final source. An
// intermediate commentary message is never an answer, even if it is JSON.
function completion(response, deltas, model) {
  check(response?.status === 'completed' && !response.error && !response.incomplete_details &&
    Array.isArray(response.output), 'INCOMPLETE');
  let text;
  const streamed = deltas.size > 0, unindexed = deltas.has(undefined);
  for (const [index, msg] of response.output.entries()) {
    if (msg?.type === 'reasoning') continue;
    check(text === undefined && msg?.type === 'message' && msg.role === 'assistant' &&
      msg.status === 'completed' && Array.isArray(msg.content) && msg.content.length === 1, 'INCOMPLETE');
    const part = msg.content[0];
    check(part?.type === 'output_text' && typeof part.text === 'string' && part.text.trim(), 'INCOMPLETE');
    // Older single-message streams can lack indexes. With multiple messages
    // no safe assignment is possible, so reject any unindexed fragments.
    const key = unindexed ? undefined : index;
    const chunk = deltas.get(key);
    if (chunk) {
      check((!chunk.id || chunk.id === msg.id) && chunk.text === part.text, 'INCOMPLETE');
      deltas.delete(key);
    }
    if (msg.phase === 'commentary') {
      check(!unindexed, 'INCOMPLETE');
      continue;
    }
    check((msg.phase == null || msg.phase === 'final_answer') && (!streamed || chunk), 'INCOMPLETE');
    text = part.text;
  }
  // Reject orphan deltas, including ones pointing to reasoning or outside output.
  check(text !== undefined && deltas.size === 0, 'INCOMPLETE');
  const usage = {};
  for (const field of ['input_tokens', 'output_tokens']) {
    const n = response.usage?.[field];
    if (Number.isSafeInteger(n) && n >= 0) usage[field] = n;
  }
  return { status: 'completed', text, model, usage };
}
async function readStream(response, model, signal) {
  check(response.body && /^text\/event-stream(?:\s*;|$)/i.test(response.headers.get('content-type')), 'INCOMPLETE');
  let result, finished = false, pending = '', bytes = 0;
  const deltas = new Map();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  function consume(frame) {
    let kind;
    const fields = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith('data:')) fields.push(line.slice(5).replace(/^ /, ''));
      if (line.startsWith('event:')) kind = line.slice(6).trim();
    }
    if (!fields.length) return;
    const data = fields.join('\n');
    check(!finished, 'INCOMPLETE');
    if (data === '[DONE]') {
      check(result, 'INCOMPLETE');
      finished = true;
      return;
    }
    const event = JSON.parse(data);
    check(!result && typeof event?.type === 'string' && (!kind || kind === event.type), 'INCOMPLETE');
    if (event.type === 'error' || event.error || event.type === 'response.failed' ||
      event.type === 'response.incomplete' || event.type === 'response.cancelled' ||
      event.type.startsWith('response.refusal.')) {
      const code = event.code || event.error?.code || event.response?.error?.code;
      throw new LocalError(code === 'subscription_sharing_usage_limit_exceeded' ? 'LIMIT' : 'INCOMPLETE');
    }
    if (event.type === 'response.output_text.delta') appendDelta(deltas, event);
    if (event.type === 'response.completed') result = completion(event.response, deltas, model);
  }
  try {
    for await (const chunk of response.body) {
      checkSignal(signal);
      bytes += chunk.byteLength;
      check(bytes <= 4 * 1024 * 1024, 'INCOMPLETE');
      pending += decoder.decode(chunk, { stream: true });
      const frames = pending.split(/\r?\n\r?\n/);
      pending = frames.pop();
      for (const frame of frames) consume(frame);
    }
    pending += decoder.decode();
    check(!pending.trim() && result, 'INCOMPLETE');
    return result;
  } catch (e) {
    checkSignal(signal);
    if (e instanceof LocalError) throw e;
    throw new LocalError('INCOMPLETE');
  }
}

// A build may run for several seconds after the stream closes. Retain the
// session revision and abort signal for a final check, never the credentials.
function guarded(result, profile, session, signal) {
  return Object.defineProperty(result, 'beforePublish', {
    enumerable: false, value: async () => current({ profile, session }, signal)
  });
}

export async function generate({ profile = 'default', model, input, instructions, consent, signal } = {}) {
  check(consent === true, 'CONSENT');
  check(typeof input === 'string' && input.trim() && typeof instructions === 'string' && instructions.trim(), 'REQUEST');
  check(nonempty(model), 'MODEL');
  return useAccount(profile, signal, async (entry, linked) => {
    const available = await catalog(entry, linked);
    check(available.some(item => item.slug === model), 'MODEL');
    await current(entry, linked);
    const response = await request(resource + '/responses', {
      method: 'POST', headers: { ...bearer(entry), 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ model, instructions, input: [{ role: 'user', content: input }], store: false, stream: true }),
      signal: linked
    });
    return guarded(await readStream(response, model, linked), profile, entry.session, linked);
  });
}
