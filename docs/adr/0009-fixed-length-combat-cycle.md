# 9. Fixed-Length Combat Cycle

> **Status**: Accepted in part. No early resolution and a fixed-length Combat Cycle still stand. The separate Planning and Resolution Phases and the lag stretch are superseded by [ADR 0010](./0010-one-window-combat-cycle-on-a-fixed-beat.md). (It superseded the adaptive early resolution in [ADR 0008](./0008-adaptive-early-resolution-and-rtt-fair-deadlines.md).)

We decided that the Planning Phase and the Resolution Phase each have a fixed length, and the Planning Phase never ends early when every player has chosen. Players should learn one steady rhythm and get exactly the same time to react every Combat Cycle. Adaptive early resolution made the timer cut off seemingly at random: the first direction key started a hidden 350ms countdown, so a two-key combo could resolve as a bare Step. A fixed cycle also brings back beat sync with the 120 BPM Soundtrack ([ADR 0006](./0006-procedural-web-audio-and-120-bpm-combat-cycle.md)). Resolution is shortened to what the slowest exchange needs to be read, instead of a padded 1.3s. The exact lengths are tuned by prototype.

## Consequences

- A fast exchange no longer finishes early, so a cycle can feel slower than ADR 0008's best case. We accept this for predictability.
- With nothing resolving early, there's no "committed" state: whatever Plan is set when the Planning Phase ends is what happens. "Lock-In" is renamed **Plan** in the glossary.
- A lagging player can still lengthen a cycle by up to `maxLagGraceMs`.
- Because Planning can't be shortened, a player can set the next cycle's Plan during the Resolution Phase (one cycle ahead), so walking-only cycles flow without waiting.
