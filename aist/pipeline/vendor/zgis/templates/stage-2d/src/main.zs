module game.main;

// Input slots (zgis.config.json player.inputs):
//   0-3 arrow keys, 4-7 on-screen buttons, 8 frame number.
// main starts with fresh variables on every tick. The square moves while an
// arrow key or button is held, and the block slides with the frame number.
export fn main(): i32 {
    let left = input(0) + input(4);
    let right = input(1) + input(5);
    let up = input(2) + input(6);
    let down = input(3) + input(7);
    let frame = input(8);

    let x = 144;
    let y = 104;
    if left > 0 { x = x - 96; }
    if right > 0 { x = x + 96; }
    if up > 0 { y = y - 72; }
    if down > 0 { y = y + 72; }
    emit(0, x);
    emit(1, y);

    let t = frame % 128;
    let offset = t * 4;
    if t > 63 { offset = (128 - t) * 4; }
    emit(2, 16 + offset);
    return frame;
}
