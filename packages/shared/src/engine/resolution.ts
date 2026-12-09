import { HOLD_ACTION } from '../config/actions.js';
import { ActionCatalogue, CATALOGUE } from '../config/catalogue.js';
import {
  ActionChoice,
  ActionDefinition,
  ActionOutcome,
  Combatant,
  Direction,
  Position,
  ResolutionEvent,
  RoundResolutionResult,
  ScheduledActionSummary,
} from '../types.js';
import { holdAction, normalizeAction } from './actionChoice.js';
import { isEqual } from './grid.js';
import { requireEntry } from './lookup.js';

interface ScheduledAction {
  actorId: string;
  def: ActionDefinition;
  effectiveSpeed: number;
  direction: Direction;
  /** A Step's destination, or the tile a strike or Reflex points at. */
  targetPos: Position;
  originPos: Position;
  /** Where the actor stands once its Step has landed: its origin unless it moved. */
  landingPos: Position;
  isDisrupted: boolean;
}

/** What one Combat Cycle's stages share while they resolve it. */
interface CycleState {
  combatants: Record<string, Combatant>;
  /** One per combatant alive at the start of the Combat Cycle. */
  scheduled: Map<string, ScheduledAction>;
  /** How each Action turned out; sets its actor's Stagger for the next Combat Cycle. */
  outcomes: Map<string, ActionOutcome>;
  events: ResolutionEvent[];
}

interface StepAttempt {
  id: string;
  origin: Position;
  target: Position;
  /** Weight (glossary); `pushPower` in code until #34. */
  weight: number;
}

function tileKey(pos: Position): string {
  return `${pos.x},${pos.y}`;
}

/**
 * Decides which of the Steps landing at one Speed fail (ADR 0007). Returns each failed
 * Step's actor mapped to the combatant it bounced off. Steps not in the map land. Every
 * Step targets a tile that can be entered; `normalizeAction` rejects the rest.
 *
 * - Nobody is pushed off a tile they stand on: a Step into a tile whose occupant stays
 *   (not stepping at this Speed, or its own Step failed) bounces, and so does a head-on
 *   swap. An occupant whose Step lands later still holds its tile now.
 * - A contest for an empty tile (or one its occupant is leaving): the strictly heaviest
 *   enters, everyone else bounces. A tie for heaviest bounces everyone.
 * - A failed Step reclaims its origin, so failures cascade until nothing changes.
 *   Failures only ever grow, so this terminates.
 *
 * @param occupants tile key -> id of the living combatant standing there as these Steps land.
 */
function resolveSteps(
  attempts: readonly StepAttempt[],
  occupants: ReadonlyMap<string, string>
): Map<string, string> {
  const bounced = new Map<string, string>();
  const attemptOf = new Map(attempts.map((a) => [a.id, a]));
  const bounce = (id: string, blockerId: string) => {
    if (!bounced.has(id)) bounced.set(id, blockerId);
  };
  const occupantStays = (occupantId: string) =>
    !attemptOf.has(occupantId) || bounced.has(occupantId);

  for (;;) {
    const bouncedBefore = bounced.size;

    for (const a of attempts) {
      if (bounced.has(a.id)) continue;
      const occupantId = occupants.get(tileKey(a.target));
      if (occupantId === undefined) continue;
      const occupantStep = attemptOf.get(occupantId);
      const headOnSwap = occupantStep !== undefined && isEqual(occupantStep.target, a.origin);
      if (occupantStays(occupantId) || headOnSwap) bounce(a.id, occupantId);
    }
    // Settle contests only once the occupant rules are stable, so a contest never
    // admits anyone into a tile whose occupant is staying.
    if (bounced.size > bouncedBefore) continue;

    const claimants = new Map<string, StepAttempt[]>();
    for (const a of attempts) {
      if (bounced.has(a.id)) continue;
      const key = tileKey(a.target);
      claimants.set(key, [...(claimants.get(key) ?? []), a]);
    }
    for (const contenders of claimants.values()) {
      const [heaviest, runnerUp] = [...contenders].sort((a, b) => b.weight - a.weight);
      if (!heaviest || !runnerUp) continue;
      for (const a of contenders) {
        if (a === heaviest) {
          if (heaviest.weight === runnerUp.weight) bounce(a.id, runnerUp.id);
        } else {
          bounce(a.id, heaviest.id);
        }
      }
    }
    if (bounced.size === bouncedBefore) break;
  }

  // A contest loser was named after its rival, but if that rival bounced too, the
  // tile's occupant stayed, and that occupant is what really kept the loser out.
  for (const [id, blockerId] of bounced) {
    const attempt = attemptOf.get(id);
    const rival = attemptOf.get(blockerId);
    if (!attempt || !rival || !bounced.has(rival.id) || !isEqual(rival.target, attempt.target)) {
      continue;
    }
    const occupantId = occupants.get(tileKey(attempt.target));
    if (occupantId !== undefined && occupantStays(occupantId)) bounced.set(id, occupantId);
  }

  return bounced;
}

