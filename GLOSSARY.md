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
The recurring, fixed-length loop of play: 4 beats of the Soundtrack (2s, one bar), the same for every player. There is one pace; Blitz is gone. It opens with the outcome of the previous Combat Cycle (its Resolution Phase) while players already set their next Plan (its Planning Phase), and the server resolves it on a fixed beat without waiting for anyone. A lagging player never stretches it; they get a shorter Planning Phase instead.
_Avoid_: Turn, tick, round, beat

**Planning Phase**:
The window from the start of a Combat Cycle until a player's own countdown ends, in which they set and change their secret Plan. Each player's countdown ends early enough for their Plan to reach the server in time, so the window is the Combat Cycle minus that player's RTT and a 60ms safety margin (about 1.92s at 20ms RTT, 1.74s at 200ms): a lagging player pays for their own lag, and nobody else waits for them.
_Avoid_: Turn, input phase, think time

**Resolution Phase**:
The start of a Combat Cycle, where the outcome of the previous Combat Cycle is shown: every Outcome Callout appears at once as the Combat Cycle starts, so players can read the outcome and plan, while the animation plays out underneath in order of Speed and may run on into the Combat Cycle. It overlaps the Planning Phase; it is never time spent only watching.
_Avoid_: Tick, execution phase, animation window

**Locked Moment**:
The short gap between a player's countdown ending and the next Combat Cycle's outcome reaching them: their RTT plus the 60ms safety margin. Their Plan is on its way to the server; anything they press now goes to the next Combat Cycle's Plan.
_Avoid_: Lock-In, dead time

**Plan**:
The Action, with its direction, that a player has set for a Combat Cycle. It can be changed freely until the player's countdown ends; anything set during the Locked Moment is the next Combat Cycle's Plan. The server uses the newest Plan that reached it before it resolves. Only a legal Action can become the Plan; an illegal one leaves the previous Plan, and a player with no Plan Holds.
_Avoid_: Lock-In, commit, submit, ready-up, order

### Combatants & Archetypes

**Warrior**:
The baseline melee combatant equipped with standard movement, average Weight, and a direct physical strike.
_Avoid_: Knight, fighter, soldier

**Training Dummy**:
A practice Warrior added on a player's request, placed next to them, that always Holds: a target for testing strikes and Plans.
_Avoid_: Target dummy, passive bot

**Sparring Bot**:
A practice Warrior added on a player's request that sets its own Plan each Combat Cycle and fights back.
_Avoid_: AI, CPU, NPC, active bot

### Mechanics & Combat

**Action**:
The single order a combatant carries out in a Combat Cycle (e.g., Hold, Step, Strike, Reflex, Harvest, Cast), with a direction for every Action except Hold. It must be legal: the combatant is alive and the Action is in its class's list (Hold always is).
_Avoid_: Command, move, ability

**Speed**:
The numeric point in time (in seconds) within a Resolution Phase at which an Action triggers, delayed by Stagger.
_Avoid_: Initiative, speed tier, priority rank

**Facing**:
The cardinal direction (North, South, East, West) a combatant is oriented toward. It is always one of the four, changes only to the direction of the combatant's Action from the start of the Resolution Phase, and fills in the direction of an Action chosen without one.
_Avoid_: Orientation, angle, heading

**Hold**:
The Action of standing still for a Combat Cycle, keeping the current tile and Facing. Every living combatant may Hold, and a player with no Plan Holds.
_Avoid_: Stay, idle, wait, pass

**Step**:
The Action that moves a combatant one tile in a cardinal direction. A Step into a tile that can never be entered (off the Map) is illegal. Stagger can delay a Step, but a Step is never Countered.
_Avoid_: Move, walk, dash

**Weight**:
How heavy a combatant is, which settles who enters an empty tile that several combatants step into at the same moment: the heaviest enters and the rest bounce back, and equal Weight bounces everyone. Weight never moves a combatant off a tile it already stands on.
_Avoid_: Push Power, knockback, momentum

**Bounce**:
A Step that fails, leaving the combatant on the tile it stepped from. A Step bounces off a combatant who stays on its tile, off the other side of a head-on swap, or off a rival at least as heavy in a contest for an empty tile.
_Avoid_: Push, sumo push, collision, failed move

**Directional Guard**:
A defensive Reflex that only neutralizes incoming attacks arriving from the combatant's Facing direction, leaving flanks and rear exposed.
_Avoid_: Shield angle, parry direction, frontal block

**Cancel**:
An input that clears the player's Plan back to Hold before the Planning Phase ends.
_Avoid_: Undo, reset, clear

**Reflex**:
A defensive Action (e.g., Block) that intercepts an incoming strike if it is up in time. Stagger never delays a Reflex.
_Avoid_: Reaction, defense skill

**Stagger**:
A delay on a combatant's next Action, set by how its previous Action turned out (e.g., a Whiff, being Countered, a Guard Break, or a strike that was Blocked). It lasts one Combat Cycle and does not stack.
_Avoid_: Debuff, slow, stun

**Whiff**:
An Action that completes without hitting a valid target or intercepting an incoming strike.
_Avoid_: Miss, failure, dry swing

**Counter**:
A faster strike landing on a combatant whose own strike or Reflex hasn't triggered yet, which cancels it (e.g., Fast Strike Counters Heavy Strike). The cancelled Action is Countered. Steps are never Countered.
_Avoid_: Disruption, interrupt, stagger-cancel, flinch

**Guard Break**:
A strike that lands through a raised Block (e.g., Heavy Strike), dealing its damage and Staggering the blocker.
_Avoid_: Shield break, unblockable

**Clash**:
The mutual negation and recoil that occurs when two attacks of identical speed and range contest the same space.
_Avoid_: Tie, parry clash, block

**Outcome Callout**:
A word that names how one of the local player's own exchanges turned out, coloured from their point of view (green good, red bad, grey neutral) and carrying any damage (e.g., HIT 25, BLOCKED, COUNTERED). All of a Combat Cycle's callouts appear together in one fixed place on the HUD, never over the fighters. Exchanges between other fighters get no words, only their animation.
_Avoid_: Combat Badge, overhead notification, damage floater, combat text, pop-up

**Draft**:
The card or perk selection screen presented to eliminated players or between Rounds, allowing losers to choose powerful modifiers first.
_Avoid_: Shop, perk picker, upgrade screen

**Hazard**:
Environmental threats (e.g., crumbling floor tiles, lava, rolling boulders) that deal damage or restrict movement independent of players.
_Avoid_: Trap, obstacle

### Audio & Soundscape

**Soundtrack**:
The continuous procedural medieval tavern/festival background music driving arena atmosphere and timing, locked to 120 BPM in 4/4 meter (one bar, 4 beats, per Combat Cycle).
_Avoid_: BGM, song, music track

**Audio Cue**:
A transient procedural sound effect providing acoustic feedback for exchange outcomes (Hit, Blocked, Whiff, Clash, Counter, Guard Break), movement steps, and countdown transitions.
_Avoid_: Sound effect, SFX, noise, ping
