// Single project builder shared by `zgis build`, `zgis dev`, `zgis export`
// and the internal AIST compiler path. It turns a project (config, source,
// optional stage and scene) into a manifest and chunk list, and optionally
// signs it. Projects without state slots or sound bindings build hostAbi 1.0
// packages; `state` and `sounds` select runtime contract 1.1 (hostAbi 1.1,
// required state.feedback). Player settings such as input slots and the HUD
// stay outside the package.
import { compile } from './compiler.mjs';
import { buildPackage } from './package.mjs';
import { readWebStage } from './stage-2d.mjs';
import { Scene, World } from './world.mjs';
import { STATE_CAPABILITY, checkSoundBindings, checkStateSlots } from './state-feedback.mjs';
import { readWaveInfo } from './web-audio.mjs';
import {
  canvasStageProfile, stageRendererBackends, targetProfileExtension, verifyTargetProfileChunks, webStageProfile,
} from './renderer-profile.mjs';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export const CONFIG_FILE = 'zgis.config.json';
// save.local stores persistent state slots and audio.play plays sound
// bindings; the builder adds both (and state.feedback) when they are needed.
export const PUBLIC_CAPABILITIES = Object.freeze(['graphics.draw', 'input.read', 'save.local', 'audio.play']);
export const STATE_CONTRACT_VERSION = 1;
export const EXPERIMENTAL_CAPABILITIES = Object.freeze(['save.local', 'audio.play', 'files.read']);
export const DEFAULT_DEV_PORT = 5730;
export const DEFAULT_SCENE = Object.freeze({ id: 'main', entities: [], subworlds: [] });
export const LAYOUTS = Object.freeze({
  standard: Object.freeze({ config: CONFIG_FILE, source: 'src/main.zs', stage: 'stage.json', scene: 'scene.json', audio: 'assets/audio' }),
  aist: Object.freeze({ config: null, source: 'main.zs', stage: 'zgis.stage.json', scene: 'zgis.scene.json', audio: null }),
});

const MAX_JSON_BYTES = 256 * 1024;
const MAX_SOURCE_BYTES = 256 * 1024;
const MAX_INPUT_SLOTS = 64;
const MAX_TOUCH_BUTTONS = 16;
const MAX_AUDIO_ASSETS = 64;
const MAX_AUDIO_BYTES = 44 + 48_000 * 12 * 4;
const MAX_CHILD_SCENES = 63;
const CONFIG_KEYS = new Set([
  '$schema', 'gameId', 'buildId', 'keyId', 'capabilities', 'saveSchemaVersion', 'compression', 'devPort', 'player',
  'state', 'sounds',
]);
const PLAYER_KEYS = new Set(['inputs', 'touchButtons', 'hud']);
const MAX_HUD_ITEMS = 8;
const SOUND_FORMAT = 'expected a 48 kHz 16-bit PCM WAVE file, mono or stereo, up to 12 seconds';
const soundAsset = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const TOUCH_KEYS = new Set(['name', 'label']);
const identifier = /^[A-Za-z0-9_.-]{1,128}$/;
const touchName = /^[a-z][a-z0-9-]{0,31}$/;
const keyCode = /^[A-Za-z][A-Za-z0-9]{0,31}$/;
const audioName = /^([A-Za-z0-9][A-Za-z0-9_-]{0,63})\.wav$/;

