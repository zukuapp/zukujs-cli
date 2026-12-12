module game.main;

// Input slot 0 is the frame number (zgis.config.json player.inputs).
// Without stage.json the player shows every emit in a log, so this
// game emits the elapsed seconds once per second at 60 ticks per second.
export fn main(): i32 {
    let frame = input(0);
    if frame % 60 == 0 {
        emit(1, frame / 60);
    }
    return frame;
}
