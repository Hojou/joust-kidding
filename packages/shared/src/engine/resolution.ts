import { ACTIONS, FAST_STRIKE_ACTION, STEP_ACTION } from '../config/actions.js';
import {
  Combatant,
  Direction,
  Position,
  QueuedAction,
  ResolutionEvent,
  RoundResolutionResult,
} from '../types.js';
import { getNeighbor, isEqual, isWithinBounds } from './grid.js';
import { requireEntry } from './lookup.js';

interface ScheduledAction {
  actorId: string;
  actionId: string;
  effectiveSpeed: number;
  direction: Direction;
  targetPos: Position;
  originPos: Position;
  intendedMovePos: Position;
  isDisrupted: boolean;
}

/** When every Step lands. Steps at their own Speed are #29. */
const STEP_SPEED = STEP_ACTION.baseSpeed;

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
 * Decides which Steps fail (ADR 0007). Returns each failed Step's actor mapped to the
 * combatant it bounced off, or to `undefined` for an arena wall. Steps not in the map land.
 *
 * - Nobody is pushed off a tile they stand on: a Step into a tile whose occupant stays
 *   (not stepping, or its own Step failed) bounces, and so does a head-on swap.
 * - A contest for an empty tile (or one its occupant is leaving): the strictly heaviest
 *   enters, everyone else bounces. A tie for heaviest bounces everyone.
 * - A failed Step reclaims its origin, so failures cascade until nothing changes.
 *   Failures only ever grow, so this terminates.
 *
 * @param occupants tile key -> id of the living combatant standing there at the start.
 */
function resolveSteps(
  attempts: readonly StepAttempt[],
  occupants: ReadonlyMap<string, string>,
  gridWidth: number,
  gridHeight: number
): Map<string, string | undefined> {
  const bounced = new Map<string, string | undefined>();
  const attemptOf = new Map(attempts.map((a) => [a.id, a]));
  const bounce = (id: string, blockerId: string | undefined) => {
    if (!bounced.has(id)) bounced.set(id, blockerId);
  };
  const occupantStays = (occupantId: string) =>
    !attemptOf.has(occupantId) || bounced.has(occupantId);

  for (const a of attempts) {
    if (!isWithinBounds(a.target, gridWidth, gridHeight)) bounce(a.id, undefined);
  }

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
    const rival = blockerId === undefined ? undefined : attemptOf.get(blockerId);
    if (!attempt || !rival || !bounced.has(rival.id) || !isEqual(rival.target, attempt.target)) {
      continue;
    }
    const occupantId = occupants.get(tileKey(attempt.target));
    if (occupantId !== undefined && occupantStays(occupantId)) bounced.set(id, occupantId);
  }

  return bounced;
}