/** Groups Actions by Speed, fastest first. */
function bySpeed(actions: readonly ScheduledAction[]): ScheduledAction[][] {
  const groups = new Map<number, ScheduledAction[]>();
  for (const s of actions) {
    groups.set(s.effectiveSpeed, [...(groups.get(s.effectiveSpeed) ?? []), s]);
  }
  return [...groups.entries()].sort(([a], [b]) => a - b).map(([, group]) => group);
}

/**
 * Stage 1: schedule each living combatant's Action: its direction, target tile and
 * Speed. A missing or illegal choice becomes Hold. Facing turns to the Action's
 * direction, and the Action uses up the combatant's Stagger.
 */
function scheduleActions(
  state: CycleState,
  aliveIds: readonly string[],
  choices: Readonly<Record<string, ActionChoice>>,
  map: { width: number; height: number },
  catalogue: ActionCatalogue
): void {
  for (const id of aliveIds) {
    const combatant = requireEntry(state.combatants, id, 'combatant');
    const choice = choices[id];
    const normalized = choice && normalizeAction(combatant, choice, map, catalogue);
    const action = normalized?.accepted ? normalized.action : holdAction(combatant);
    combatant.facing = action.direction;

    // Stagger lasts one Combat Cycle, so an Action it doesn't apply to still uses it up (ADR 0007).
    combatant.stagger = 0;

    state.scheduled.set(id, {
      actorId: id,
      def:
        action.actionId === HOLD_ACTION.id
          ? HOLD_ACTION
          : requireEntry(catalogue.actions, action.actionId, 'action definition'),
      effectiveSpeed: action.speed,
      direction: action.direction,
      targetPos: action.target,
      originPos: { ...combatant.position },
      landingPos: { ...combatant.position },
      isDisrupted: false,
    });
  }
}

/**
 * Stage 2: movement. Every Step lands at its own Speed (ADR 0007), so Steps at one Speed
 * land together, resolved to a fixpoint by `resolveSteps`. A tile counts as occupied
 * until its occupant's Step has landed, and a tile left by an earlier Step is free.
 * Strikes never move anyone and Steps are never Disrupted, so movement settles on its
 * own, before the combat timeline reads where everyone stands.
 */
function resolveMovement(state: CycleState): void {
  const steps = [...state.scheduled.values()].filter((s) => s.def.kind === 'step');
  for (const group of bySpeed(steps)) {
    const occupants = new Map(
      [...state.scheduled.values()].map((s) => [tileKey(s.landingPos), s.actorId])
    );
    const attempts: StepAttempt[] = group.map((s) => ({
      id: s.actorId,
      origin: s.originPos,
      target: s.targetPos,
      weight: requireEntry(state.combatants, s.actorId, 'combatant').pushPower,
    }));
    const bounced = resolveSteps(attempts, occupants);

    for (const step of group) {
      const blockerId = bounced.get(step.actorId);
      if (blockerId === undefined) {
        step.landingPos = { ...step.targetPos };
        state.outcomes.set(step.actorId, 'moved');
        continue;
      }
      state.outcomes.set(step.actorId, 'bounced');
      const name = requireEntry(state.combatants, step.actorId, 'combatant').name;
      const blocker = requireEntry(state.combatants, blockerId, 'combatant');
      state.events.push({
        speedTimestamp: step.effectiveSpeed,
        type: 'step_bounce',
        actorId: step.actorId,
        targetId: blockerId,
        fromPosition: step.originPos,
        toPosition: step.originPos,
        message: `${name} bounced off ${blocker.name} and stayed put.`,
      });
    }
  }
}

