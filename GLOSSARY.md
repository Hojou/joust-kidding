# Joust Kidding

A fast-paced, simultaneous-resolution multiplayer arena game designed for quick workplace party sessions across global networks (Denmark–India) and low-spec environments (VDI).

## Language

### Game Structure

**Match**:
A complete play session consisting of several consecutive Rounds across different Maps.
_Avoid_: Game, tournament

**Round**:
A single arena battle on one Map that concludes when only one player (or team) survives, or an objective/time limit is reached.
_Avoid_: Level, stage

**Map**:
The bounded, tile-based arena with distinct terrain, obstacles, resources, and hazards.
_Avoid_: Board, scene

### Pacing & Turns

**Combat Cycle**:
The recurring operational loop consisting of an adaptive Planning Phase followed by a concurrent Resolution Phase (historically fixed at 5.0s / 10 beats at 120 BPM, now supporting Normal and Blitz timing presets with early Lock-In resolution).
_Avoid_: Turn, tick, round, beat

**Planning Phase**:
The bounded time window (governed by a minimum floor, a short post-input combo settle grace once all alive human players commit, and a maximum cap with per-player RTT-fair deadline grace) during which all players simultaneously submit and adjust their secret Action.
_Avoid_: Turn, input phase, think time

**Resolution Phase**:
The automated concurrent execution window (1.1–1.3s depending on timing preset, historically 2.0s) where the server chronologically processes all submitted Actions along a continuous speed timeline and broadcasts the resulting events for simultaneous animation and Combat Badges.
_Avoid_: Tick, execution phase, animation window

**Lock-In**:
The confirmation of a player's Action choice during the Planning Phase, indicated visually while the fixed countdown completes.
_Avoid_: Manual ready-up, submit button, explicit confirm

### Combatants & Archetypes

**Warrior**:
The baseline melee combatant equipped with standard movement, average Push Power, and a direct physical strike.
_Avoid_: Knight, fighter, soldier

### Mechanics & Combat

**Action**:
The single order chosen by a player during a Planning Phase (e.g., Step, Strike, Reflex, Harvest, Cast).
_Avoid_: Command, move, ability

**Speed**:
The numeric point in time (in seconds) within a Resolution Phase at which an Action triggers, modified dynamically by Advantage and Stagger.
_Avoid_: Initiative, speed tier, priority rank

**Facing**:
The cardinal direction (North, South, East, West) a combatant is currently oriented toward, governing the target tile for attacks, movement, and directional defense.
_Avoid_: Orientation, angle, heading

**Push Power**:
The relative force a combatant exerts when two entities contend for the same tile; the higher value pushes the opponent, while equal values cause a mutual bounce.
_Avoid_: Weight, knockback, momentum

**Directional Guard**:
A defensive Reflex that only neutralizes incoming attacks arriving from the combatant's Facing direction, leaving flanks and rear exposed.
_Avoid_: Shield angle, parry direction, frontal block

**Cancel**:
An input that clears a staged Action or Direction back to neutral/idle before the Planning Phase timer elapses.
_Avoid_: Undo, reset, clear

**Reflex**:
A defensive Action (e.g., Block, Dodge, Parry) that intercepts incoming attacks and grants Advantage on success, or incurs Stagger on a Whiff.
_Avoid_: Reaction, counter, defense skill

**Advantage**:
A transient speed reduction bonus (making the next Action faster) and visual glowing aura earned by successfully predicting and neutralizing an opponent's move.
_Avoid_: Buff, momentum bonus, speed boost

**Stagger**:
A transient speed delay penalty (making the next Action slower) suffered when an Action whiffs or is disrupted.
_Avoid_: Debuff, slow, stun

**Whiff**:
An Action that completes without hitting a valid target or intercepting an incoming attack, applying Stagger to the actor.
_Avoid_: Miss, failure, dry swing

**Disruption**:
The cancellation of a slower pending attack when the attacker receives damage from a faster attack before execution completes.
_Avoid_: Interrupt, stagger-cancel, flinch

**Clash**:
The mutual negation and recoil that occurs when two attacks of identical speed and range contest the same space.
_Avoid_: Tie, parry clash, block

**Combat Badge**:
An overhead floating indicator displaying the immediate outcome of an interaction (HIT, BLOCKED, WHIFF, CLASH, DISRUPTED).
_Avoid_: Damage floater, combat text, pop-up

**Draft**:
The card or perk selection screen presented to eliminated players or between Rounds, allowing losers to choose powerful modifiers first.
_Avoid_: Shop, perk picker, upgrade screen

**Hazard**:
Environmental threats (e.g., crumbling floor tiles, lava, rolling boulders) that deal damage or restrict movement independent of players.
_Avoid_: Trap, obstacle

### Audio & Soundscape

**Soundtrack**:
The continuous procedural medieval tavern/festival background music driving arena atmosphere and timing, locked to 120 BPM in 4/4 meter (two bars per Combat Cycle).
_Avoid_: BGM, song, music track

**Audio Cue**:
A transient procedural sound effect providing acoustic feedback for combat badge outcomes (Hit, Blocked, Whiff, Clash, Disrupted), movement steps, and countdown transitions.
_Avoid_: Sound effect, SFX, noise, ping
