// Player session used by `zgis dev` and `zgis export`. It imports only the web
// host, the stage reader and the runtime 1.1 session, so exported players
// carry no compiler code.
import { openWebGame } from '../web-host.mjs';
import { readWebStage } from '../stage-2d.mjs';
import { attachStateSession, resumeOnGesture, soundContextFactory } from '../state-session.mjs';

const webStageKey = 'zgis.webStage';

// Everything the player can grant: drawing, input, persistent state slots and sound bindings.
export const PLAYER_CAPABILITIES = Object.freeze(['graphics.draw', 'input.read', 'save.local', 'audio.play']);

async function readStage(game) {
  const stageId = game.manifest.extensions?.[webStageKey];
  if (stageId === undefined) return null;
  if (!Number.isInteger(stageId) || stageId < 1 || !game.manifest.bootstrap.includes(stageId)) {
    throw new Error('Signed ZGIS web stage is missing');
  }
  const payload = await game.readAsset(stageId, 256 * 1024);
  const json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload));
  return { json, view: readWebStage(json) };
}

// A package without a stage opens in emit log mode: `stage` is null and
// `step` returns the VM result and events without drawing. Runtime 1.1
// packages carry `runtime` (state slots, sound bindings, reset).
export async function openPlayerSession({ onDebug, gestureTarget = globalThis, ...options }) {
  const game = await openWebGame({
    allowedCapabilities: PLAYER_CAPABILITIES,
    ...options,
    stateFeedback: true,
    playerPartition: 'local',
    audioContext: soundContextFactory(),
  });
  let runtime = null;
  try {
    const stage = await readStage(game);
    if (stage) {
      options.canvas.width = stage.view.width;
      options.canvas.height = stage.view.height;
    }
    runtime = await attachStateSession(game, { stage: stage?.json ?? null, onDebug });
    const release = game.audioContext ? resumeOnGesture(game.audioContext, gestureTarget) : () => {};
    const bytecode = await game.readAsset(game.manifest.entry.module, 65_536);
    return {
      manifest: game.manifest,
      stage: stage && { width: stage.view.width, height: stage.view.height },
      bytecode,
      runtime: runtime && {
        hostAbi: '1.1',
        slots: runtime.contract.state?.slots ?? [],
        sounds: runtime.contract.sounds,
        values: () => runtime.values(),
        assign: (values) => runtime.assign(values),
        reset: (resetOptions) => runtime.reset(resetOptions),
        flush: () => runtime.flush(),
        get halted() { return runtime.halted; },
      },
      step(inputs = []) {
        if (runtime) return runtime.step(inputs);
        const state = game.step(inputs);
        return stage ? { ...state, presented: game.draw(stage.view.frame(state.events)) } : state;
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
  } catch (error) {
    await runtime?.close();
    game.close();
    throw error;
  }
}
