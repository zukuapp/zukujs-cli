const faces = [
  { normal: [0, 0, 1], vertices: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
  { normal: [0, 0, -1], vertices: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
  { normal: [1, 0, 0], vertices: [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]] },
  { normal: [-1, 0, 0], vertices: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]] },
  { normal: [0, 1, 0], vertices: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]] },
  { normal: [0, -1, 0], vertices: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]] },
];
const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];

export function box(width, height, depth) {
  const dimensions = [width, height, depth].map(Math.fround);
  if (!dimensions.every((edge) => Number.isFinite(edge) && edge >= 0.001 && edge <= 1_000_000)) {
    throw new RangeError('Box dimensions must be between 0.001 and 1000000 metres');
  }
  const half = dimensions.map((edge) => Math.fround(edge / 2));
  const vertices = [];
  const indices = [];
  for (const { normal, vertices: corners } of faces) {
    const start = vertices.length;
    for (const [index, corner] of corners.entries()) {
      vertices.push({ position: corner.map((sign, axis) => half[axis] * sign), normal: [...normal], uv: [...uv[index]] });
    }
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }
  return { vertices, indices, bounds: { min: half.map((edge) => -edge), max: half } };
}

export const MAX_EXTRUSION_POINTS = 64;

export function extrude(depth, points) {
  if (!Number.isFinite(depth) || depth < 0.001 || depth > 1_000_000) {
    throw new RangeError('Extrusion depth must be between 0.001 and 1000000 metres');
  }
  if (!Array.isArray(points) || points.length < 3 || points.length > MAX_EXTRUSION_POINTS) {
    throw new RangeError('Extrusion requires 3 to 64 points');
  }
  const corners = Array.from(points, (point) => {
    if (!Array.isArray(point) || point.length !== 2 ||
      ![point[0], point[1]].every((coordinate) => typeof coordinate === 'number'
        && Number.isFinite(coordinate) && Math.abs(coordinate) <= 1_000_000)) {
      throw new RangeError('Invalid extrusion point');
    }
    return point.map((coordinate) => Math.fround(coordinate) || 0);
  });
  const count = corners.length;
  const cross = ([ax, ay], [bx, by], [cx, cy]) =>
    (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const winding = Math.sign(cross(corners[0], corners[1], corners[2]));
  // Requiring each edge to support the entire profile also excludes self-intersection.
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count;
    if (!winding || corners.some((point, index) => index !== i && index !== next
      && Math.sign(cross(corners[i], corners[next], point)) !== winding)) {
      throw new RangeError('Extrusion profile must be strictly convex');
    }
  }
  const ordered = winding > 0 ? corners : [corners[0], ...corners.slice(1).reverse()];
  const minX = Math.min(...ordered.map(([x]) => x));
  const maxX = Math.max(...ordered.map(([x]) => x));
  const minY = Math.min(...ordered.map(([, y]) => y));
  const maxY = Math.max(...ordered.map(([, y]) => y));
  const z = Math.fround(Math.fround(depth) / 2);
  const vertices = [];
  const indices = [];

  for (const sign of [-1, 1]) {
    const first = vertices.length;
    for (const [x, y] of ordered) {
      vertices.push({
        position: [x, y, sign * z], normal: [0, 0, sign],
        uv: [Math.fround((x - minX) / (maxX - minX)), Math.fround((y - minY) / (maxY - minY))],
      });
    }
    for (let i = 1; i < count - 1; i++) {
      if (sign > 0) indices.push(first, first + i, first + i + 1);
      else indices.push(first, first + i + 1, first + i);
    }
  }

  const edges = ordered.map(([ax, ay], i) => {
    const [bx, by] = ordered[(i + 1) % count];
    const dx = bx - ax;
    const dy = by - ay;
    return { ax, ay, bx, by, dx, dy, length: Math.sqrt(dx * dx + dy * dy) };
  });
  const perimeter = edges.reduce((sum, edge) => sum + edge.length, 0);
  let distance = 0;
  for (const { ax, ay, bx, by, dx, dy, length } of edges) {
    const first = vertices.length;
    const normal = [Math.fround(dy / length) || 0, Math.fround(-dx / length) || 0, 0];
    const u0 = Math.fround(distance / perimeter);
    distance += length;
    const u1 = Math.fround(distance / perimeter);
    vertices.push(
      { position: [ax, ay, -z], normal: [...normal], uv: [u0, 0] },
      { position: [bx, by, -z], normal: [...normal], uv: [u1, 0] },
      { position: [bx, by, z], normal: [...normal], uv: [u1, 1] },
      { position: [ax, ay, z], normal: [...normal], uv: [u0, 1] },
    );
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  return { vertices, indices, bounds: { min: [minX, minY, -z], max: [maxX, maxY, z] } };
}
