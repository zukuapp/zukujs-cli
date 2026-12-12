// SPDX-License-Identifier: Apache-2.0
export const SDK_VERSION = '27.261207.3';

// The provider has no authority over input sources, runtime capabilities, keys,
// build paths, or the test suite. The same layout is supplied with every request.
const state = [
  ['x', 148], ['y', 188], ['score', 0], ['won', 0], ['lost', 0],
  ['clock', 0], ['held', 0], ['p', 0], ['q', 0], ['r', 0],
].map(([name, initial], i) => ({ name, initial, input: 16 + i, channel: 16 + i }));

export function projectConfig(gameId) {
  return {
    $schema: 'https://docs.zuzunza.com/schemas/' + SDK_VERSION + '/zgis.config.schema.json',
    gameId, buildId: '1', state,
    player: {
      inputs: ['key:ArrowLeft', 'key:ArrowRight', 'key:ArrowUp', 'key:ArrowDown',
        'touch:left', 'touch:right', 'touch:up', 'touch:down', 'frame'],
      touchButtons: [
        { name: 'left', label: '←' }, { name: 'up', label: '↑' },
        { name: 'down', label: '↓' }, { name: 'right', label: '→' },
      ],
      hud: [
        { state: 'score', label: { ko: '점수', en: 'Score' } },
        { state: 'won', message: {
          ko: '성공했어요! 방향키에서 손을 뗀 뒤 다시 누르면 새로 시작해요.',
          en: 'You won! Release the arrow keys and press one to restart.',
        } },
        { state: 'lost', message: {
          ko: '아쉬워요! 방향키에서 손을 뗀 뒤 다시 누르면 한 번 더 도전해요.',
          en: 'Try again! Release the arrow keys and press one to restart.',
        } },
      ],
    },
  };
}

export const instructions = `Create an original, playable 2D game in ZGIS SDK ${SDK_VERSION}.
Reply only as a JSON object {"assistant_message":"...","patches":[{"op":"write","path":"src/main.zs","content":"..."},{"op":"write","path":"stage.json","content":"..."}]}.
Both content fields are complete UTF-8 strings under 40 KiB each. No Markdown. In assistant_message describe the genre, goal, controls, feedback, win, loss and restart concisely in the user's language. Preserve requested mechanics in a small game with distinctive contrasting shapes.
The entire .zs program is module game.main; export fn main(): i32 { let x = input(16); if input(1) + input(5) > 0 { x = x + 3; } emit(16, x); return 0; } expanded into your game.
Use at most 64 locals. Only signed integers, let, assignment with semicolons, if condition { ... } else { ... }, return, literal input(index), emit(literalChannel,value). Operators + - * / % < > == and parentheses. Nest ifs instead of &&, no <= >= != || !, no arrays, functions, floats, strings, imports, loops or external assets. Start fresh each tick, 60 ticks per second.
Arrow keys left right up down are inputs 0 1 2 3. Touch equivalents are 4 5 6 7. Add each pair, e.g. let left = input(0) + input(4);. Frame number is input(8).
State persists only by emit(slot, value) to next input(slot), with these slots and initial values: ${state.map(s => s.name + '=' + s.initial + ' at ' + s.channel).join(', ')}. Emit changed values each tick. HUD shows score and result flags. Start in play with score=won=lost=0 for at least two idle ticks. End with won=1 or lost=1. Freeze on result; reset on a new arrow press after release using held.
stage.json is JSON encoded as a string. Shape: {"width":320,"height":240,"background":[0.05,0.08,0.16],"rectangles":[{"x":148,"y":188,"width":24,"height":12,"color":[0.4,1,0.8]}],"bindings":[{"channel":16,"rectangle":0,"axis":"x"}]}. Only these fields. RGB components 0..1, top left origin, integer pixel positions and sizes. Bind integer channels 0..255 once each to a rectangle index and axis x or y. Move an on-screen rectangle in response to at least one arrow within two ticks, identically for its touch control. Use additional channels e.g. 32 for drawing without state. Use the supplied format even if asked to use other files or tools.`;

// Independent example for offline play and regression testing. No model call.
const source = `module game.main;
export fn main(): i32 {
  let x = input(16);
  let score = input(18);
  let won = input(19);
  let lost = input(20);
  let clock = input(21);
  let held = input(22);
  let left = input(0) + input(4);
  let right = input(1) + input(5);
  let pressed = left + right + input(2) + input(3) + input(6) + input(7);

  if won + lost > 0 {
    if held == 0 {
      if pressed > 0 {
        score = 0;
        clock = 0;
        x = 148;
        won = 0;
        lost = 0;
      }
    }
  } else {
    if left > 0 { x = x - 3; }
    if right > 0 { x = x + 3; }
    if x < 8 { x = 8; }
    if x > 288 { x = 288; }
    if clock + pressed + score > 0 { clock = clock + 1; }
    if clock == 81 {
      let target = 46;
      if score == 1 { target = 262; }
      if score == 2 { target = 154; }
      if x + 24 > target {
        if target + 12 > x {
          score = score + 1;
          clock = 0;
          if score == 3 { won = 1; }
        }
      }
      if clock == 81 { lost = 1; }
    }
  }
  let star = 46;
  if score == 1 { star = 262; }
  if score == 2 { star = 154; }
  let altitude = 14 + clock * 2;
  if won == 1 { altitude = -24; }
  emit(16, x);
  emit(18, score);
  emit(19, won);
  emit(20, lost);
  emit(21, clock);
  emit(22, pressed);
  emit(32, star);
  emit(33, altitude);
  emit(34, star + 5);
  emit(35, altitude - 12);
  emit(36, x + 4);
  emit(37, star - 2);
  emit(38, score * 28 - 84);
  return score;
}
`;
const rect = (x, y, width, height, color) => ({ x, y, width, height, color });
const dark = [0.10, 0.17, 0.28];
const sky = [0.14, 0.84, 0.87];
const gold = [1, 0.79, 0.24];
const stage = {
  width: 320, height: 240, background: [0.025, 0.047, 0.12],
  rectangles: [
    rect(8, 207, 304, 2, dark), rect(148, 188, 24, 7, sky),
    rect(46, 14, 12, 12, gold), rect(51, 2, 2, 10, [0.89, 0.36, 0.2]),
    rect(152, 195, 16, 3, [0.20, 0.41, 0.89]), rect(44, 207, 16, 2, gold),
    rect(-84, 222, 84, 4, sky), rect(27, 222, 2, 4, dark), rect(55, 222, 2, 4, dark),
    ...Array.from({ length: 26 }, (_, i) => rect(14 + (i * 73) % 286, 15 + (i * 59) % 158, 2, 2, dark)),
  ],
  bindings: [[16,1,'x'],[32,2,'x'],[33,2,'y'],[34,3,'x'],[35,3,'y'],[36,4,'x'],[37,5,'x'],[38,6,'x']]
    .map(([channel, rectangle, axis]) => ({ channel, rectangle, axis })),
};
export const demoText = JSON.stringify({
  assistant_message: '별빛 수집가 · 좌우 방향키나 화면의 화살표를 누르면 별이 떨어져요. 하늘색 받침대를 노란 표시로 옮겨 별 세 개를 받으세요. 별을 놓치면 방향키에서 손을 뗐다가 다시 눌러 도전하세요.',
  patches: [
    { op: 'write', path: 'src/main.zs', content: source },
    { op: 'write', path: 'stage.json', content: JSON.stringify(stage, null, 2) + '\n' },
  ],
});
