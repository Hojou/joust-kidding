# 6. Procedural Web Audio Engine and 120 BPM Combat Cycle

> **Timing Note**: Adaptive early resolution and RTT-fair Planning Phase deadlines were introduced in [ADR 0008](./0008-adaptive-early-resolution-and-rtt-fair-deadlines.md); when audio is implemented, early resolution can optionally quantize to the next 500ms beat boundary.

We decided to lock the game's recurring loop into a 5.0-second Combat Cycle (strictly 3.0s Planning Phase + 2.0s Resolution Phase) synchronized to an upbeat 120 BPM procedural Web Audio soundtrack. Rather than shipping heavy audio files (.mp3/.ogg) or complex binary tracker files (.mod/.xm), both the medieval tavern Soundtrack and combat Audio Cues are generated in pure TypeScript using native browser Web Audio synthesis (Karplus-Strong plucked lute, flute oscillator, filtered percussion, and noise bursts).

## Consequences

- Locks the combat timeline to a strict 10-beat phrasing cycle at 120 BPM (500ms per beat): Beats 1–6 (3.0s) handle Action selection and smooth continuous countdown, while Beats 7–10 (2.0s) execute movement, simultaneous combat resolution, 3D floor highlights, and floating Combat Badges (`HIT`, `BLOCKED`, `WHIFF`, `CLASH`, `DISRUPTED`).
- The 2.0-second Resolution window provides 4 full musical beats for combat sound effects (blade swing on Beat 7, impact/block clang on Beat 8, recoil/bounce on Beat 9, and turn turnaround on Beat 10).
- Zero audio asset payload (0 KB audio downloads), maintaining sub-second join times and smooth performance across low-spec VDI hardware.
- Audio is strictly supportive: visual cues (Combat Badges, countdown timer) remain fully self-sufficient so players can play with audio muted.
- Sample-accurate beat synchronization is available directly via `AudioContext.currentTime`, allowing UI and animations to bounce on-beat.
