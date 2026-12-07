# 7. Stagger-Only Modifiers, Guard Break and Weight Tile Contests

> **Status**: Accepted. Partly supersedes [ADR 0004](./0004-continuous-speed-timeline-and-momentum-modifiers.md): Advantage is removed and the modifier rules below replace its "momentum modifiers". The continuous Speed timeline, Disruption and Clash stand.

Combat should stay a rock-paper-scissors read in which every Action has a counter that a correct guess always reaches, and no habit (poke spam, turtling) wins on its own. So:

- **Advantage is removed.** A successful Action is its own reward. A bonus also snowballs, especially in free-for-all, where it makes the winner faster against everyone. Only Stagger remains.
- **Each Action's data sets the Stagger its own actor gets for each outcome** (for example hit, Blocked, Whiff, Disrupted, Clash, guard broken). A risky Action can carry a big penalty when it is read, and a poke a small one. A missing entry means no Stagger.
- **Stagger lasts one Combat Cycle.** It applies to the next Action, whatever that is (Hold included), and a new penalty replaces the old one instead of adding to it.
- **Each Action's data says whether Stagger applies to it.** Steps and strikes: yes. Reflexes: no, so a correct defensive guess always works. A Reflex still has to be up in time to intercept a strike, and a pending strike or Reflex is Disrupted if a faster strike hits its actor first. Steps are never Disrupted.
- **The counter triangle:** Fast Strike Disrupts Heavy Strike, Block stops Fast Strike, and Heavy Strike breaks a Block (Guard Break: full damage, and the Block's own "broken" outcome Staggers the blocker). Guard Break is an explicit flag on the strike, not inferred from Speed. Inferring it would turn a Speed tweak into a rules change, and it would let Stagger move a strike across the line.
- **Stagger only decides mirror matches.** Only Fast Strike beating Heavy Strike depends on Speed. So the largest Stagger any Action can give must stay below the Speed gap between Heavy Strike and Fast Strike. A Staggered player then still wins with the right counter, and loses only when both players pick the same Action. A test enforces this against the Action data. Equipment and loadout modifiers added later must respect it too.
- **Weight only settles contests for an empty tile.** When several combatants step into the same empty tile at the same Speed, the heaviest enters and the others return to their origin. With equal Weight, all of them bounce. Nobody is ever pushed off a tile they stand on:
  - a Step into an occupied tile bounces;
  - a head-on swap always bounces;
  - a combatant returning to its origin always gets it back, and anyone stepping into that tile bounces in turn.
- **Steps resolve in Speed order.** Advantage no longer exists, so all un-Staggered Steps land together and Staggered Steps land later ("they arrive late"). A tile is free once its occupant has left it.

## Considered Options

- **Keep Advantage** (ADR 0004). Rejected because it snowballs, and because Staggering the loser gives nearly the same swing between two players.
- **Push the loser of a tile contest into the next tile** (ADR 0003). Rejected because it moves people off tiles they already hold. It also creates wall and occupied-tile edge cases and chain pushes, all to solve a problem a bounce already solves.
- **Dodge as a fourth counter.** Deferred. Without a distinct role it duplicates Fast Strike against Heavy Strike. Which Actions each class gets stays data, so it can be added later.
