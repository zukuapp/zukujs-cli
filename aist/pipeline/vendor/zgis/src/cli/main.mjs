// `zgis` command line. bin/zgis.mjs checks the Node.js version and then
// imports this module. Exit codes: 0 success, 1 failure, 2 usage error,
// 130 cancelled (Ctrl-C).
import { cp, mkdir, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { COMMANDS, DEFAULT_TEMPLATE, GLOBAL_OPTIONS, TEMPLATES, helpDocument } from './registry.mjs';
import { createProjectKey, importPublicKey, loadProjectKey, KEY_DIR } from './keys.mjs';
import {
  PACKAGE_ROOT, UsageError, buildSigned, checkProject, diagnostic, formatDiagnostic, sdkPackage, vmWasm,
  watchedFiles, writeAtomic, writeBuild,
} from './project.mjs';
import { nodeZstd } from './zstd.mjs';
import { openPackageSource } from '../package.mjs';
import { FUEL_PER_TICK, VmError, openVm } from '../runtime.mjs';
import { TestFormatError, readTestFile, runTest } from '../test-runner.mjs';
import { TICK_FUEL, createStateFeedback, readRuntimeContract, soundTriggers } from '../state-feedback.mjs';
import { ProjectError } from '../project-builder.mjs';

const korean = /^ko/i.test(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || '');
const say = (ko, en) => (korean ? ko : en);

export class CancelledError extends Error {}

function parseArguments(argv) {
  const global = { json: false, cwd: process.cwd(), help: false, version: false };
  const options = {};
  const positional = [];
  let command;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--') {
      positional.push(...argv.slice(index + 1));
      break;
    }
    if (!token.startsWith('-') || /^-\d+$/.test(token)) {
      if (command === undefined) command = token;
      else positional.push(token);
      continue;
    }
    const [name, inline] = token.startsWith('--') ? token.split(/=(.*)/s, 2) : [token];
    if (name === '--json') global.json = true;
    else if (name === '--help' || name === '-h') global.help = true;
    else if (name === '--version' || name === '-v') global.version = true;
    else if (name === '--cwd') {
      const value = inline ?? argv[++index];
      if (!value) throw new UsageError('--cwd needs a folder');
      global.cwd = resolve(value);
    } else {
      const spec = COMMANDS.find((entry) => entry.name === command)?.options.find((option) => option.name === name);
      if (!spec) throw new UsageError('Unknown option: ' + name + (command ? ' for zgis ' + command : ''));
      if (spec.value) {
        const value = inline ?? argv[++index];
        if (value === undefined || value.startsWith('--')) throw new UsageError(name + ' needs a value');
        if (spec.choices && !spec.choices.includes(value)) {
          throw new UsageError(name + ' must be one of: ' + spec.choices.join(', '));
        }
        options[name.slice(2)] = value;
      } else {
        if (inline !== undefined) throw new UsageError(name + ' takes no value');
        options[name.slice(2)] = true;
      }
    }
  }
  return { command, positional, options, global };
}

function arity(name, positional, min, max) {
  if (positional.length < min || positional.length > max) {
    const usage = helpDocument().commands.find((command) => command.name === name).usage;
    throw new UsageError(say('사용법: ', 'Usage: ') + usage);
  }
}

function helpText(name) {
  const document = helpDocument();
  const lang = korean ? 'ko' : 'en';
  const line = (option) => '  ' + [option.name, option.value].filter(Boolean).join(' ').padEnd(24) + option.summary[lang];
  if (name) {
    const command = document.commands.find((entry) => entry.name === name);
    if (!command) throw new UsageError('Unknown command: ' + name);
    return [command.usage, '', command.summary[lang], ...(command.options.length ? ['', ...command.options.map(line)] : [])].join('\n');
  }
  return [
    'zgis <command> [options]',
    '',
    ...document.commands.map((command) => '  ' + command.name.padEnd(10) + command.summary[lang]),
    '',
    ...GLOBAL_OPTIONS.map(line),
  ].join('\n');
}

function print(global, value, text) {
  if (global.json) process.stdout.write(JSON.stringify(value, null, 2) + '\n');
  else if (text !== undefined && text !== '') process.stdout.write(text + '\n');
}

async function isEmptyOrMissing(dir) {
  try {
    return (await readdir(dir)).length === 0;
  } catch (error) {
    if (error.code === 'ENOENT') return true;
    if (error.code === 'ENOTDIR') return false;
    throw error;
  }
}

