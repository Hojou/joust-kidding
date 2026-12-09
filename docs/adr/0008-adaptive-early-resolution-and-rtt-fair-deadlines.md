# 8. Adaptive Early Resolution and RTT-Fair Per-Player Deadlines

> **Status**: Superseded; early resolution by [ADR 0009](./0009-fixed-length-combat-cycle.md), RTT-fair deadlines by [ADR 0010](./0010-one-window-combat-cycle-on-a-fixed-beat.md) (revises timing constraints in [ADR 0004](./0004-continuous-speed-timeline-and-momentum-modifiers.md) and [ADR 0006](./0006-procedural-web-audio-and-120-bpm-combat-cycle.md))

We decided to replace the mandatory fixed 3.0-second Planning Phase and 2.0-second Resolution Phase waits with an **adaptive Planning Phase** (`minPlanningMs` floor + `earlySettleMs` post-input combo settle grace once all alive human players have committed an Action, capped by `maxPlanningMs`) paired with a tight **concurrent Resolution Phase** (`~1.3s` Normal / `~1.1s` Blitz). In addition, to ensure fairness across high-latency links (e.g., Denmark–India), every client runs an identical local `maxPlanningMs` countdown and locks input at `0.0s`, while the server measures each client's RTT via WebSocket `ping`/`pong` and grants each player a personal wire-travel grace (`min(maxLagGraceMs, ceil(rttMs + jitterMarginMs))`), rejecting late packets from low-ping players after their own deadline expires.

## Considered Options

- **Fixed 3.0s Planning + 2.0s Resolution (status quo)**: Eliminates latency bias, but makes fast 1v1 or decisive exchanges feel sluggish while players wait out unused clock time.
- **Immediate fire on first Lock-In**: Breaks two-handed Direction-First combos (pressing a Direction immediately commits `Step` before the right hand selects `Fast Strike` / `Heavy Strike` / `Block`). Adding `minPlanningMs` + `earlySettleMs` preserves combo responsiveness while still firing early.
- **Equal server-clock cutoff with no RTT grace**: Causes high-RTT players to lose ~100–200ms of real decision time relative to local players.

## Consequences

- **Snappier pacing**: Normal (`1.0s` min / `0.35s` settle / `2.5s` max / `1.3s` Resolution) and Blitz (`0.75s` min / `0.25s` settle / `1.2s` max / `1.1s` Resolution) presets keep rounds crisp without penalizing newcomers or two-key combos.
- **Scalable simultaneous playback**: Concurrent `speedTimestamp`-driven Resolution fits 2–12 combatants inside the fixed Resolution Phase without sequential animation spillover.
- **Beat synchronization compatibility**: When the procedural 120 BPM Soundtrack ([ADR 0006](./0006-procedural-web-audio-and-120-bpm-combat-cycle.md)) is implemented, early resolution can optionally quantize to the next 500ms musical beat boundary.
