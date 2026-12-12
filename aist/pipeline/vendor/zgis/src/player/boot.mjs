// Page entry for an exported player: reads player.json next to the page.
import { createPlayer } from './player.mjs';
import { pickLanguage } from './messages.mjs';

const root = document.getElementById('zgis-player');
const language = pickLanguage(navigator.languages ?? [navigator.language]);
document.documentElement.lang = language;
const player = createPlayer(root, { language });
const response = await fetch('player.json', { cache: 'no-store' });
await player.open(await response.json());
