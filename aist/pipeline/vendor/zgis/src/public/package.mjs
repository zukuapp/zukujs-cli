import * as builder from '../project-builder.mjs';
import { only } from './options.mjs';

export { buildPackage, openPackage, openPackageSource, PackageError } from '../package.mjs';
export { openHttpPackageSource } from '../http-source.mjs';

// Reads zgis.config.json, src/main.zs, stage.json, scene.json and the sound
// files named by sound bindings from a project directory. The result can be
// passed to prepareProject/buildProject.
export async function readProjectDirectory(root, options) {
  only(options, [], 'project directory');
  const { config, configPath, source, sourcePath, stage, stagePath, scene, scenePath, audio } =
    await builder.readProjectDirectory(root);
  return {
    config, configPath, source, sourcePath, scene, scenePath, stagePath,
    ...(stage === undefined ? {} : { stage }),
    ...(audio.length ? { audio } : {}),
  };
}