export class ProjectError extends Error {
  constructor(message, { file, path, line, column, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'ProjectError';
    Object.assign(this, { file, path, line, column });
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fail(message, file, path) {
  throw new ProjectError(message, { file, path });
}

function stringList(value, file, path) {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')
    || new Set(value).size !== value.length) fail('Expected a list of unique strings', file, path);
  return [...value];
}

function inputSource(value, touchNames, file, path) {
  if (value === null) return null;
  if (typeof value !== 'string') fail('Input slot source must be a string or null', file, path);
  if (value === 'frame' || value === 'time.ms') return value;
  if (value.startsWith('key:') && keyCode.test(value.slice(4))) return value;
  if (value.startsWith('touch:')) {
    const name = value.slice(6);
    if (!touchNames.has(name)) fail('Input slot refers to an undefined touch button: ' + name, file, path);
    return value;
  }
  fail('Unknown input slot source: ' + value, file, path);
}

// Validates zgis.config.json and returns a normalized copy. `hasStage`
// chooses the default capabilities; `experimental` unlocks capabilities that
// are not part of the public surface.
export function readProjectConfig(input = {}, { file = CONFIG_FILE, hasStage = false, experimental = false } = {}) {
  if (!isRecord(input)) fail('Project config must be a JSON object', file, '');
  for (const key of Object.keys(input)) {
    if (!CONFIG_KEYS.has(key)) fail('Unknown project config field: ' + key, file, '/' + key);
  }
  const config = {};
  for (const key of ['gameId', 'buildId', 'keyId']) {
    if (input[key] === undefined) continue;
    const value = input[key];
    const valid = typeof value === 'string'
      && (key === 'gameId' ? identifier.test(value) : value.length > 0 && value.length <= 128);
    if (!valid) fail('Invalid ' + key, file, '/' + key);
    config[key] = input[key];
  }
  const state = input.state === undefined ? undefined
    : checkStateSlots(input.state, (message, path) => fail(message, file, '/state' + path));
  const sounds = input.sounds === undefined ? undefined
    : checkSoundBindings(input.sounds, (message, path) => fail(message, file, '/sounds' + path));
  const persistent = Boolean(state?.some((slot) => slot.persist));
  const allowed = new Set([...PUBLIC_CAPABILITIES, STATE_CAPABILITY, ...(experimental ? EXPERIMENTAL_CAPABILITIES : [])]);
  const defaults = hasStage ? ['graphics.draw', 'input.read'] : ['input.read'];
  const caps = input.capabilities ?? { required: defaults, optional: [] };
  if (!isRecord(caps) || Object.keys(caps).some((key) => key !== 'required' && key !== 'optional')) {
    fail('capabilities must contain only required and optional lists', file, '/capabilities');
  }
  const required = stringList(caps.required ?? [], file, '/capabilities/required');
  const optional = stringList(caps.optional ?? [], file, '/capabilities/optional');
  for (const [list, name] of [[required, 'required'], [optional, 'optional']]) {
    for (const [index, capability] of list.entries()) {
      if (!allowed.has(capability)) {
        fail('Unsupported capability: ' + capability, file, '/capabilities/' + name + '/' + index);
      }
    }
  }
  if (required.some((capability) => optional.includes(capability))) {
    fail('A capability is declared as both required and optional', file, '/capabilities');
  }
  // Runtime 1.1 capabilities are tied to the declarations that use them.
  for (const [list, name] of [[required, 'required'], [optional, 'optional']]) {
    for (const [index, capability] of list.entries()) {
      const path = '/capabilities/' + name + '/' + index;
      if (capability === STATE_CAPABILITY && !state) {
        fail('state.feedback is added automatically for state slots; remove it or add a state slot', file, path);
      }
      if (capability === STATE_CAPABILITY && name === 'optional') fail('state.feedback is always required for state slots', file, path);
      if (!experimental && capability === 'save.local' && !persistent) {
        fail('Unsupported capability without persistent state slots: save.local (add a state slot with persist: true)', file, path);
      }
      if (!experimental && capability === 'audio.play' && !sounds) {
        fail('Unsupported capability without sound bindings: audio.play (add a sounds entry)', file, path);
      }
    }
  }
  const declared = (capability) => required.includes(capability) || optional.includes(capability);
  if (state && !required.includes(STATE_CAPABILITY)) required.push(STATE_CAPABILITY);
  if (persistent && !declared('save.local')) optional.push('save.local');
  if (sounds && !declared('audio.play')) optional.push('audio.play');
  config.capabilities = { required, optional };
  if (state) config.state = state;
  if (sounds) config.sounds = sounds;
  const saveSchemaVersion = input.saveSchemaVersion ?? 1;
  if (!Number.isSafeInteger(saveSchemaVersion) || saveSchemaVersion < 1) {
    fail('saveSchemaVersion must be a positive integer', file, '/saveSchemaVersion');
  }
  config.saveSchemaVersion = saveSchemaVersion;
  const compression = input.compression ?? 'stored';
  if (compression !== 'stored' && compression !== 'zstd') fail('compression must be stored or zstd', file, '/compression');
  config.compression = compression;
  const devPort = input.devPort ?? DEFAULT_DEV_PORT;
  if (!Number.isInteger(devPort) || devPort < 1024 || devPort > 65535) fail('devPort must be 1024-65535', file, '/devPort');
  config.devPort = devPort;
  config.player = readPlayerConfig(input.player ?? {}, file, state ?? []);
  for (const [index, slot] of (state ?? []).entries()) {
    if (config.player.inputs[slot.input] != null) {
      fail('State slot input ' + slot.input + ' is already used by player.inputs[' + slot.input + ']', file, '/state/' + index + '/input');
    }
  }
  return config;
}

// player.hud: { state, label } shows a value; { state, message } shows the
// message while the value is not 0. Drawn by the player outside the canvas.
// A label or message is a string, or { ko, en } text the player picks by page language.
const HUD_LANGUAGES = ['ko', 'en'];
function readHudText(value, max, what, file, path) {
  const valid = (text) => typeof text === 'string' && text.length >= 1 && text.length <= max;
  if (typeof value === 'string') {
    if (!valid(value)) fail('HUD ' + what + ' must be 1-' + max + ' characters', file, path);
    return value;
  }
  if (!isRecord(value) || Object.keys(value).length === 0 || Object.keys(value).some((key) => !HUD_LANGUAGES.includes(key))) {
    fail('HUD ' + what + ' must be text or an object with ko and/or en text', file, path);
  }
  const text = {};
  for (const language of HUD_LANGUAGES) {
    if (!(language in value)) continue;
    if (!valid(value[language])) fail('HUD ' + what + ' must be 1-' + max + ' characters', file, path + '/' + language);
    text[language] = value[language];
  }
  return text;
}

function readHud(hud, file, state) {
  if (!Array.isArray(hud) || hud.length > MAX_HUD_ITEMS) fail('hud must be a list of at most ' + MAX_HUD_ITEMS + ' items', file, '/player/hud');
  const names = new Set(state.map((slot) => slot.name));
  return hud.map((item, index) => {
    const path = '/player/hud/' + index;
    if (!isRecord(item) || Object.keys(item).some((key) => !['state', 'label', 'message'].includes(key))
      || ('label' in item) === ('message' in item)) {
      fail('A HUD item has state and either label or message', file, path);
    }
    if (typeof item.state !== 'string' || !names.has(item.state)) {
      fail('HUD entry refers to an undeclared state slot: ' + item.state, file, path + '/state');
    }
    if ('label' in item) return { state: item.state, label: readHudText(item.label, 24, 'label', file, path + '/label') };
    return { state: item.state, message: readHudText(item.message, 120, 'message', file, path + '/message') };
  });
}

function readPlayerConfig(player, file, state = []) {
  if (!isRecord(player)) fail('player must be an object', file, '/player');
  for (const key of Object.keys(player)) {
    if (!PLAYER_KEYS.has(key)) fail('Unknown player field: ' + key, file, '/player/' + key);
  }
  const buttons = player.touchButtons ?? [];
  if (!Array.isArray(buttons) || buttons.length > MAX_TOUCH_BUTTONS) {
    fail('touchButtons must be a list of at most ' + MAX_TOUCH_BUTTONS, file, '/player/touchButtons');
  }
  const names = new Set();
  const touchButtons = buttons.map((button, index) => {
    const path = '/player/touchButtons/' + index;
    if (!isRecord(button) || Object.keys(button).some((key) => !TOUCH_KEYS.has(key))) {
      fail('A touch button has only name and label', file, path);
    }
    if (typeof button.name !== 'string' || !touchName.test(button.name) || names.has(button.name)) {
      fail('Touch button name must be unique lowercase letters, digits or hyphens', file, path + '/name');
    }
    if (typeof button.label !== 'string' || button.label.length < 1 || button.label.length > 16) {
      fail('Touch button label must be 1-16 characters', file, path + '/label');
    }
    names.add(button.name);
    return { name: button.name, label: button.label };
  });
  const inputs = player.inputs ?? [];
  if (!Array.isArray(inputs) || inputs.length > MAX_INPUT_SLOTS) {
    fail('inputs must be a list of at most ' + MAX_INPUT_SLOTS + ' slot sources', file, '/player/inputs');
  }
  return {
    inputs: inputs.map((value, index) => inputSource(value, names, file, '/player/inputs/' + index)),
    touchButtons,
    ...(player.hud === undefined ? {} : { hud: readHud(player.hud, file, state) }),
  };
}

function parseJson(text, file) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ProjectError('Invalid JSON: ' + error.message, { file, cause: error });
  }
}

