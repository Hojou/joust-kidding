# 4. Continuous Speed Timeline and Momentum Modifiers

> **Status**: Partly superseded by [ADR 0007](./0007-stagger-only-modifiers-guard-break-and-weight.md): Advantage is removed, and the Stagger rules there replace the "momentum modifiers" below.

We decided to resolve simultaneous Actions along a continuous numeric Speed timeline (`effectiveSpeed = baseSpeed - advantage + stagger`) rather than static categorical Priority tiers. Faster attacks disrupt and cancel slower attacks (`Disruption`), equal-speed attacks bounce with zero damage (`Clash`), retreating steps complete even when taking damage on the way out, and guessing wrong (whiffing an attack or blocking empty air) incurs a numeric speed penalty (`Stagger`) on the subsequent Planning Phase, while successful predictions grant a visual glowing aura and speed bonus (`Advantage`).

## Consequences

- Supersedes ADR 0003's discrete 5-tier Priority pipeline.
- All Actions, cards, and archetype stats are purely data-driven numeric values (`baseSpeed`, `damage`, `pushPower`, `bonusOnSuccess`, `penaltyOnFail`).
- The Planning Phase rhythm is locked to a fixed 3.0-second countdown with visual overhead Combat Badges (`HIT`, `BLOCKED`, `WHIFF`, `CLASH`, `DISRUPTED`) for instant causal clarity. *(Note: The fixed 3.0s wait was later revised to adaptive early resolution with RTT-fair deadlines in [ADR 0008](./0008-adaptive-early-resolution-and-rtt-fair-deadlines.md).)*
