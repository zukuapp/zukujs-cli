import { readWebStage } from './stage-2d.mjs';

// Profile IDs and manifest extension keys are part of signed packages that
// already-deployed readers (Android AAR, Spark web player) parse. The string
// values must stay exactly as they are; only the JavaScript names are neutral.
export const webStageProfile = 'web-2d-v1';
export const canvasStageProfile = 'web-android-canvas-2d-v1';
export const targetProfileExtension = 'zgis.aistTarget';
const decoder = new TextDecoder('utf-8', { fatal: true });

function renderer(id) {
  return { id, abiMin: '1.0', abiMaxExclusive: '2.0', features: ['render.2d'], tier: 'baseline' };
}

export function stageRendererBackends(profile = webStageProfile) {
  const web = renderer('web.webgl2');
  if (profile === webStageProfile) return [web];
  if (profile === canvasStageProfile) return [web, renderer('android.canvas')];
  throw new TypeError('Unsupported ZGIS renderer target');
}

// Android Canvas exposes the VM 1.0 instruction set and nine input slots.
// Operand widths let the publisher distinguish input operands from immediates.
const operandWidths = new Map([
  [0x01, 4], [0x02, 0], [0x03, 0], [0x04, 0], [0x05, 0], [0x06, 0], [0x07, 0], [0x08, 0], [0x09, 0],
  [0x10, 1], [0x11, 1], [0x12, 1], [0x13, 1], [0x20, 4], [0x21, 4],
  [0x30, 0], [0x31, 0], [0x32, 0], [0x33, 0], [0x34, 0], [0x35, 0],
]);

export function verifyTargetProfileChunks(profile, chunks) {
  if (profile === webStageProfile || profile === undefined) return;
  if (profile !== canvasStageProfile || chunks.length !== 3) throw new Error('Android Canvas requires a flat 2D stage with no model chunks');
  const [module, scene, stage] = chunks;
  if (module.bytes.length < 1 || module.bytes.length > 65536 || scene.bytes.length > 256 * 1024
    || stage.bytes.length > 256 * 1024) throw new Error('Android Canvas bootstrap exceeds its limits');
  const root = JSON.parse(decoder.decode(scene.bytes));
  if (typeof root.id !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(root.id)
    || !Array.isArray(root.entities) || root.entities.length || !Array.isArray(root.subworlds) || root.subworlds.length) {
    throw new Error('Android Canvas currently supports only the rectangle stage');
  }
  readWebStage(JSON.parse(decoder.decode(stage.bytes)));
  const bytes = module.bytes;
  for (let i = 0; i < bytes.length;) {
    const opcode = bytes[i++];
    const width = operandWidths.get(opcode);
    if (width === undefined || width > bytes.length - i || opcode === 0x12 && bytes[i] > 8) {
      throw new Error('Bytecode exceeds Android Canvas instruction or input support');
    }
    i += width;
  }
}
