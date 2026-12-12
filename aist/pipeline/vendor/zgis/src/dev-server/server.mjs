// `zgis dev`: a local development server on 127.0.0.1. It rebuilds the
// project when a watched file changes, signs it with the development key and
// tells open pages over server-sent events (/__zgis/events). A failed build
// keeps the last successful package running and reports the same diagnostic
// on the page overlay and in the terminal.
import { createServer } from 'node:http';
import { watch } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { DEFAULT_DEV_PORT, readProjectConfig } from '../project-builder.mjs';
import { buildSigned, diagnostic, formatDiagnostic, vmWasm } from '../cli/project.mjs';
import { DEV_ENTRIES, PLAYER_ASSETS, SRC_ROOT, moduleClosure, playerConfig, renderPlayerPage } from '../player/page.mjs';

export const DEV_HOST = '127.0.0.1';
const RUNTIME = '/__zgis/runtime';
const WATCHED = /^(src[\\/].*\.zs|stage\.json|scene\.json|zgis\.config\.json|assets[\\/]audio[\\/][^\\/]+\.wav)$/;
const TYPES = { '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
};

export function isWatchedFile(file) {
  return typeof file === 'string' && WATCHED.test(file);
}

async function configuredPort(root) {
  try {
    const config = readProjectConfig(JSON.parse(await readFile(join(root, 'zgis.config.json'), 'utf8')));
    return config.devPort;
  } catch {
    return DEFAULT_DEV_PORT;
  }
}

function openBrowser(url) {
  const [command, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
      : ['xdg-open', [url]];
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    // Opening a browser is a convenience; the URL is printed either way.
  }
}

export async function startDevServer({
  root, port, host = DEV_HOST, open = true, watchFiles = true, debounceMs = 80, log = () => {},
}) {
  if (host !== DEV_HOST) throw new RangeError('zgis dev listens on ' + DEV_HOST + ' only');
  const runtimeFiles = new Set([...await moduleClosure(DEV_ENTRIES), ...PLAYER_ASSETS]);
  const wasm = await vmWasm();
  const clients = new Set();
  const state = { revision: 0, build: null, config: null, error: null };
  let listenPort = port ?? await configuredPort(root);

  function send(event) {
    const data = 'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n';
    for (const client of clients) client.write(data);
  }

  async function rebuild() {
    const revision = ++state.revision;
    try {
      const built = await buildSigned(root, { notice: () => log('Created a development key in .zgis/keys') });
      if (revision !== state.revision) return state;
      state.build = built;
      state.config = playerConfig(built, { packageName: '/__zgis/game.zwf', wasmName: '/__zgis/zgis_vm.wasm' });
      state.error = null;
      log('build ' + built.sha256.slice(0, 12) + ' ' + new Date().toISOString().slice(11, 19));
      send({ type: 'build', revision, sha256: built.sha256 });
    } catch (error) {
      if (revision !== state.revision) return state;
      state.error = diagnostic(error);
      log(formatDiagnostic(state.error));
      send({ type: 'error', revision, diagnostic: state.error });
    }
    return state;
  }

  function reply(response, status, body, type = 'text/plain; charset=utf-8') {
    response.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type });
    response.end(body);
  }

  const server = createServer(async (request, response) => {
    // Only pages opened on this machine through the printed address may connect.
    const allowedHosts = [DEV_HOST + ':' + listenPort, 'localhost:' + listenPort];
    if (!allowedHosts.includes(request.headers.host)) return reply(response, 403, 'Forbidden host');
    if (request.method !== 'GET' && request.method !== 'HEAD') return reply(response, 405, 'Method not allowed');
    const path = new URL(request.url, 'http://' + request.headers.host).pathname;
    try {
      if (path === '/' || path === '/index.html') {
        return reply(response, 200, renderPlayerPage({
          title: (state.build?.manifest.gameId ?? 'ZGIS') + ' · zgis dev', runtime: RUNTIME, entry: DEV_ENTRIES[0],
        }), 'text/html; charset=utf-8');
      }
      if (path === '/__zgis/events') {
        response.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
        response.write('retry: 1000\n\n');
        response.write('event: hello\ndata: ' + JSON.stringify({ type: 'hello', revision: state.revision, error: state.error }) + '\n\n');
        clients.add(response);
        request.on('close', () => clients.delete(response));
        return undefined;
      }
      if (path === '/__zgis/player.json') {
        if (!state.config) return reply(response, 503, JSON.stringify({ error: state.error }), 'application/json');
        return reply(response, 200, JSON.stringify({ ...state.config, dev: { revision: state.revision, error: state.error } }), 'application/json');
      }
      if (path === '/__zgis/game.zwf') {
        if (!state.build) return reply(response, 503, 'No successful build');
        return reply(response, 200, state.build.bytes, 'application/octet-stream');
      }
      if (path === '/__zgis/zgis_vm.wasm') return reply(response, 200, wasm, 'application/wasm');
      if (path.startsWith(RUNTIME + '/')) {
        const file = path.slice(RUNTIME.length + 1);
        if (!runtimeFiles.has(file)) return reply(response, 404, 'Not found');
        return reply(response, 200, await readFile(new URL(file, SRC_ROOT)), TYPES[file.slice(file.lastIndexOf('.'))]);
      }
      return reply(response, 404, 'Not found');
    } catch (error) {
      return reply(response, 500, error.message);
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', (error) => {
      if (error.code === 'EADDRINUSE') {
        error.message = 'Port ' + listenPort + ' is in use. Pass another port with --port.';
      }
      reject(error);
    });
    server.listen(listenPort, host, resolve);
  });
  listenPort = server.address().port;
  const url = 'http://' + DEV_HOST + ':' + listenPort + '/';
  await rebuild();
  log('zgis dev: ' + url);

  let timer;
  const watcher = watchFiles ? watch(root, { recursive: true }, (event, file) => {
    if (!isWatchedFile(file)) return;
    clearTimeout(timer);
    timer = setTimeout(rebuild, debounceMs);
  }) : null;
  const keepAlive = setInterval(() => {
    for (const client of clients) client.write(': keep-alive\n\n');
  }, 15_000);
  keepAlive.unref();
  if (open) openBrowser(url);

  return {
    url,
    port: listenPort,
    host,
    state,
    rebuild,
    async close() {
      clearTimeout(timer);
      clearInterval(keepAlive);
      watcher?.close();
      for (const client of clients) client.end();
      clients.clear();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
