function integer(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function rgb(value) {
  if (!Array.isArray(value) || value.length !== 3
    || !value.every((component) => typeof component === 'number' && component >= 0 && component <= 1)) {
    throw new TypeError('Invalid ZGIS stage RGB color');
  }
  return [...value];
}

export function readWebStage({ width, height, background, rectangles, bindings = [] }) {
  if (!integer(width, 1, 2048) || !integer(height, 1, 2048)
    || !Array.isArray(rectangles) || rectangles.length > 512
    || !Array.isArray(bindings) || bindings.length > 256) {
    throw new RangeError('Invalid ZGIS stage dimensions or limits');
  }
  const rects = rectangles.map((rect) => {
    if (![rect.x, rect.y].every((coordinate) => integer(coordinate, -2048, 2048))
      || ![rect.width, rect.height].every((length) => integer(length, 1, 2048))) {
      throw new RangeError('Invalid ZGIS stage rectangle');
    }
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, color: rgb(rect.color) };
  });
  const channels = new Map();
  for (const { channel, rectangle, axis } of bindings) {
    if (!integer(channel, 0, 255) || !integer(rectangle, 0, rects.length - 1)
      || !['x', 'y'].includes(axis) || channels.has(channel)) {
      throw new RangeError('Invalid or repeated ZGIS event binding');
    }
    channels.set(channel, { rectangle, axis });
  }
  const base = rgb(background);
  return {
    width,
    height,
    frame(events) {
      for (const { channel, value } of events) {
        const binding = channels.get(channel);
        if (!binding) continue;
        const limit = binding.axis === 'x' ? width : height;
        rects[binding.rectangle][binding.axis] = Math.min(limit, Math.max(-limit, value));
      }
      return { background: [...base], rects: rects.map((rect) => ({ ...rect, color: [...rect.color] })) };
    },
  };
}