function withFile(file, action) {
  try {
    return action();
  } catch (error) {
    if (error instanceof ProjectError) throw error;
    if (error?.name === 'CompileError') {
      throw new ProjectError(error.message, { file, line: error.line, column: error.column, cause: error });
    }
    throw new ProjectError(error.message, { file, cause: error });
  }
}

function sceneTable(scene, file) {
  return withFile(file, () => {
    const root = new Scene(scene);
    const children = scene.scenes ?? [];
    if (!Array.isArray(children) || children.length > MAX_CHILD_SCENES) throw new RangeError('Invalid ZGIS scene table size');
    const scenes = new Map([[root.id, root]]);
    for (const input of children) {
      const child = new Scene(input);
      if (scenes.has(child.id)) throw new Error('Duplicate ZGIS scene ID');
      scenes.set(child.id, child);
    }
    return { root, scenes };
  });
}

// Builds the manifest and chunk list. Inputs are already-parsed values:
//   config      zgis.config.json content (validated here)
//   source      main.zs text, sourcePath for diagnostics
//   stage       2D stage object or undefined
//   scene       scene object or undefined (DEFAULT_SCENE)
//   audio       [{ name, bytes }]: the files that sound bindings name, or any
//               files with experimental
// Internal options: aistSource, targetProfile, verifyBytecode, buildId/gameId overrides.
export async function prepareProject({
  config: configInput = {}, configPath = CONFIG_FILE, source, sourcePath = LAYOUTS.standard.source,
  stage, stagePath = LAYOUTS.standard.stage, scene = DEFAULT_SCENE, scenePath = LAYOUTS.standard.scene,
  audio = [], experimental = false, buildId, gameId, aistSource, targetProfile = webStageProfile, verifyBytecode,
}) {
  const hasStage = stage !== undefined;
  const config = readProjectConfig(configInput, { file: configPath, hasStage, experimental });
  const runtime11 = Boolean(config.state || config.sounds);
  if (runtime11 && targetProfile === canvasStageProfile) {
    fail('Android Canvas supports runtime contract 1.0 only', configPath, '/targetProfile');
  }
  if (targetProfile === canvasStageProfile && !aistSource) throw new TypeError('Android AIST target requires a source revision');
  if (hasStage) withFile(stagePath, () => readWebStage(stage));
  if (!Array.isArray(audio) || audio.length > MAX_AUDIO_ASSETS) fail('Audio assets must be a list of at most ' + MAX_AUDIO_ASSETS, 'assets/audio');
  const boundAssets = new Set((config.sounds ?? []).map((binding) => binding.asset));
  if (!experimental && audio.some((asset) => !boundAssets.has(asset?.name))) {
    fail('Audio assets require the experimental builder flag', 'assets/audio');
  }
  for (const [index, binding] of (config.sounds ?? []).entries()) {
    const asset = audio.find((entry) => entry?.name === binding.asset);
    if (!asset) {
      fail('Sound asset not found: assets/audio/' + binding.asset + '.wav (' + SOUND_FORMAT + ')', configPath, '/sounds/' + index + '/asset');
    }
    try {
      readWaveInfo(asset.bytes);
    } catch (error) {
      fail('Unsupported sound file: ' + error.message + '. ' + SOUND_FORMAT[0].toUpperCase() + SOUND_FORMAT.slice(1),
        'assets/audio/' + binding.asset + '.wav');
    }
  }
  const { root, scenes } = sceneTable(scene, scenePath);
  const world = new World(async (id) => {
    const requested = scenes.get(id);
    if (!requested) throw new Error('Referenced ZGIS subworld scene is missing');
    return requested;
  });
  try {
    await world.requestSwitch(root.id);
  } catch (error) {
    throw new ProjectError(error.message, { file: scenePath, cause: error });
  }
  if (typeof source !== 'string') fail('Source must be text', sourcePath);
  const { moduleId, bytecode, models } = withFile(sourcePath, () => compile(source, { filename: sourcePath }));
  await verifyBytecode?.(bytecode);
  const resolvedBuildId = buildId ?? config.buildId;
  if (typeof resolvedBuildId !== 'string' || !resolvedBuildId) fail('buildId is required', configPath, '/buildId');
  const codec = config.compression === 'zstd' ? 1 : undefined;
  const firstExtra = hasStage ? 4 : 3;
  const childIds = [...scenes.keys()].filter((id) => id !== root.id).sort();
  const sceneIds = Object.fromEntries(childIds.map((id, index) => [id, index + firstExtra]));
  const modelBase = firstExtra + childIds.length;
  const modelIds = Object.fromEntries([...models.keys()].map((name, index) => [name, index + modelBase]));
  const audioBase = modelBase + models.size;
  const audioNames = new Set();
  const audioIds = {};
  for (const [index, asset] of audio.entries()) {
    if (!isRecord(asset) || typeof asset.name !== 'string' || !identifier.test(asset.name) || audioNames.has(asset.name)
      || !(asset.bytes instanceof Uint8Array) || asset.bytes.byteLength < 44 || asset.bytes.byteLength > MAX_AUDIO_BYTES) {
      fail('Invalid or duplicate audio asset', 'assets/audio/' + (asset?.name ?? index));
    }
    audioNames.add(asset.name);
    audioIds[asset.name] = audioBase + index;
  }
  const extensions = {
    ...(hasStage ? { 'zgis.webStage': 3 } : {}),
    ...(hasStage || models.size ? { 'zgis.models': modelIds } : {}),
    ...(childIds.length ? { 'zgis.scenes': sceneIds } : {}),
    ...(audio.length ? { 'zgis.audio': audioIds } : {}),
    ...(config.state ? { 'zgis.state': { version: 1, slots: config.state } } : {}),
    ...(config.sounds ? { 'zgis.sounds': { version: 1, bindings: config.sounds } } : {}),
    ...(aistSource ? { 'zgis.aistSource': aistSource } : {}),
    ...(targetProfile === canvasStageProfile ? { [targetProfileExtension]: targetProfile } : {}),
  };
  const manifest = {
    profile: 'zgis',
    metaVersion: '1.0',
    language: '1.0',
    bytecodeVersion: '1.0',
    hostAbi: runtime11 ? '1.1' : '1.0',
    gameId: gameId ?? config.gameId ?? moduleId,
    buildId: resolvedBuildId,
    entry: { module: 1, scene: 2 },
    bootstrap: hasStage ? [1, 2, 3] : [1, 2],
    rendererBackends: stageRendererBackends(targetProfile),
    capabilities: config.capabilities,
    saveSchemaVersion: config.saveSchemaVersion,
    ...(Object.keys(extensions).length ? { extensions } : {}),
  };
  const chunk = (id, kind, bytes) => (codec === undefined ? { id, kind, bytes } : { id, kind, codec, bytes });
  const chunks = [
    chunk(1, 1, bytecode),
    chunk(2, 2, encoder.encode(JSON.stringify(root))),
    ...(hasStage ? [chunk(3, 6, encoder.encode(JSON.stringify(stage)))] : []),
    ...childIds.map((id) => chunk(sceneIds[id], 2, encoder.encode(JSON.stringify(scenes.get(id))))),
    ...[...models].map(([name, model]) => chunk(modelIds[name], 2, encoder.encode(JSON.stringify({ name, ...model })))),
    ...audio.map(({ name, bytes }) => chunk(audioIds[name], 4, bytes)),
  ];
  verifyTargetProfileChunks(targetProfile, chunks);
  return { manifest, chunks, config, moduleId };
}

