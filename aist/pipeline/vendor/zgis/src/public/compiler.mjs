import * as builder from '../project-builder.mjs';
import { BUILD_OPTIONS, PROJECT_OPTIONS, only } from './options.mjs';

export { compile, CompileError } from '../compiler.mjs';
export { ProjectError } from '../project-builder.mjs';

export function prepareProject(options) {
  return builder.prepareProject(only(options, PROJECT_OPTIONS, 'project'));
}

export function buildProject(options) {
  return builder.buildProject(only(options, [...PROJECT_OPTIONS, ...BUILD_OPTIONS], 'project'));
}

export function readProjectConfig(input, options) {
  return builder.readProjectConfig(input, only(options, ['file', 'hasStage'], 'config'));
}
