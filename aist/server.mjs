// SPDX-License-Identifier: Apache-2.0
import http from 'node:http';
import https from 'node:https';
import { randomBytes, randomInt, X509Certificate } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { once } from 'node:events';
import { moduleClosure, PLAYER_ENTRIES, PLAYER_ASSETS } from './pipeline/vendor/zgis/src/player/page.mjs';
import { produce, report, reject, privacy } from './runtime.mjs';
import * as siwc from './provider/siwc.mjs';

const host = '127.0.0.1';
const random = () => randomBytes(32).toString('base64url');
const mimes = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.mjs': 'text/javascript',
  '.json': 'application/json', '.wasm': 'application/wasm', '.zwf': 'application/octet-stream' };
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' };
function send(res, status, data, type = 'application/json', policy = "default-src 'none'; frame-ancestors 'none'") {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { ...headers, 'Content-Type': type, 'Content-Security-Policy': policy });
  res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data));
}
function deny(res, status = 403) { send(res, status, { error: '연결을 확인하고 다시 시도해 주세요.' }); }
async function body(req) {
  const len = Number(req.headers['content-length']);
  if (req.headers['content-type'] !== 'application/json' || !Number.isInteger(len) || len < 2 || len > 24576) return;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try {
    const item = JSON.parse(Buffer.concat(chunks));
    if (item && Object.getPrototypeOf(item) === Object.prototype) return item;
  } catch {}
}
function socketOK(req, authority) {
  return req.socket.remoteAddress === host && req.headers.host === authority &&
    ['host','origin','authorization','x-aist-counter','content-type'].every(h => (req.headersDistinct[h]?.length ?? 0) <= 1);
}
async function tlsOptions(cert, key) {
  if (!cert && !key) return;
  try {
    const info = await lstat(key);
    if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o077) || info.uid !== process.getuid()) throw Error();
    const pem = await readFile(cert);
    const x = new X509Certificate(pem);
    if (x.checkIP(host) !== host || Date.parse(x.validTo) <= Date.now() || Date.parse(x.validFrom) > Date.now()) throw Error();
    return { cert: pem, key: await readFile(key), minVersion: 'TLSv1.2' };
  } catch { reject('TLS', '127.0.0.1용 인증서와 본인만 읽을 수 있는 개인 키를 지정해 주세요.'); }
}
async function listen(port, tls, handler) {
  const server = (tls ? https : http).createServer({ ...tls, maxHeaderSize: 8192, headersTimeout: 10000, requestTimeout: 20000 },
    (req, res) => { handler(req, res).catch(() => deny(res, 400)); });
  server.maxConnections = 48;
  server.listen(port, host);
  try { await once(server, 'listening'); }
  catch { reject('LISTEN', '로컬 서버를 시작할 수 없습니다. 다른 포트를 선택해 주세요.'); }
  const authority = host + ':' + server.address().port;
  return { authority, origin: (tls ? 'https://' : 'http://') + authority,
    close() { server.close(); server.closeAllConnections(); } };
}

// Snapshot only the exported player's fixed files. The request path never
// reaches the filesystem. The preview has a different origin and no RPC.
async function snapshot(game) {
  const web = game.webDir;
  const files = new Map();
  const prefix = '/' + random() + '/';
  const modules = await moduleClosure(PLAYER_ENTRIES);
  for (const name of ['index.html','game.zwf','player.json','zgis_vm.wasm',
    ...[...modules, ...PLAYER_ASSETS].map(x => 'runtime/'+x)]) {
    const file = join(web, name);
    if (await realpath(file) !== file) throw Error();
    files.set(prefix+name, await readFile(file));
  }
  return { files, path: prefix+'index.html' };
}