export function resolveTurn(
  turnNumber: number,
  combatants: Record<string, Combatant>,
  actions: Record<string, QueuedAction>,
  gridWidth: number,
  gridHeight: number
): RoundResolutionResult {
  const events: ResolutionEvent[] = [];
  const updatedCombatants: Record<string, Combatant> = JSON.parse(
    JSON.stringify(combatants)
  );

  const combatantOf = (id: string) => requireEntry(updatedCombatants, id, 'combatant');

  const aliveIds = Object.keys(updatedCombatants).filter((id) => combatantOf(id).isAlive);

  // Status flags to carry into the NEXT turn
  const nextAdvantage: Record<string, boolean> = {};
  const nextStagger: Record<string, boolean> = {};

  // Track if a block successfully intercepted an attack
  const successfulBlocks: Set<string> = new Set();

  // 1. Prepare scheduled actions and calculate effective speeds
  const scheduledMap: Record<string, ScheduledAction> = {};
  const originPositions: Record<string, Position> = {};
  // Filled for every alive combatant in step 1; intended positions in step 2.
  const scheduledOf = (id: string) => requireEntry(scheduledMap, id, 'scheduled action');
  const originOf = (id: string) => requireEntry(originPositions, id, 'origin position');

  for (const id of aliveIds) {
    const combatant = combatantOf(id);
    originPositions[id] = { ...combatant.position };

    const action = actions[id] ?? {
      combatantId: id,
      actionId: 'step',
      direction: 'STAY',
    };

    const actionDef = ACTIONS[action.actionId] ?? STEP_ACTION;

    // Update facing if non-STAY direction given
    let dir: Direction;
    if (action.direction && action.direction !== 'STAY') {
      combatant.facing = action.direction;
      dir = action.direction;
    } else if (actionDef.id === 'step') {
      dir = 'STAY';
    } else {
      // Directional actions (block, strike_fast, strike_heavy) read the facing direction
      dir = combatant.facing !== 'STAY' ? combatant.facing : 'E';
    }

    // Calculate effective speed based on Advantage and Stagger
    let speed = actionDef.baseSpeed;
    if (combatant.hasAdvantage) {
      speed -= 0.10;
    }
    if (combatant.isStaggered && actionDef.staggerApplies) {
      speed += 0.20;
    }
    speed = Math.max(0.05, Math.round(speed * 100) / 100);

    // Clear current turn status (consumed). Stagger lasts one Combat Cycle, so an
    // Action it doesn't apply to still uses it up (ADR 0007).
    combatant.hasAdvantage = false;
    combatant.isStaggered = false;

    const targetPos = getNeighbor(combatant.position, dir);

    scheduledMap[id] = {
      actorId: id,
      actionId: actionDef.id,
      effectiveSpeed: speed,
      direction: dir,
      targetPos,
      originPos: { ...combatant.position },
      intendedMovePos: { ...combatant.position },
      isDisrupted: false,
    };
  }

  // 2. Resolve Steps. All Steps land together at STEP_SPEED (Staggered Steps landing
  // later is #29). Failed Steps stay on their origin tile.
  const attempts: StepAttempt[] = aliveIds
    .map((id) => scheduledOf(id))
    .filter((s) => s.actionId === 'step' && s.direction !== 'STAY')
    .map((s) => ({
      id: s.actorId,
      origin: s.originPos,
      target: s.targetPos,
      weight: combatantOf(s.actorId).pushPower,
    }));
  const occupants = new Map(aliveIds.map((id) => [tileKey(originOf(id)), id]));
  const bounced = resolveSteps(attempts, occupants, gridWidth, gridHeight);

  const intendedPositions: Record<string, Position> = {};
  const intendedOf = (id: string) => requireEntry(intendedPositions, id, 'intended position');
  for (const id of aliveIds) {
    intendedPositions[id] = { ...originOf(id) };
  }
  for (const attempt of attempts) {
    if (!bounced.has(attempt.id)) {
      intendedPositions[attempt.id] = { ...attempt.target };
      continue;
    }
    const name = combatantOf(attempt.id).name;
    const blockerId = bounced.get(attempt.id);
    events.push({
      speedTimestamp: STEP_SPEED,
      type: 'step_bounce',
      actorId: attempt.id,
      targetId: blockerId,
      fromPosition: attempt.origin,
      toPosition: attempt.origin,
      message:
        blockerId === undefined
          ? `${name} stepped into an arena wall and stayed put.`
          : `${name} bounced off ${combatantOf(blockerId).name} and stayed put.`,
    });
  }
  for (const id of aliveIds) {
    scheduledOf(id).intendedMovePos = intendedOf(id);
  }

  // 3. Process combat actions along the timeline
  // Sort actions by effective speed ascending
  const scheduledList = Object.values(scheduledMap).sort(
    (a, b) => a.effectiveSpeed - b.effectiveSpeed
  );

  // Active directional guards: actorId -> { guardedTile, facing }
  const activeGuards: Record<string, { guardedTile: Position; facing: Direction }> = {};

  // First activate blocks
  for (const item of scheduledList) {
    if (item.actionId === 'block') {
      const combatant = combatantOf(item.actorId);
      activeGuards[item.actorId] = {
        guardedTile: item.targetPos,
        facing: item.direction,
      };
      events.push({
        speedTimestamp: item.effectiveSpeed,
        type: 'block_guard',
        actorId: item.actorId,
        fromPosition: item.originPos,
        toPosition: item.targetPos,
        message: `${combatant.name} raised their shield in guard facing ${item.direction}.`,
      });
    }
  }

  // Next evaluate attacks
  const attackActions = scheduledList.filter((s) => s.actionId.startsWith('strike'));

  // Track clashes between identical speed attacks
  const clashingPairs: Set<string> = new Set();
  for (const [i, a] of attackActions.entries()) {
    for (const b of attackActions.slice(i + 1)) {
      if (Math.abs(a.effectiveSpeed - b.effectiveSpeed) < 0.001) {
        if (
          isEqual(a.targetPos, b.originPos) &&
          isEqual(b.targetPos, a.originPos)
        ) {
          clashingPairs.add(a.actorId);
          clashingPairs.add(b.actorId);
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
    }
  }

  for (const item of attackActions) {
    if (clashingPairs.has(item.actorId)) {
      continue; // Clashed already handled
    }

    const combatant = combatantOf(item.actorId);
    if (!combatant.isAlive) continue;

    if (item.isDisrupted) {
      events.push({
        speedTimestamp: item.effectiveSpeed,
        type: 'strike_disrupted',
        badge: 'DISRUPTED',
        actorId: item.actorId,
        message: `⚠️ DISRUPTED! ${combatant.name}'s attack was interrupted by a faster strike!`,
      });
      nextStagger[item.actorId] = true;
      continue;
    }

    const actionDef = ACTIONS[item.actionId] ?? FAST_STRIKE_ACTION;

    // Determine target location at this time:
    // If attack executes before STEP_SPEED, opponents are still at origin positions.
    // If attack executes at or after STEP_SPEED, opponents have moved to intendedPositions.
    const targetIsPostMove = item.effectiveSpeed >= STEP_SPEED;

    const hitTarget = Object.values(updatedCombatants).find((c) => {
      if (!c.isAlive || c.id === item.actorId) return false;
      const targetPosAtTime = targetIsPostMove
        ? intendedOf(c.id)
        : originOf(c.id);
      return isEqual(targetPosAtTime, item.targetPos);
    });

    if (!hitTarget) {
      // WHIFF: struck empty air
      events.push({
        speedTimestamp: item.effectiveSpeed,
        type: 'strike_miss',
        badge: 'WHIFF',
        actorId: item.actorId,
        toPosition: item.targetPos,
        message: `${combatant.name} swung into empty air at (${item.targetPos.x}, ${item.targetPos.y}). (WHIFF)`,
      });
      nextStagger[item.actorId] = true;
      continue;
    }

    // Target is present! Check if target is actively blocking this direction
    const targetGuard = activeGuards[hitTarget.id];
    const isBlocked =
      targetGuard &&
      (isEqual(targetGuard.guardedTile, combatant.position) ||
        isEqual(targetGuard.guardedTile, originOf(item.actorId)));

    if (isBlocked) {
      // BLOCKED!
      successfulBlocks.add(hitTarget.id);
      nextAdvantage[hitTarget.id] = true; // Defender gets Advantage!
      events.push({
        speedTimestamp: item.effectiveSpeed,
        type: 'strike_blocked',
        badge: 'BLOCKED',
        actorId: item.actorId,
        targetId: hitTarget.id,
        toPosition: item.targetPos,
        message: `🛡️ BLOCKED! ${hitTarget.name} anticipated and blocked ${combatant.name}'s attack!`,
      });
    } else {
      // HIT!
      hitTarget.health = Math.max(0, hitTarget.health - actionDef.damage);
      nextAdvantage[item.actorId] = true; // Attacker landed hit -> gains advantage

      events.push({
        speedTimestamp: item.effectiveSpeed,
        type: 'strike_hit',
        badge: 'HIT',
        actorId: item.actorId,
        targetId: hitTarget.id,
        toPosition: item.targetPos,
        damage: actionDef.damage,
        message: `💥 HIT! ${combatant.name} struck ${hitTarget.name} for ${actionDef.damage} damage! (${hitTarget.health} HP left)`,
      });

      // Disruption: Check if hitTarget was charging a slower attack
      const targetScheduled = scheduledMap[hitTarget.id];
      if (
        targetScheduled &&
        targetScheduled.actionId.startsWith('strike') &&
        targetScheduled.effectiveSpeed > item.effectiveSpeed
      ) {
        targetScheduled.isDisrupted = true;
      }

      if (hitTarget.health <= 0) {
        hitTarget.isAlive = false;
        events.push({
          speedTimestamp: item.effectiveSpeed,
          type: 'combatant_defeat',
          actorId: item.actorId,
          targetId: hitTarget.id,
          toPosition: item.targetPos,
          message: `💀 ${hitTarget.name} was defeated!`,
        });
      }
    }
  }

  // Check Whiffed Blocks: Did any combatant block empty air?
  for (const item of scheduledList) {
    if (item.actionId === 'block') {
      const combatant = combatantOf(item.actorId);
      if (!successfulBlocks.has(item.actorId)) {
        events.push({
          speedTimestamp: item.effectiveSpeed,
          type: 'block_whiff',
          badge: 'WHIFF',
          actorId: item.actorId,
          fromPosition: item.originPos,
          toPosition: item.targetPos,
          message: `${combatant.name} guarded against nothing and is off-balance! (WHIFF)`,
        });
        nextStagger[item.actorId] = true;
      }
    }
  }

  // 4. Apply final movement positions at STEP_SPEED
  for (const id of aliveIds) {
    const prevPos = combatantOf(id).position;
    const finalPos = intendedOf(id);
    combatantOf(id).position = finalPos;

    if (!isEqual(prevPos, finalPos)) {
      events.push({
        speedTimestamp: STEP_SPEED,
        type: 'step_move',
        actorId: id,
        fromPosition: prevPos,
        toPosition: finalPos,
        message: `${combatantOf(id).name} moved to (${finalPos.x}, ${finalPos.y}).`,
      });
    }
  }

  // 5. Apply new Advantage and Stagger flags for the NEXT turn
  for (const id of aliveIds) {
    const combatant = combatantOf(id);
    if (combatant.isAlive) {
      if (nextAdvantage[id]) {
        combatant.hasAdvantage = true;
      }
      if (nextStagger[id]) {
        combatant.isStaggered = true;
      }
    }
  }

  // Check winner
  const survivors = Object.values(updatedCombatants).filter((c) => c.isAlive);
  const [soleSurvivor, ...otherSurvivors] = survivors;
  let winnerId: string | undefined = undefined;
  if (soleSurvivor && otherSurvivors.length === 0 && aliveIds.length > 1) {
    winnerId = soleSurvivor.id;
  }

  // Sort events chronologically by speed timestamp so resolution plays in exact timeline order
  events.sort((a, b) => (a.speedTimestamp ?? 0) - (b.speedTimestamp ?? 0));

  return {
    turnNumber,
    events,
    updatedCombatants,
    winnerId,
  };
}
