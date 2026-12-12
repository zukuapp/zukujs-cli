const identity = [0, 0, 0];
const identifier = /^[A-Za-z0-9_.-]{1,128}$/;

function requireId(value) {
  if (typeof value !== 'string' || !identifier.test(value)) throw new TypeError('Invalid scene ID');
  return value;
}

function position(value = identity) {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
    throw new TypeError('Expected a finite 3D position');
  }
  return Object.freeze([...value]);
}

export class Scene {
  constructor({ id, entities = [], subworlds = [] }) {
    if (!Array.isArray(entities) || !Array.isArray(subworlds)
      || entities.length > 4096 || subworlds.length > 256) {
      throw new RangeError('Scene allocation limit exceeded');
    }
    this.id = requireId(id);
    this.entities = Object.freeze(entities.map(({ id, position: location, model = null }) =>
      Object.freeze({ id: requireId(id), position: position(location), model: model === null ? null : requireId(model) })));
    this.subworlds = Object.freeze(subworlds.map(({ id, sceneId, position: location }) =>
      Object.freeze({ id: requireId(id), sceneId: requireId(sceneId), position: position(location) })));
    for (const collection of [this.entities, this.subworlds]) {
      if (new Set(collection.map((entry) => entry.id)).size !== collection.length) {
        throw new TypeError('Duplicate scene member ID');
      }
    }
    Object.freeze(this);
  }
}

export class World {
  #root = null;
  #ready = null;
  #requested = 0;
  #revision = 0;
  #tick = 0;

  constructor(loadScene) {
    if (typeof loadScene !== 'function') throw new TypeError('Expected a scene loader');
    this.loadScene = loadScene;
  }

  async requestSwitch(sceneId) {
    requireId(sceneId);
    const request = ++this.#requested;
    this.#ready = null;
    let remainingWorlds = 1024;
    let remainingEntities = 32_768;
    const build = async (id, chain, location, path) => {
      if (request !== this.#requested) return null;
      if (chain.includes(id)) throw new TypeError('Scene dependency cycle at ' + id);
      if (chain.length >= 16 || --remainingWorlds < 0) throw new RangeError('World nesting or count limit exceeded');
      const data = await this.loadScene(id);
      if (request !== this.#requested) return null;
      const scene = data instanceof Scene ? data : new Scene(data);
      if (id !== scene.id) throw new TypeError('Loaded scene ID does not match ' + id);
      remainingEntities -= scene.entities.length;
      if (remainingEntities < 0) throw new RangeError('World entity limit exceeded');
      const children = [];
      for (const child of scene.subworlds) {
        const instance = await build(child.sceneId, [...chain, id],
          location.map((entry, i) => entry + child.position[i]), [...path, child.id]);
        if (!instance) return null;
        children.push(instance);
      }
      return Object.freeze({
        scene,
        path: Object.freeze([...path]),
        position: position(location),
        children: Object.freeze(children),
      });
    };
    const root = await build(sceneId, [], identity, []);
    if (root === null || request !== this.#requested) return false;
    this.#ready = root;
    return true;
  }

  advance() {
    this.#tick++;
    if (this.#ready) {
      this.#root = this.#ready;
      this.#ready = null;
      this.#revision++;
    }
    return this.snapshot();
  }

  snapshot() {
    return Object.freeze({ tick: this.#tick, revision: this.#revision, root: this.#root });
  }
}