const actions = {
  status: [], login: ['accept','reconsent'], logout: [], models: [], demo: [], create: ['model','prompt','consent'],
  cancel: [], disconnect: []
};
const life = 15 * 60 * 1000;
export async function startWeb({ cwd, profile = 'default', signal, port = 0, approve, open, cert, key,
  provider = siwc, now = Date.now } = {}) {
  signal?.throwIfAborted();
  const root = await realpath(cwd);
  const tls = await tlsOptions(cert, key);
  const assets = new Map(await Promise.all(['index.html','app.mjs','style.css'].map(async file =>
    [file === 'index.html' ? '/' : '/'+file, await readFile(new URL('./web/'+file, import.meta.url))])));
  let session, active, pending, preview, expiry, workspace, stopped = false;
  const player = await listen(0, tls, async (req,res) => {
    if (!socketOK(req, player.authority) || req.method !== 'GET' || !preview?.files.has(req.url) ||
        !session || now() >= session.until) return deny(res, 404);
    send(res, 200, preview.files.get(req.url), mimes[extname(req.url)],
      "default-src 'none'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src data:; base-uri 'none'; frame-ancestors "+workspace.origin);
  });
  function disconnect() {
    clearTimeout(expiry);
    active?.abort();
    pending?.abort();
    session = preview = undefined;
  }
  async function pair(req, res, data) {
    if (pending || session || active || Object.keys(data).length) return deny(res, 409);
    const pairing = pending = new AbortController();
    const stop = AbortSignal.any([pairing.signal, AbortSignal.timeout(90000)]);
    res.on('close', () => pairing.abort());
    const code = String(randomInt(100000, 1000000));
    // The browser displays the challenge before the native prompt is answered.
    res.writeHead(200, { ...headers, 'Content-Type': 'application/x-ndjson' });
    res.write(JSON.stringify({ code })+'\n');
    try {
      if (!await approve(code, stop) || stop.aborted || stopped) throw Error();
      session = { id: random(), counter: 0, until: now()+life };
      expiry = setTimeout(disconnect, life);
      res.end(JSON.stringify({ id: session.id })+'\n');
    } catch { res.end('{"denied":true}\n'); }
    finally { pending = undefined; }
  }
  async function action(name, data, stop) {
    const ctx = { profile, signal: stop };
    switch (name) {
      case 'status':
        if (process.platform === 'win32') return { profile, signedIn: false, planEnabled: false, offlineOnly: true };
        return { ...await provider.status(ctx), privacy };
      case 'login':
        if (data.accept !== true) reject('CONSENT', '로그인 정보 처리 안내를 확인해 주세요.');
        return provider.login({ ...ctx, open, reconsent: data.reconsent === true });
      case 'logout': return provider.logout({ profile });
      case 'models': return { models: await provider.models(ctx) };
      case 'demo':
      case 'create': {
        const folder = 'aist-'+Date.now()+'-'+randomBytes(3).toString('hex');
        let next, code, stage;
        async function preparePreview(project) {
          next = await snapshot(project);
          code = await readFile(join(project.directory, 'src/main.zs'), 'utf8');
          stage = await readFile(join(project.directory, 'stage.json'), 'utf8');
        }
        const g = await produce({ ...ctx, demo: name === 'demo', outDir: resolve(root, folder),
          prompt: data.prompt, model: data.model, consent: data.consent, preparePreview }, provider);
        stop.throwIfAborted();
        preview = next;
        return { code, stage, folder, preview: player.origin+next.path, message: g.message, provider: g.provider,
          sha256: g.sha256, checks: g.checks, sdk: g.sdkVersion, ticks: g.ticks, model: g.model, usage: g.usage };
      }
    }
  }
  async function handle(req, res) {
    if (!socketOK(req, workspace.authority) || (req.headers.origin && req.headers.origin !== workspace.origin)) return deny(res);
    const url = req.url;
    if (req.method === 'GET' && assets.has(url)) {
      return send(res, 200, assets.get(url), mimes[url === '/' ? '.html' : extname(url)],
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; frame-src "+player.origin);
    }
    if (req.method !== 'POST' || req.headers.origin !== workspace.origin ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') || !url.startsWith('/api/')) return deny(res);
    const name = url.slice(5);
    const data = await body(req);
    if (!data) return deny(res, 400);
    if (session && now() >= session.until) disconnect();
    if (name === 'pair') return pair(req, res, data);
    if (!session || req.headers.authorization !== 'Bearer '+session.id) return deny(res, 401);
    if (!Object.hasOwn(actions, name) || Object.keys(data).some(k => !actions[name].includes(k))) return deny(res, 400);
    if (req.headers['x-aist-counter'] !== String(session.counter+1)) return deny(res, 409);
    session.counter++;
    if (name === 'disconnect') { disconnect(); return send(res, 200, { ok: true }); }
    if (name === 'cancel') { active?.abort(); return send(res, 200, { ok: true }); }
    if (active) return deny(res, 409);
    const work = active = new AbortController();
    res.on('close', () => { if (!res.writableEnded) work.abort(); });
    try {
      const value = await action(name, data, work.signal);
      work.signal.throwIfAborted();
      send(res, 200, value);
    } catch (error) {
      const safe = report(error);
      send(res, 422, { code: safe.code, error: safe.message });
    } finally { active = undefined; }
  }
  try { workspace = await listen(port, tls, handle); }
  catch (e) { player.close(); throw e; }
  let finish;
  const done = new Promise(ok => { finish = ok; });
  function close() {
    if (stopped) return;
    stopped = true;
    signal?.removeEventListener('abort', close);
    disconnect(); player.close(); workspace.close(); finish();
  }
  signal?.addEventListener('abort', close, {once: true});
  if (signal?.aborted) close();
  return { origin: workspace.origin, close, done };
}
