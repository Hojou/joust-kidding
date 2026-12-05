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
    if (combatant.isStaggered) {
      speed += 0.20;
    }
    speed = Math.max(0.05, Math.round(speed * 100) / 100);

    // Clear current turn status (consumed)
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

  // 2. Pre-calculate movement destinations (step) at step speed (0.35s)
  const intendedPositions: Record<string, Position> = {};
  const intendedOf = (id: string) => requireEntry(intendedPositions, id, 'intended position');
  for (const id of aliveIds) {
    const scheduled = scheduledOf(id);
    const combatant = combatantOf(id);

    if (scheduled.actionId === 'step' && scheduled.direction !== 'STAY') {
      const nextPos = getNeighbor(combatant.position, scheduled.direction);

      if (!isWithinBounds(nextPos, gridWidth, gridHeight)) {
        intendedPositions[id] = { ...combatant.position };
        events.push({
          speedTimestamp: scheduled.effectiveSpeed,
          type: 'mutual_bounce',
          actorId: id,
          fromPosition: originOf(id),
          toPosition: originOf(id),
          message: `${combatant.name} stepped into an arena wall and stayed put.`,
        });
      } else {
        intendedPositions[id] = nextPos;
      }
    } else {
      intendedPositions[id] = { ...combatant.position };
    }
    scheduled.intendedMovePos = intendedOf(id);
  }

  // Detect head-on swaps: Player A moves to B's origin while Player B moves to A's origin
  for (const [i, idA] of aliveIds.entries()) {
    for (const idB of aliveIds.slice(i + 1)) {
      const movesToB = isEqual(intendedOf(idA), originOf(idB));
      const movesToA = isEqual(intendedOf(idB), originOf(idA));

      if (movesToB && movesToA) {
        const combatantA = combatantOf(idA);
        const combatantB = combatantOf(idB);

        if (combatantA.pushPower > combatantB.pushPower) {
          intendedPositions[idB] = originOf(idB);
          events.push({
            speedTimestamp: 0.35,
            type: 'sumo_push',
            actorId: idA,
            targetId: idB,
            fromPosition: originOf(idA),
            toPosition: intendedOf(idA),
            message: `${combatantA.name} overpowered and pushed ${combatantB.name}!`,
          });
        } else if (combatantB.pushPower > combatantA.pushPower) {
          intendedPositions[idA] = originOf(idA);
          events.push({
            speedTimestamp: 0.35,
            type: 'sumo_push',
            actorId: idB,
            targetId: idA,
            fromPosition: originOf(idB),
            toPosition: intendedOf(idB),
            message: `${combatantB.name} overpowered and pushed ${combatantA.name}!`,
          });
        } else {
          intendedPositions[idA] = originOf(idA);
          intendedPositions[idB] = originOf(idB);
          events.push({
            speedTimestamp: 0.35,
            type: 'mutual_bounce',
            actorId: idA,
            targetId: idB,
            message: `${combatantA.name} and ${combatantB.name} collided head-on with equal force and bounced back!`,
          });
        }
      }
    }
  }

  // Detect contested tiles: multiple combatants stepping into the exact same tile
  const tileClaimants: Record<string, string[]> = {};
  for (const id of aliveIds) {
    const key = `${intendedOf(id).x},${intendedOf(id).y}`;
    (tileClaimants[key] ??= []).push(id);
  }

  for (const [key, claimants] of Object.entries(tileClaimants)) {
    claimants.sort((a, b) => combatantOf(b).pushPower - combatantOf(a).pushPower);
    const [topId, runnerUpId] = claimants;
    // A tile is only contested when at least two combatants claim it.
    if (topId !== undefined && runnerUpId !== undefined) {
      const topPower = combatantOf(topId).pushPower;
      const secondPower = combatantOf(runnerUpId).pushPower;

      if (topPower > secondPower) {
        const winnerId = topId;
        const winner = combatantOf(winnerId);

        for (const loserId of claimants.slice(1)) {
          const loser = combatantOf(loserId);
          intendedPositions[loserId] = originOf(loserId);

          events.push({
            speedTimestamp: 0.35,
            type: 'sumo_push',
            actorId: winnerId,
            targetId: loserId,
            fromPosition: originOf(loserId),
            toPosition: originOf(loserId),
            message: `${winner.name} (Power ${topPower}) pushed ${loser.name} (Power ${loser.pushPower}) out of tile (${key})!`,
          });
        }
      } else {
        for (const loserId of claimants) {
          intendedPositions[loserId] = originOf(loserId);
        }

        events.push({
          speedTimestamp: 0.35,
          type: 'mutual_bounce',
          actorId: topId,
          targetId: runnerUpId,
          message: `Contest for tile (${key}) resulted in a tie! Contenders bounced back.`,
        });
      }
    }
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
    // If attack executes before step speed (0.35s), opponents are still at origin positions.
    // If attack executes at or after step speed (0.35s), opponents have moved to intendedPositions.
    const stepMoveSpeed = 0.35;
    const targetIsPostMove = item.effectiveSpeed >= stepMoveSpeed;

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

  // 4. Apply final movement positions at step time (0.35s)
  for (const id of aliveIds) {
    const prevPos = combatantOf(id).position;
    const finalPos = intendedOf(id);
    combatantOf(id).position = finalPos;

    if (!isEqual(prevPos, finalPos)) {
      events.push({
        speedTimestamp: 0.35,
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
