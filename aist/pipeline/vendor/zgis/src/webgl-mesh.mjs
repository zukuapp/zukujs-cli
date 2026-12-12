const vertex = [
  '#version 300 es',
  'layout(location = 0) in vec3 point;',
  'uniform mat4 transform;',
  'void main() { gl_Position = transform * vec4(point, 1.0); }',
].join('\n');
const fragment = [
  '#version 300 es',
  'precision mediump float;',
  'uniform vec3 tint;',
  'out vec4 color;',
  'void main() { color = vec4(tint, 1.0); }',
].join('\n');

function floats(value, length) {
  return Array.isArray(value) && value.length === length
    && value.every((entry) => Number.isFinite(Math.fround(entry)) && typeof entry === 'number');
}

function shader(gl, type, source) {
  const result = gl.createShader(type);
  if (!result) throw new Error('Cannot allocate WebGL shader');
  gl.shaderSource(result, source);
  gl.compileShader(result);
  if (gl.getShaderParameter(result, gl.COMPILE_STATUS)) return result;
  gl.deleteShader(result);
  throw new Error('Cannot compile ZGIS mesh shader');
}

export function openMeshes(gl) {
  const program = gl.createProgram();
  if (!program) throw new Error('Cannot allocate WebGL program');
  const shaders = [];
  const meshes = new Map();
  let next = 0;
  let gpuBytes = 0;
  try {
    shaders.push(shader(gl, gl.VERTEX_SHADER, vertex));
    shaders.push(shader(gl, gl.FRAGMENT_SHADER, fragment));
    for (const value of shaders) gl.attachShader(program, value);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Cannot link ZGIS mesh shaders');
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  } finally {
    for (const value of shaders) gl.deleteShader(value);
  }
  const transform = gl.getUniformLocation(program, 'transform');
  const tint = gl.getUniformLocation(program, 'tint');

  function release({ vao, position, index }) {
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(position);
    gl.deleteBuffer(index);
  }

  return {
    add({ vertices, indices }) {
      if (meshes.size >= 128 || !Array.isArray(vertices) || vertices.length < 3 || vertices.length > 65_536
        || !vertices.every((entry) => floats(entry?.position, 3))
        || !Array.isArray(indices) || indices.length < 3 || indices.length > 393_216
        || indices.length % 3 !== 0 || !indices.every((index) =>
          Number.isInteger(index) && index >= 0 && index < vertices.length)) {
        throw new RangeError('Invalid or oversized indexed mesh');
      }
      const size = vertices.length * 12 + indices.length * 2;
      if (size + gpuBytes > 8 * 1024 * 1024) throw new RangeError('WebGL mesh memory limit exceeded');
      const vao = gl.createVertexArray();
      const position = gl.createBuffer();
      const index = gl.createBuffer();
      const resource = { vao, position, index, count: indices.length };
      if (!vao || !position || !index) {
        release(resource);
        throw new Error('Cannot allocate WebGL mesh');
      }
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, position);
      gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from(vertices.flatMap((entry) => entry.position)), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, Uint16Array.from(indices), gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      if (gl.getError() !== gl.NO_ERROR) {
        release(resource);
        throw new Error('Cannot upload WebGL mesh');
      }
      const ref = Object.freeze({ id: next++ });
      meshes.set(ref, resource);
      gpuBytes += size;
      return ref;
    },
    draw(ref, matrix, color) {
      const resource = meshes.get(ref);
      if (!resource || !floats(matrix, 16) || !floats(color, 3)) throw new TypeError('Invalid mesh draw command');
      gl.useProgram(program);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(transform, false, matrix);
      gl.uniform3fv(tint, color);
      gl.bindVertexArray(resource.vao);
      gl.drawElements(gl.TRIANGLES, resource.count, gl.UNSIGNED_SHORT, 0);
      gl.bindVertexArray(null);
      gl.disable(gl.DEPTH_TEST);
    },
    close() {
      for (const resource of meshes.values()) release(resource);
      meshes.clear();
      gl.deleteProgram(program);
    },
  };
}
