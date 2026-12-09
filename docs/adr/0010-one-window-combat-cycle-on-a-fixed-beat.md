# 10. One-Window Combat Cycle on a Fixed Beat

> **Status**: Accepted (supersedes the separate fixed-length phases and the lag stretch in [ADR 0009](./0009-fixed-length-combat-cycle.md), and the RTT-fair per-player deadlines in [ADR 0008](./0008-adaptive-early-resolution-and-rtt-fair-deadlines.md))

We decided that every Combat Cycle is one window: it opens with the outcome of the previous Combat Cycle, and players can change their Plan from its start until their own countdown ends. Players no longer alternate between watching and planning. Since a Plan for the next Combat Cycle could already be set while the last one played out, a separate Resolution Phase was only ever a difference on screen, and it made walking-only cycles feel slow. The server resolves on a fixed beat of the 120 BPM Soundtrack ([ADR 0006](./0006-procedural-web-audio-and-120-bpm-combat-cycle.md)) and never waits for a lagging player. Each player's countdown ends early enough for their Plan to reach the server in time: half their RTT plus a safety margin before the server resolves. The outcome reaches them half an RTT after it. So a player's Planning Phase is the Combat Cycle minus their own RTT and the margin, and only the lagging player pays for their lag. Every Combat Badge appears the moment the Combat Cycle starts, because reading the outcome is what tells a player how to react; the animation plays out underneath and may finish later. Tuned by playing a prototype, the Combat Cycle is 4 beats (2s, one bar of the Soundtrack), the safety margin is 60ms, and there is one pace: Blitz is dropped.

## Considered Options

- **Separate fixed-length Planning and Resolution Phases ([ADR 0009](./0009-fixed-length-combat-cycle.md))**: one steady rhythm, but every Combat Cycle spends its Resolution Phase watching, which is too long when players are only walking. Fighting and walking players share one Combat Cycle, so it can't suit both.
- **Wait for the lagging player (RTT-fair grace, [ADR 0008](./0008-adaptive-early-resolution-and-rtt-fair-deadlines.md))**: gives everyone the same Planning Phase, but stretches every player's Combat Cycle by up to the grace cap and knocks it off the beat. Waiting can't be avoided: a lagging player's later start and later deadline move together, so they only get more time if the Combat Cycle gets longer for everyone.
- **Show the Combat Badge when the blow lands**: easy to follow, but the slowest exchange lands at 0.75s, which eats the time a player has to plan after reading the outcome. That hurts most on a laggy connection, whose Planning Phase is already shorter.
- **3 beats (1.5s)**: walking is quicker, but Denmark–India leaves about 1.24s to plan after reading the outcome, which is too tight.
- **5 or 6 beats (2.5–3s)**: more time to think, but walking-only cycles drag, and the extra time is mostly spent waiting.
- **Keep Blitz as a second, faster pace**: at 2 beats Denmark–India leaves about 0.74s to plan, so it can't be played across the sessions it is meant for. A second pace is also a second rhythm to tune and test, and nothing needs it yet.
- **A larger safety margin (e.g. 120ms)**: fewer last-moment changes lost to a lag spike, but every player pays it on every Combat Cycle. It stays at today's 60ms; raise it only if playtests show lost changes feel unfair.

## Consequences

- Each player's Planning Phase is the Combat Cycle minus their RTT and the safety margin: with 2s and 60ms, about 1.92s at 20ms RTT, 1.74s at 200ms RTT and 1.59s at 350ms RTT.
- Walking takes one Step every 2s.
- The Blitz timing preset and the Pace dev button go away; the Combat Cycle has one length.
- The Soundtrack phrases in one bar per Combat Cycle, not the 10 beats of [ADR 0006](./0006-procedural-web-audio-and-120-bpm-combat-cycle.md).
- Between a player's countdown ending and the next outcome reaching them there is a short Locked Moment (their RTT plus the margin). Input then goes to the next Combat Cycle's Plan.
- Clients send every Plan change as it happens. The server uses the newest one that arrived before it resolves. A change delayed past that by a lag spike doesn't count, and the previous Plan plays out.
- The server needs each client's RTT and clock offset to tell it when its countdown ends. RTT is already measured for ADR 0008. `maxLagGraceMs` and the per-player late-packet rejection go away.
- Each client starts its Soundtrack beat on its own Combat Cycle starts, so players hear the same rhythm shifted by their own lag.
- Several Combat Badges in one exchange appear together, not one at a time as each blow lands.
- The very first Combat Cycle of a Round has no outcome to show; it opens with the countdown only.
