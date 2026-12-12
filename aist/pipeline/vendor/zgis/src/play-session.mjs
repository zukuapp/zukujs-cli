import { buildPackage } from './package.mjs';
import { openWebGame } from './web-host.mjs';
import { ProjectError, prepareProject } from './project-builder.mjs';
import { attachStateSession, resumeOnGesture, soundContextFactory } from './state-session.mjs';

import { readWebStage } from './stage-2d.mjs';

export { readWebStage };

const webStageKey = 'zgis.webStage';

function integer(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

// Compatibility wrapper for the AIST preview and compiler worker. It builds a
// stage package with the fixed defaults those callers expect (stage required,
// graphics.draw + input.read, saveSchemaVersion 1) through the single project
// builder, and rethrows the original error types.
export async function prepareZgisProject({
  source, sourcePath, scene, stage, buildId, gameId, aistSource, verifyBytecode,
  targetProfile, aistTargetProfile,
}) {
  try {
    const { manifest, chunks } = await prepareProject({
      // Keep the compiler's own default file name for callers without a path.
      config: {}, source, sourcePath: sourcePath ?? '<source>', stage: stage ?? null, scene, buildId, gameId, aistSource,
      verifyBytecode,
      targetProfile: targetProfile ?? aistTargetProfile,
    });
    return { manifest, chunks };
  } catch (error) {
    throw error instanceof ProjectError && error.cause ? error.cause : error;
  }
}

export async function buildZgisProject({ publisher, ...project }) {
  const { manifest, chunks } = await prepareZgisProject(project);
  const bytes = await buildPackage(manifest, chunks, publisher);
  return { bytes, manifest };
}

async function readStage(game) {
  const stageId = game.manifest.extensions?.[webStageKey];
  if (stageId === undefined) return null;
  if (!integer(stageId, 1, 0xffff_ffff) || !game.manifest.bootstrap.includes(stageId)) {
    throw new Error('Signed ZGIS web stage is missing');
  }
  const payload = await game.readAsset(stageId, 256 * 1024);
  const json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload));
  return { json, view: readWebStage(json) };
}

function session(game, stage, runtime, { experimental = false, exposeAudio = true, release = () => {} } = {}) {
  return {
    manifest: game.manifest,
    renderer: game.renderer,
    // Direct audio stays with callers that supply their own AudioContext.
    ...(exposeAudio && game.audio && { audio: game.audio }),
    ...(game.files && { files: game.files }),
    // Saves stay behind the experimental flag until the embed save API is public.
    ...(experimental && game.save && { save: game.save }),
    // Runtime 1.1 packages with state slots: read and reset the state.
    ...(runtime?.contract.state && {
      state: Object.freeze({
        values: () => runtime.values(),
        reset: (options) => runtime.reset(options),
        get halted() { return runtime.halted; },
      }),
    }),
    step(inputs = []) {
      if (runtime) return runtime.step(inputs);
      const state = game.step(inputs);
      return { ...state, presented: game.draw(stage.view.frame(state.events)) };
    },
    // Sends pending persist values before the save store closes.
    async close() {
      release();
      try {
        await runtime?.close();
      } finally {
        game.close();
      }
    },
  };
}

// Opens a package that draws through its signed 2D stage. Runtime 1.1
// packages run the state feedback loop: persist slots are stored when the
// page allows save.local, sound bindings play when it allows audio.play.
export async function openWebPlaySession({ experimental, ...options }) {
  const { canvas } = options;
  const allowed = options.allowedCapabilities ?? [];
  const audioContext = options.audioContext ?? (allowed.includes('audio.play') ? soundContextFactory() : undefined);
  const game = await openWebGame({
    ...options,
    stateFeedback: true,
    ...(options.playerPartition === undefined && allowed.includes('save.local') ? { playerPartition: 'local' } : {}),
    ...(audioContext && { audioContext }),
  });
  let runtime = null;
  try {
    const stage = await readStage(game);
    if (!stage) throw new Error('Signed ZGIS web stage is missing');
    canvas.width = stage.view.width;
    canvas.height = stage.view.height;
    runtime = await attachStateSession(game, { stage: stage.json });
    const release = game.audio && !options.audioContext ? resumeOnGesture(game.audioContext) : () => {};
    return session(game, stage, runtime, { experimental, release, exposeAudio: Boolean(options.audioContext) });
  } catch (error) {
    await runtime?.close();
    game.close();
    throw error;
  }
}
