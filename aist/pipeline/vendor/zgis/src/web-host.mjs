import { openPackage, openPackageSource } from './package.mjs';
import { openVm, selectRenderer } from './runtime.mjs';
import { openWebGl2 } from './webgl2.mjs';
import { Scene, World } from './world.mjs';
import { openWebSaves } from './web-save.mjs';
import { openWebAudio } from './web-audio.mjs';
import { openWebFiles } from './web-files.mjs';
import { HOST_ABIS, STATE_CAPABILITY, TICK_FUEL, readRuntimeContract } from './state-feedback.mjs';

// Internal options (not on the public entry point): playerPartition,
// audioContext and pickFile supply flagged capabilities; stateFeedback is set
// only by sessions that run the runtime 1.1 feedback loop (state-session.mjs),
// which is the only way state.feedback is granted.
export async function openWebGame({
  canvas, bytes, source, wasm, trust, allowedCapabilities = [], playerPartition, audioContext, pickFile,
  stateFeedback = false,
}) {
  if (Boolean(source) === Boolean(bytes)) throw new TypeError('Expected one ZGIS package source');
  const game = source ? await openPackageSource(source, trust) : await openPackage(bytes, trust);
  // Exact string match: 1.0 and 1.1 only (not 1.01, 1.1.0 or 1.2).
  if (!HOST_ABIS.includes(game.manifest.hostAbi) || game.manifest.bytecodeVersion !== '1.0') {
    throw new Error('Unsupported ZGIS VM ABI');
  }
  // Validates zgis.state and zgis.sounds of 1.1 packages before any renderer work.
  const contract = readRuntimeContract(game.manifest);
  if (game.manifest.cloud?.required) throw new Error('Cloud is not configured for this web host');
  const renderer = openWebGl2(canvas);
  if (!renderer) throw new Error('No WebGL 2 context');
  let saves;
  let ownedAudioContext;
  try {
    const probe = renderer.probe;
    const available = [...probe.capabilities];
    if (playerPartition && globalThis.indexedDB) available.push('save.local');
    // A session may pass a factory so an AudioContext exists only for packages with sound bindings.
    if (typeof audioContext === 'function') {
      audioContext = audioContext(game.manifest, contract);
      ownedAudioContext = audioContext;
    }
    if (audioContext?.destination && audioContext.state !== 'closed'
      && ['createBuffer', 'createGain', 'createBufferSource'].every(name => typeof audioContext[name] === 'function')) {
      available.push('audio.play');
    }
    if (typeof pickFile === 'function' && typeof File === 'function') available.push('files.read');
    if (!selectRenderer(game.manifest.rendererBackends, [probe])) throw new Error('No compatible renderer');
    const approved = available.filter((item) => allowedCapabilities.includes(item));
    // The feedback session grants state.feedback itself; 1.0 packages never get it.
    if (stateFeedback && contract.state) approved.push(STATE_CAPABILITY);
    const denied = game.manifest.capabilities.required.find((item) => !approved.includes(item));
    if (denied === STATE_CAPABILITY && contract.hostAbi === '1.1') {
      throw new Error('Required host capability denied: state.feedback. This game uses state slots; open it with openWebPlaySession.');
    }
    if (denied !== undefined) throw new Error('Required host capability denied: ' + denied);
    const declared = game.manifest.capabilities;
    const hasCapability = (name) => approved.includes(name)
      && (declared.required.includes(name) || declared.optional.includes(name));
    if (hasCapability('save.local')) {
      try {
        saves = await openWebSaves({
          gameId: game.manifest.gameId,
          playerPartition,
          schemaVersion: game.manifest.saveSchemaVersion,
        });
      } catch (error) {
        if (declared.required.includes('save.local')) throw error;
      }
    }
    const audio = hasCapability('audio.play') ? openWebAudio(audioContext, game.readChunk) : undefined;
    const files = hasCapability('files.read') ? openWebFiles(pickFile) : undefined;
    const bytecode = await game.readChunk(game.manifest.entry.module);
    const sceneDecoder = new TextDecoder('utf-8', { fatal: true });
    const decodeScene = async (chunkId) =>
      new Scene(JSON.parse(sceneDecoder.decode(await game.readChunk(chunkId))));
    const root = await decodeScene(game.manifest.entry.scene);
    const scenes = game.manifest.extensions?.['zgis.scenes'];
    const cachedScenes = new Map([[root.id, root]]);
    const world = new World(async (id) => {
      const cached = cachedScenes.get(id);
      if (cached) return cached;
      if (!scenes || !Object.hasOwn(scenes, id) || !Number.isInteger(scenes[id])) {
        throw new Error('Scene not present in the signed package manifest');
      }
      const child = await decodeScene(scenes[id]);
      if (child.id !== id) throw new Error('Scene ID does not match the signed package manifest');
      cachedScenes.set(id, child);
      return child;
    });
    await world.requestSwitch(root.id);
    const vm = await openVm(wasm);
    vm.load(bytecode);
    let closed = false;
    return {
      manifest: game.manifest,
      ...(audio && { audio: Object.freeze({ play: audio.play }) }),
      ...(files && { files: Object.freeze({ pick: files.pick, read: files.read, release: files.release }) }),
      ...(saves && { save: Object.freeze({ read: saves.read, commit: saves.commit }) }),
      renderer: probe,
      // The session resumes an AudioContext it asked the host to create.
      ...(stateFeedback && ownedAudioContext && { audioContext: ownedAudioContext }),
      ...(stateFeedback && {
        // Runtime 1.1 tick: player slots need input.read (otherwise they read 0);
        // state slots are filled by compose either way. Fuel is the contract value.
        stepState(players, compose) {
          if (closed) throw new Error('Web game is closed');
          const values = hasCapability('input.read') ? players : players.map(() => 0);
          const result = vm.step(compose(values), TICK_FUEL);
          return { ...result, world: world.advance() };
        },
      }),
      step(inputs) {
        if (closed) throw new Error('Web game is closed');
        if (inputs?.length && !hasCapability('input.read')) throw new Error('Input capability denied');
        const result = vm.step(inputs);
        return { ...result, world: world.advance() };
      },
      draw(frame) {
        if (closed) throw new Error('Web game is closed');
        if (!hasCapability('graphics.draw')) throw new Error('Graphics capability denied');
        return renderer.draw(frame);
      },
      async readAsset(id, limit) {
        if (closed) throw new Error('Web game is closed');
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 32 * 1024 * 1024) {
          throw new RangeError('Invalid asset limit');
        }
        try {
          return await game.readChunk(id, { maxDecodedBytes: limit });
        } catch (error) {
          if (error.code === 'ChunkTooLarge') throw new RangeError('Requested asset exceeds the host limit');
          throw error;
        }
      },
      async loadModel(name) {
        if (closed || !hasCapability('graphics.draw')) throw new Error('Graphics capability denied');
        const models = game.manifest.extensions?.['zgis.models'];
        if (!models || !Object.hasOwn(models, name)) throw new Error('Model not in the signed package');
        const content = await game.readChunk(models[name]);
        if (closed) throw new Error('Web game is closed');
        const model = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(content));
        if (model.name !== name) throw new Error('Model name does not match the package manifest');
        return renderer.uploadModel(model);
      },
      drawModel(mesh, matrix, tint) {
        if (closed || !hasCapability('graphics.draw')) throw new Error('Graphics capability denied');
        return renderer.drawModel(mesh, matrix, tint);
      },
      close() {
        closed = true;
        audio?.close();
        files?.close();
        saves?.close();
        ownedAudioContext?.close?.().catch?.(() => {});
        renderer.close();
      },
    };
  } catch (error) {
    saves?.close();
    ownedAudioContext?.close?.().catch?.(() => {});
    renderer.close();
    throw error;
  }
}