// Prepares and signs a project. `publisher` is { keyId, privateKey } with an
// Ed25519 CryptoKey; `zstd` is required only when compression is zstd.
export async function buildProject({ publisher, zstd, ...project }) {
  const prepared = await prepareProject(project);
  if (prepared.config.compression === 'zstd' && typeof zstd?.compress !== 'function') {
    throw new ProjectError('zstd compression needs a Node.js build with Zstandard support', { file: project.configPath ?? CONFIG_FILE, path: '/compression' });
  }
  const bytes = await buildPackage(prepared.manifest, prepared.chunks, { ...publisher, zstd });
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  return {
    bytes,
    manifest: prepared.manifest,
    player: prepared.config.player,
    config: prepared.config,
    sha256: Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join(''),
  };
}

// Reads a project directory with node:fs. `layout` is 'standard' or 'aist'.
// Missing optional files are skipped; the AIST layout requires all three.
export async function readProjectDirectory(root, { layout = 'standard', experimental = false } = {}) {
  const files = LAYOUTS[layout];
  if (!files) throw new TypeError('Unknown project layout: ' + layout);
  const { lstat, readFile, readdir } = await import('node:fs/promises');
  const { join } = await import('node:path');
  async function read(relative, limit, required) {
    const path = join(root, relative);
    let stats;
    try {
      stats = await lstat(path);
    } catch (error) {
      if (error.code === 'ENOENT' && !required) return undefined;
      if (error.code === 'ENOENT') throw new ProjectError('Required project file is missing', { file: relative });
      throw error;
    }
    if (!stats.isFile()) throw new ProjectError('Expected a regular file', { file: relative });
    if (stats.size > limit) throw new ProjectError('File exceeds ' + limit + ' bytes', { file: relative });
    return new Uint8Array(await readFile(path));
  }
  const text = (bytes, file) => {
    try {
      return decoder.decode(bytes);
    } catch (error) {
      throw new ProjectError('File is not valid UTF-8', { file, cause: error });
    }
  };
  const json = async (relative, required) => {
    const bytes = await read(relative, MAX_JSON_BYTES, required);
    return bytes === undefined ? undefined : parseJson(text(bytes, relative), relative);
  };
  const project = {
    layout,
    experimental,
    configPath: files.config ?? CONFIG_FILE,
    config: files.config ? await json(files.config, true) : {},
    sourcePath: files.source,
    source: text(await read(files.source, MAX_SOURCE_BYTES, true), files.source),
    stagePath: files.stage,
    stage: await json(files.stage, layout === 'aist'),
    scenePath: files.scene,
    scene: (await json(files.scene, layout === 'aist')) ?? DEFAULT_SCENE,
    audio: [],
  };
  if (files.audio && experimental) {
    let names = [];
    try {
      names = (await readdir(join(root, files.audio))).sort();
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    for (const name of names) {
      const match = audioName.exec(name);
      if (!match) continue;
      project.audio.push({ name: match[1], bytes: await read(join(files.audio, name), MAX_AUDIO_BYTES, true) });
    }
  } else if (files.audio && Array.isArray(project.config?.sounds)) {
    // Sound bindings name their files; only those are read (missing ones are reported by the builder).
    const names = [...new Set(project.config.sounds.map((binding) => binding?.asset))]
      .filter((name) => typeof name === 'string' && soundAsset.test(name)).sort();
    for (const name of names) {
      const bytes = await read(join(files.audio, name + '.wav'), MAX_AUDIO_BYTES, false);
      if (bytes) project.audio.push({ name, bytes });
    }
  }
  return project;
}
