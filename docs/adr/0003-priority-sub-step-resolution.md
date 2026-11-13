# 3. Priority Sub-Step Resolution Pipeline

> **Status**: Superseded by [ADR 0004](./0004-continuous-speed-timeline-and-momentum-modifiers.md)

We decided to resolve simultaneous turns using a deterministic, 5-tier Priority sub-step pipeline (`Reflex` > `Fast Attack` > `Step/Collision` > `Heavy Attack` > `Hazards`). When two entities step onto the same tile, the entity with higher `Push Power` displaces the other into an adjacent tile; equal values result in a mutual bounce back to origin. This allows rich timing interactions (dodging, parrying, intercepting, whirlwind sweeping) without requiring real-time twitch netcode.