async function create(global, positional, options) {
  arity('create', positional, 1, 1);
  const [dir] = positional;
  const template = options.template ?? DEFAULT_TEMPLATE;
  if (!TEMPLATES.includes(template)) throw new UsageError('--template must be one of: ' + TEMPLATES.join(', '));
  const target = resolve(global.cwd, dir);
  if (!await isEmptyOrMissing(target)) {
    throw new UsageError(say('폴더가 비어 있지 않아요: ', 'The folder is not empty: ') + target);
  }
  const sdk = await sdkPackage();
  await mkdir(target, { recursive: true });
  await cp(new URL('templates/' + template + '/', PACKAGE_ROOT), target, { recursive: true, errorOnExist: false, force: false });
  // npm drops files named .gitignore from packages, so templates ship it as gitignore.
  try {
    await cp(join(target, 'gitignore'), join(target, '.gitignore'), { errorOnExist: true, force: false });
    await rm(join(target, 'gitignore'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const configPath = join(target, 'zgis.config.json');
  const name = basename(target).toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '') || 'game';
  const schemaBase = 'https://docs.zuzunza.com/schemas/' + sdk.version + '/';
  const configText = await readFile(configPath, 'utf8');
  if (!configText.startsWith('{\n')) throw new Error('Unexpected template config layout');
  await writeFile(configPath, '{\n  "$schema": ' + JSON.stringify(schemaBase + 'zgis.config.schema.json') + ',\n  "gameId": '
    + JSON.stringify(name.slice(0, 128)) + ',\n' + configText.slice(2));
  await mkdir(join(target, '.vscode'), { recursive: true });
  await writeFile(join(target, '.vscode', 'settings.json'), JSON.stringify({
    'json.schemas': [
      { fileMatch: ['/stage.json'], url: schemaBase + 'zgis.stage.schema.json' },
      { fileMatch: ['/scene.json'], url: schemaBase + 'zgis.scene.schema.json' },
      { fileMatch: ['/tests/*.test.json'], url: schemaBase + 'zgis.test.schema.json' },
    ],
  }, null, 2) + '\n');
  for (const workflow of ['.github/workflows/zgis.yml', '.gitea/workflows/zgis.yml']) {
    const path = join(target, workflow);
    try {
      await writeFile(path, (await readFile(path, 'utf8')).replaceAll('@ZGIS_VERSION@', sdk.version));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const { keyId } = await createProjectKey(target);
  const next = ['cd ' + dir, 'zgis dev'];
  print(global, { ok: true, dir: target, template, keyId, next },
    [say('프로젝트를 만들었어요: ', 'Created the project: ') + target,
      say('개발 키: ', 'Development key: ') + KEY_DIR,
      '',
      say('다음 명령으로 게임을 열어 보세요.', 'Open the game with these commands:'),
      ...next.map((command) => '  ' + command)].join('\n'));
}

async function check(global, positional, options) {
  arity('check', positional, 0, 0);
  const runOnce = async () => {
    try {
      const { prepared, bytecode } = await checkProject(global.cwd);
      const value = { ok: true, gameId: prepared.manifest.gameId, bytecodeBytes: bytecode.length, diagnostics: [] };
      print(global, value, say('검사 통과: ', 'Check passed: ') + prepared.manifest.gameId + ' (' + bytecode.length + ' bytes)');
      return true;
    } catch (error) {
      if (error instanceof UsageError) throw error;
      const value = { ok: false, diagnostics: [diagnostic(error)] };
      if (global.json) print(global, value);
      else process.stderr.write(value.diagnostics.map(formatDiagnostic).join('\n') + '\n');
      return false;
    }
  };
  if (!options.watch) return (await runOnce()) ? 0 : 1;
  // Ctrl-C is handled before the first run, so it always ends with 130.
  const cancelled = cancellation();
  await runOnce();
  const { watch } = await import('node:fs');
  let timer;
  const watcher = watch(global.cwd, { recursive: true }, (event, file) => {
    if (!file || /(^|[\\/])(\.zgis|dist|node_modules|\.git)([\\/]|$)/.test(file)) return;
    clearTimeout(timer);
    timer = setTimeout(runOnce, 100);
  });
  try {
    return await cancelled.promise;
  } finally {
    clearTimeout(timer);
    watcher.close();
  }
}

// Resolves to a CancelledError rejection on the first Ctrl-C.
function cancellation() {
  let reject;
  const promise = new Promise((_, fail) => { reject = fail; });
  promise.catch(() => {});
  process.once('SIGINT', () => reject(new CancelledError()));
  return { promise };
}

async function build(global, positional, options) {
  arity('build', positional, 0, 0);
  const built = await buildSigned(global.cwd, {
    notice: () => process.stderr.write(say('개발 키를 만들었어요: ', 'Created a development key: ') + KEY_DIR + '\n'),
  });
  const written = await writeBuild(global.cwd, options.out ?? 'dist', built);
  print(global, { ok: true, files: written.files, ...built.meta },
    say('빌드했어요: ', 'Built: ') + written.files[0] + '\nsha256 ' + built.sha256);
}

async function exportWeb(global, positional, options) {
  arity('export', positional, 0, 0);
  const { exportPlayer } = await import('../player/export.mjs');
  const built = await buildSigned(global.cwd, {
    notice: () => process.stderr.write(say('개발 키를 만들었어요: ', 'Created a development key: ') + KEY_DIR + '\n'),
  });
  const out = resolve(global.cwd, options.out ?? join('dist', 'web'));
  const files = await exportPlayer(out, built, await vmWasm());
  print(global, { ok: true, dir: out, files, sha256: built.sha256 },
    say('웹 플레이어를 만들었어요: ', 'Exported the web player: ') + out + '\n'
    + say('HTTPS 정적 호스팅에 이 폴더를 올려 주세요.', 'Upload this folder to HTTPS static hosting.'));
}

async function test(global, positional) {
  arity('test', positional, 0, 0);
  const { bytecode, prepared } = await checkProject(global.cwd);
  // State slots and sound bindings come from the package the project builds.
  const contract = readRuntimeContract(prepared.manifest);
  const dir = join(global.cwd, 'tests');
  let names = [];
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith('.test.json')).sort();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const tests = [];
  for (const name of names) {
    const file = join('tests', name);
    let parsed;
    try {
      parsed = JSON.parse(await readFile(join(global.cwd, file), 'utf8'));
    } catch (error) {
      throw new TestFormatError('Invalid JSON: ' + error.message, { file });
    }
    tests.push({ file, test: readTestFile(parsed, file, { contract }) });
  }
  const vm = await openVm(await vmWasm());
  const results = tests.map(({ file, test }) => ({ file, ...runTest(vm, bytecode, test, { contract }) }));
  const failed = results.filter((result) => !result.passed);
  const lines = [];
  for (const result of results) {
    lines.push((result.passed ? 'PASS ' : 'FAIL ') + result.file + ' — ' + result.name + ' (' + result.ticks + ' ticks)');
    for (const failure of result.failures) {
      lines.push('  tick ' + failure.tick + ': expected ' + JSON.stringify(failure.expected)
        + ', actual ' + JSON.stringify(failure.actual ?? { error: failure.error, ...(failure.state ? { state: failure.state } : {}) }));
    }
  }
  if (!results.length) lines.push(say('tests 폴더에 *.test.json 파일을 추가해 주세요.', 'Add *.test.json files to the tests folder.'));
  lines.push(say(`통과 ${results.length - failed.length}, 실패 ${failed.length}`, `${results.length - failed.length} passed, ${failed.length} failed`));
  print(global, { ok: failed.length === 0, fuelPerTick: FUEL_PER_TICK, results }, lines.join('\n'));
  return failed.length ? 1 : 0;
}

async function openLocal(global, path, keyPath) {
  const trusted = keyPath
    ? await importPublicKey(await readFile(resolve(global.cwd, keyPath), 'utf8'))
    : await loadProjectKey(global.cwd).catch((error) => {
      if (error.code === 'ENOENT') throw new UsageError(say('--key로 공개 키를 지정해 주세요.', 'Pass the public key with --key.'));
      throw error;
    });
  const publicKey = trusted.key ?? trusted.publicKey;
  const handle = await open(resolve(global.cwd, path), 'r');
  const stats = await handle.stat();
  const version = String(stats.mtimeMs) + ':' + stats.size;
  const game = await openPackageSource({
    byteLength: stats.size,
    version,
    async read(offset, length) {
      const buffer = new Uint8Array(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      return { bytes: buffer.subarray(0, bytesRead), version };
    },
  }, { resolveKey: () => publicKey, zstd: await nodeZstd() });
  return { game, handle };
}

async function run(global, [path, ...raw], options) {
  if (!path) arity('run', [], 1, 65);
  if (raw.length > 64) throw new UsageError('At most 64 inputs');
  let ticks = 1;
  if (options.ticks !== undefined) {
    ticks = Number(options.ticks);
    if (!/^\d+$/.test(options.ticks) || ticks < 1 || ticks > 10_000) throw new UsageError('--ticks must be 1-10000');
  }
  const inputs = raw.map((value) => {
    if (!/^-?\d+$/.test(value) || Number(value) < -0x8000_0000 || Number(value) > 0x7fff_ffff) {
      throw new UsageError('Inputs are i32 integers: ' + value);
    }
    return Number(value);
  });
  const { game, handle } = await openLocal(global, path, options.key);
  try {
    const vm = await openVm(await vmWasm());
    const bytecode = await game.readChunk(game.manifest.entry.module);
    const contract = readRuntimeContract(game.manifest);
    if (contract.hostAbi === '1.0' && options.ticks === undefined) {
      const result = vm.run(bytecode, inputs, FUEL_PER_TICK);
      print(global, result, JSON.stringify(result));
      return 0;
    }
    // Runtime 1.1 (or --ticks): the same player inputs every tick, state carried over.
    const machine = contract.state ? createStateFeedback(contract.state) : null;
    const trace = [];
    let failure = null;
    for (let tick = 0; tick < ticks; tick += 1) {
      const composed = machine ? machine.compose(inputs) : inputs;
      try {
        const { result, events } = vm.run(bytecode, composed, TICK_FUEL);
        machine?.commit(events);
        trace.push({
          tick, inputs: composed, result, events,
          ...(machine ? { state: machine.values() } : {}),
          ...(contract.sounds.length ? { sounds: soundTriggers(contract.sounds, events).map((binding) => binding.asset) } : {}),
        });
      } catch (error) {
        if (!(error instanceof VmError)) throw error;
        failure = { tick, inputs: composed, code: error.code, exceptionCode: error.exceptionCode ?? null, message: error.message };
        break;
      }
    }
    const value = { ticks: trace, ...(failure ? { error: failure } : {}) };
    print(global, value, [...trace.map((entry) => JSON.stringify(entry)), ...(failure ? [JSON.stringify({ error: failure })] : [])].join('\n'));
    return failure ? 1 : 0;
  } finally {
    await handle.close();
  }
}

async function inspect(global, positional, options) {
  arity('inspect', positional, 1, 1);
  const bytes = await readFile(resolve(global.cwd, positional[0]));
  const { game, handle } = await openLocal(global, positional[0], options.key);
  try {
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    print(global, { verified: true, sha256, manifest: game.manifest },
      JSON.stringify({ verified: true, sha256, manifest: game.manifest }, null, 2));
  } finally {
    await handle.close();
  }
}

async function keygen(global, positional, options) {
  arity('keygen', positional, 0, 0);
  try {
    const { keyId } = await createProjectKey(global.cwd, { replace: Boolean(options.force) });
    print(global, { ok: true, keyId, dir: KEY_DIR }, say('개발 키를 만들었어요: ', 'Created a development key: ') + KEY_DIR);
  } catch (error) {
    if (error.code === 'KeyExists') {
      throw new UsageError(say('개발 키가 이미 있어요. 새 키로 바꾸려면 --force를 붙여 주세요.', 'A development key already exists. Add --force to replace it.'));
    }
    throw error;
  }
}

async function dev(global, positional, options) {
  arity('dev', positional, 0, 0);
  const { startDevServer } = await import('../dev-server/server.mjs');
  let port;
  if (options.port !== undefined) {
    port = Number(options.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new UsageError('--port must be 1024-65535');
  }
  const cancelled = cancellation();
  const server = await startDevServer({ root: global.cwd, port, open: !options['no-open'], log: (line) => process.stdout.write(line + '\n') });
  try {
    return await cancelled.promise;
  } finally {
    await server.close();
  }
}

const handlers = { create, dev, check, build, export: exportWeb, test, run, inspect, keygen };

export async function main(argv) {
  let global = { json: argv.includes('--json') };
  try {
    const parsed = parseArguments(argv);
    global = parsed.global;
    const { command, positional, options } = parsed;
    if (parsed.global.version && !command) {
      const { version } = await sdkPackage();
      print(global, { version }, version);
      return 0;
    }
    if (!command || command === 'help' || global.help) {
      const name = command === 'help' ? positional[0] : command;
      if (command === 'help') arity('help', positional, 0, 1);
      if (global.json) print(global, name ? helpDocument().commands.find((entry) => entry.name === name) ?? (() => { throw new UsageError('Unknown command: ' + name); })() : helpDocument());
      else process.stdout.write(helpText(name) + '\n');
      return command || global.help ? 0 : 2;
    }
    const handler = handlers[command];
    if (!handler) throw new UsageError(say('알 수 없는 명령이에요: ', 'Unknown command: ') + command + say('. zgis help로 명령을 확인해 주세요.', '. See zgis help.'));
    const code = await handler(global, positional, options);
    return typeof code === 'number' ? code : 0;
  } catch (error) {
    if (error instanceof CancelledError) return 130;
    const code = error instanceof UsageError ? 2 : error instanceof TestFormatError ? 2 : 1;
    const detail = error instanceof ProjectError || error instanceof TestFormatError
      ? { ...diagnostic(error), ...(error.path ? { path: error.path } : {}), file: error.file ?? null }
      : { message: error.message };
    if (global.json) process.stdout.write(JSON.stringify({ ok: false, error: detail }, null, 2) + '\n');
    else process.stderr.write((detail.file ? formatDiagnostic(detail) : detail.message) + '\n');
    return code;
  }
}
