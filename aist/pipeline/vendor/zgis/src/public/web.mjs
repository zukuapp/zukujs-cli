import * as host from '../web-host.mjs';
import * as session from '../play-session.mjs';
import { WEB_OPTIONS, only } from './options.mjs';

export { readWebStage } from '../play-session.mjs';
export { webStageProfile } from '../renderer-profile.mjs';

export function openWebGame(options) {
  return host.openWebGame(only(options, WEB_OPTIONS, 'web game'));
}

export function openWebPlaySession(options) {
  return session.openWebPlaySession(only(options, WEB_OPTIONS, 'web play session'));
}
