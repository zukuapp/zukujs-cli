export type Position = readonly [number, number, number];

export interface SceneInput {
  id: string;
  entities?: Array<{ id: string; position?: Position; model?: string | null }>;
  subworlds?: Array<{ id: string; sceneId: string; position?: Position }>;
}

export class Scene {
  constructor(input: SceneInput);
  readonly id: string;
  readonly entities: ReadonlyArray<{ id: string; position: Position; model: string | null }>;
  readonly subworlds: ReadonlyArray<{ id: string; sceneId: string; position: Position }>;
}

export interface WorldInstance {
  scene: Scene;
  path: readonly string[];
  position: Position;
  children: readonly WorldInstance[];
}

export interface WorldSnapshot {
  tick: number;
  revision: number;
  root: WorldInstance | null;
}

/** Scene graph that switches scenes at tick boundaries. */
export class World {
  constructor(loadScene: (id: string) => Scene | SceneInput | Promise<Scene | SceneInput>);
  /** Loads a scene and its subworlds; the switch takes effect on the next advance(). Resolves false when a newer request replaced it. */
  requestSwitch(sceneId: string): Promise<boolean>;
  advance(): WorldSnapshot;
  snapshot(): WorldSnapshot;
}
