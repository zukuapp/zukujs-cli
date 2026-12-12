// Option allowlists for the public entry points. The internal builder and
// web host accept more options (internal build targets, flagged capabilities);
// the public subpaths accept only the options listed here.
export const PROJECT_OPTIONS = Object.freeze([
  'config', 'configPath', 'source', 'sourcePath', 'stage', 'stagePath', 'scene', 'scenePath', 'buildId', 'verifyBytecode',
  // Sound files named by sound bindings (assets/audio/<name>.wav).
  'audio',
]);
export const BUILD_OPTIONS = Object.freeze(['publisher', 'zstd']);
export const WEB_OPTIONS = Object.freeze(['canvas', 'bytes', 'source', 'wasm', 'trust', 'allowedCapabilities']);

export function only(options, allowed, what) {
  if (options === undefined) return {};
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Expected an options object for ' + what);
  }
  for (const key of Object.keys(options)) {
    if (!allowed.includes(key)) throw new TypeError('Unknown ' + what + ' option: ' + key);
  }
  return options;
}
