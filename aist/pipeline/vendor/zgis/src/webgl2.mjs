import { openMeshes } from './webgl-mesh.mjs';

const features = Object.freeze(['render.2d', 'render.3d']);
const capabilities = Object.freeze(['graphics.draw', 'input.read']);

export function openWebGl2(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
  if (!gl) return null;
  let meshes;
  let lost = gl.isContextLost();
  const lose = (event) => {
    event.preventDefault();
    lost = true;
    meshes = undefined;
  };
  const restore = () => { lost = false; };
  canvas.addEventListener('webglcontextlost', lose);
  canvas.addEventListener('webglcontextrestored', restore);

  return {
    probe: Object.freeze({
      id: 'web.webgl2',
      abi: '1.0',
      features,
      capabilities,
      limits: Object.freeze({ textureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) }),
    }),
    draw(frame) {
      if (lost || gl.isContextLost()) return false;
      if (!Array.isArray(frame.rects) || frame.rects.length > 4096) throw new RangeError('Invalid frame rectangle count');
      color(frame.background);
      for (const rect of frame.rects) {
        if (![rect.x, rect.y, rect.width, rect.height].every(Number.isInteger)
          || rect.width < 0 || rect.height < 0) {
          throw new TypeError('Invalid drawing-buffer rectangle');
        }
        color(rect.color);
      }
      const width = gl.drawingBufferWidth;
      const height = gl.drawingBufferHeight;
      gl.viewport(0, 0, width, height);
      gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(...frame.background, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.SCISSOR_TEST);
      for (const rect of frame.rects) {
        const left = Math.max(0, rect.x);
        const top = Math.max(0, rect.y);
        const right = Math.min(width, rect.x + rect.width);
        const bottom = Math.min(height, rect.y + rect.height);
        if (right <= left || bottom <= top) continue;
        gl.scissor(left, height - bottom, right - left, bottom - top);
        gl.clearColor(...rect.color, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      gl.disable(gl.SCISSOR_TEST);
      return true;
    },
    uploadModel(model) {
      if (lost || gl.isContextLost()) throw new Error('Graphics device lost');
      meshes ??= openMeshes(gl);
      return meshes.add(model);
    },
    drawModel(mesh, matrix, tint) {
      if (lost || gl.isContextLost()) return false;
      color(tint);
      if (!meshes) throw new Error('No models loaded for this graphics device');
      meshes.draw(mesh, matrix, tint);
      return true;
    },
    close() {
      meshes?.close();
      meshes = undefined;
      canvas.removeEventListener('webglcontextlost', lose);
      canvas.removeEventListener('webglcontextrestored', restore);
    },
  };
}

function color(value) {
  if (!Array.isArray(value) || value.length !== 3
    || !value.every((component) => Number.isFinite(component) && component >= 0 && component <= 1)) {
    throw new TypeError('Expected three normalized RGB components');
  }
}