/**
 * Stage 3: strikes and Reflexes on the Speed timeline (ADR 0007), fastest first. Each
 * Speed resolves at once, against who is standing when it starts:
 *
 * - Reflexes come up first, so a Reflex intercepts a strike only if its Speed is at or
 *   below the strike's.
 * - A pending strike or Reflex is Disrupted if a faster strike hit its actor. A strike
 *   at the same Speed never Disrupts or cancels another.
 * - Two strikes at the same Speed that point at each other's actors Clash.
 * - A combatant whose health reaches 0 is defeated once its Speed has resolved, so
 *   every strike at that Speed still lands, including its own.
 *
 * A combatant stands on its origin until its own Step lands, so a strike at the same
 * Speed as a Step sees the tile it stepped to.
 */
function resolveCombat(state: CycleState): void {
  const { combatants, scheduled, outcomes, events } = state;
  const combatantOf = (id: string) => requireEntry(combatants, id, 'combatant');
  const positionAt = (s: ScheduledAction, speed: number): Position =>
    s.def.kind === 'step' && s.effectiveSpeed <= speed ? s.landingPos : s.originPos;

  /** Raised guards: blocker id -> the tile its guard faces. */
  const guards = new Map<string, Position>();

  const timeline = [...scheduled.values()].filter(
    (s) => s.def.kind === 'strike' || s.def.kind === 'reflex'
  );

  for (const group of bySpeed(timeline)) {
    const pending = group.filter((s) => combatantOf(s.actorId).isAlive);

    for (const s of pending.filter((p) => p.isDisrupted)) {
      const combatant = combatantOf(s.actorId);
      outcomes.set(s.actorId, 'disrupted');
      events.push({
        speedTimestamp: s.effectiveSpeed,
        type: s.def.kind === 'reflex' ? 'block_disrupted' : 'strike_disrupted',
        badge: 'DISRUPTED',
        actorId: s.actorId,
        message:
          s.def.kind === 'reflex'
            ? `⚠️ DISRUPTED! ${combatant.name}'s ${s.def.name} was knocked aside by a faster strike!`
            : `⚠️ DISRUPTED! ${combatant.name}'s attack was interrupted by a faster strike!`,
      });
    }

    for (const s of pending.filter((p) => p.def.kind === 'reflex' && !p.isDisrupted)) {
      guards.set(s.actorId, s.targetPos);
      events.push({
        speedTimestamp: s.effectiveSpeed,
        type: 'block_guard',
        actorId: s.actorId,
        fromPosition: s.originPos,
        toPosition: s.targetPos,
        message: `${combatantOf(s.actorId).name} raised their shield in guard facing ${s.direction}.`,
      });
    }

    const strikes = pending.filter((p) => p.def.kind === 'strike' && !p.isDisrupted);
    const clashing = new Set<string>();
    for (const [i, a] of strikes.entries()) {
      for (const b of strikes.slice(i + 1)) {
        if (!isEqual(a.targetPos, b.originPos) || !isEqual(b.targetPos, a.originPos)) continue;
        clashing.add(a.actorId);
        clashing.add(b.actorId);
        outcomes.set(a.actorId, 'clash');
        outcomes.set(b.actorId, 'clash');
        events.push({
          speedTimestamp: a.effectiveSpeed,
          type: 'strike_clash',
          badge: 'CLASH',
          actorId: a.actorId,
          targetId: b.actorId,
          toPosition: a.targetPos,
          message: `⚔️ CLASH! ${combatantOf(a.actorId).name} and ${combatantOf(b.actorId).name} both struck at the exact same instant (${a.effectiveSpeed.toFixed(2)}s)! Both parried with 0 damage.`,
        });
      }
    }

    for (const strike of strikes) {
      if (!clashing.has(strike.actorId)) resolveStrike(state, strike, guards, positionAt);
    }

    // Defeat only once this Speed has resolved: simultaneous strikes all land.
    for (const s of scheduled.values()) {
      const combatant = combatantOf(s.actorId);
      if (combatant.health <= 0) combatant.isAlive = false;
    }
  }

  // A raised guard that neither intercepted nor was broken guarded against nothing.
  for (const s of scheduled.values()) {
    const outcome = outcomes.get(s.actorId);
    if (!guards.has(s.actorId) || outcome === 'intercepted' || outcome === 'broken') continue;
    outcomes.set(s.actorId, 'whiff');
    events.push({
      speedTimestamp: s.effectiveSpeed,
      type: 'block_whiff',
      badge: 'WHIFF',
      actorId: s.actorId,
      fromPosition: s.originPos,
      toPosition: s.targetPos,
      message: `${combatantOf(s.actorId).name} guarded against nothing and is off-balance! (WHIFF)`,
    });
  }
}

