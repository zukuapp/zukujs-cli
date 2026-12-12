module game.dodge;

// Input slots 0-4 come from the player (zgis.config.json player.inputs):
//   0 ArrowLeft, 1 ArrowRight, 2 left button, 3 right button, 4 frame number.
// Input slots 8-12 are state slots (zgis.config.json state): the value last
// emitted on channels 16-19 and 24 comes back on the next tick. main itself
// starts with fresh variables on every tick.
export fn main(): i32 {
    let left = input(0) + input(2);
    let right = input(1) + input(3);
    let frame = input(4);
    let x = input(8);
    let score = input(9);
    let best = input(10);
    let over = input(11);
    let held = input(12);
    let pressed = 0;
    if left + right > 0 { pressed = 1; }

    if over > 0 {
        // Game over: release every key, then press one to play again.
        if pressed == 0 { held = 0; }
        if held == 0 {
            if pressed > 0 {
                over = 0;
                score = 0;
                x = 152;
                held = 1;
                emit(23, 0 - 320);
            }
        }
    } else {
        held = pressed;
        if left > 0 { x = x - 4; }
        if right > 0 { x = x + 4; }
        if x < 0 { x = 0; }
        if x > 304 { x = 304; }
        // The falling block: a new column every second, 4 pixels per tick.
        let ox = ((frame / 60) * 37 + 11) % 304;
        let oy = (frame % 60) * 4;
        emit(21, ox);
        emit(22, oy);
        if oy > 200 {
            if oy < 232 {
                if x + 16 > ox {
                    if ox + 16 > x {
                        over = 1;
                        emit(20, 1);
                        emit(23, 0);
                    }
                }
            }
        }
        if over == 0 {
            if oy == 236 { score = score + 1; }
        }
        if score > best { best = score; }
    }
    emit(16, x);
    emit(17, score);
    emit(18, best);
    emit(19, over);
    emit(24, held);
    return score;
}