/** One strike that neither Clashed nor was Disrupted: a Whiff, a Block or a hit. */
function resolveStrike(
  state: CycleState,
  strike: ScheduledAction,
  guards: ReadonlyMap<string, Position>,
  positionAt: (s: ScheduledAction, speed: number) => Position
): void {
  const { combatants, scheduled, outcomes, events } = state;
  const attacker = requireEntry(combatants, strike.actorId, 'combatant');
  const speed = strike.effectiveSpeed;
  const def = strike.def;

  const target = [...scheduled.values()].find(
    (s) =>
      s.actorId !== strike.actorId &&
      requireEntry(combatants, s.actorId, 'combatant').isAlive &&
      isEqual(positionAt(s, speed), strike.targetPos)
  );
  if (!target) {
    outcomes.set(strike.actorId, 'whiff');
    events.push({
      speedTimestamp: speed,
      type: 'strike_miss',
      badge: 'WHIFF',
      actorId: strike.actorId,
      toPosition: strike.targetPos,
      message: `${attacker.name} swung into empty air at (${strike.targetPos.x}, ${strike.targetPos.y}). (WHIFF)`,
    });
    return;
  }

  const defender = requireEntry(combatants, target.actorId, 'combatant');
  const guardedTile = guards.get(target.actorId);
  const meetsGuard = guardedTile !== undefined && isEqual(guardedTile, strike.originPos);
  // Guard Break (ADR 0007): a breaksGuard strike lands through the Block as a hit.
  const breaksGuard = meetsGuard && def.breaksGuard === true;

  if (meetsGuard && !breaksGuard) {
    outcomes.set(strike.actorId, 'blocked');
    outcomes.set(target.actorId, 'intercepted');
    events.push({
      speedTimestamp: speed,
      type: 'strike_blocked',
      badge: 'BLOCKED',
      actorId: strike.actorId,
      targetId: target.actorId,
      toPosition: strike.targetPos,
      message: `🛡️ BLOCKED! ${defender.name} anticipated and blocked ${attacker.name}'s attack!`,
    });
    return;
  }

  // A hit. A Guard Break is a hit too, and Staggers the blocker by its broken outcome.
  const wasStanding = defender.health > 0;
  defender.health = Math.max(0, defender.health - def.damage);
  outcomes.set(strike.actorId, 'hit');
  if (breaksGuard) outcomes.set(target.actorId, 'broken');
  events.push({
    speedTimestamp: speed,
    type: breaksGuard ? 'strike_guard_break' : 'strike_hit',
    badge: breaksGuard ? 'GUARD BREAK' : 'HIT',
    actorId: strike.actorId,
    targetId: target.actorId,
    toPosition: strike.targetPos,
    damage: def.damage,
    targetHealthAfter: defender.health,
    message: breaksGuard
      ? `🔨 GUARD BREAK! ${attacker.name} smashed through ${defender.name}'s Block for ${def.damage} damage! (${defender.health} HP left)`
      : `💥 HIT! ${attacker.name} struck ${defender.name} for ${def.damage} damage! (${defender.health} HP left)`,
  });

  // Disruption: a slower strike or Reflex the defender still has pending never happens.
  const disruptable = target.def.kind === 'strike' || target.def.kind === 'reflex';
  if (disruptable && target.effectiveSpeed > speed) target.isDisrupted = true;

  if (wasStanding && defender.health <= 0) {
    events.push({
      speedTimestamp: speed,
      type: 'combatant_defeat',
      actorId: strike.actorId,
      targetId: target.actorId,
      toPosition: strike.targetPos,
      message: `💀 ${defender.name} was defeated!`,
    });
  }
}

/**
 * Resolves one Combat Cycle. `actions` maps combatant id to its Lock-In; a missing or
 * illegal one (see `normalizeAction`) becomes Hold. `catalogue` holds the Actions and
 * classes the rules read; tests may pass their own.
 */
export function resolveTurn(
  turnNumber: number,
  combatants: Record<string, Combatant>,
  actions: Readonly<Record<string, ActionChoice>>,
  gridWidth: number,
  gridHeight: number,
  catalogue: ActionCatalogue = CATALOGUE
): RoundResolutionResult {
  const state: CycleState = {
    combatants: JSON.parse(JSON.stringify(combatants)),
    scheduled: new Map(),
    outcomes: new Map(),
    events: [],
  };
  const { events, scheduled, outcomes } = state;
  const updatedCombatants = state.combatants;
  const combatantOf = (id: string) => requireEntry(updatedCombatants, id, 'combatant');
  const aliveIds = Object.keys(updatedCombatants).filter((id) => combatantOf(id).isAlive);

  scheduleActions(state, aliveIds, actions, { width: gridWidth, height: gridHeight }, catalogue);

  // What the client needs to animate every Action at once: each wind-up starts so its
  // impact lands at the Action's Speed.
  const scheduledActions: Record<string, ScheduledActionSummary> = {};
  for (const s of scheduled.values()) {
    scheduledActions[s.actorId] = {
      actorId: s.actorId,
      actionId: s.def.id,
      direction: s.direction,
      effectiveSpeed: s.effectiveSpeed,
      windUpTime: Math.min(s.def.windUpTime, s.effectiveSpeed),
    };
  }

  resolveMovement(state);
  resolveCombat(state);

  // Each Step lands at its own Speed.
  for (const s of scheduled.values()) {
    const combatant = combatantOf(s.actorId);
    const prevPos = combatant.position;
    combatant.position = s.landingPos;
    if (!isEqual(prevPos, s.landingPos)) {
      events.push({
        speedTimestamp: s.effectiveSpeed,
        type: 'step_move',
        actorId: s.actorId,
        fromPosition: prevPos,
        toPosition: s.landingPos,
        message: `${combatant.name} moved to (${s.landingPos.x}, ${s.landingPos.y}).`,
      });
    }
  }

  // Each outcome Staggers its own actor for the next Combat Cycle, replacing (never
  // adding to) any earlier Stagger. A missing entry means no Stagger.
  for (const s of scheduled.values()) {
    const combatant = combatantOf(s.actorId);
    const outcome = outcomes.get(s.actorId);
    if (combatant.isAlive && outcome) {
      combatant.stagger = s.def.staggerByOutcome[outcome] ?? 0;
    }
  }

  const survivors = Object.values(updatedCombatants).filter((c) => c.isAlive);
  const [soleSurvivor, ...otherSurvivors] = survivors;
  let winnerId: string | undefined = undefined;
  if (soleSurvivor && otherSurvivors.length === 0 && aliveIds.length > 1) {
    winnerId = soleSurvivor.id;
  }

  // Tag each event with the Action its actor played, so the client can pick its animation.
  for (const event of events) {
    const s = scheduled.get(event.actorId);
    if (event.type === 'combatant_defeat' || !s) continue;
    event.actionId = s.def.id;
    event.direction = s.direction;
  }

  // Sort events chronologically by speed timestamp so resolution plays in exact timeline order
  events.sort((a, b) => (a.speedTimestamp ?? 0) - (b.speedTimestamp ?? 0));

  return {
    turnNumber,
    events,
    updatedCombatants,
    scheduledActions,
    winnerId,
  };
}
