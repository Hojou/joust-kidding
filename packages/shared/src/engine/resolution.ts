import { ACTIONS } from '../config/actions.js';
import {
  Combatant,
  Direction,
  Position,
  QueuedAction,
  ResolutionEvent,
  RoundResolutionResult,
} from '../types.js';
import { getNeighbor, isEqual, isWithinBounds } from './grid.js';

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

  const aliveIds = Object.keys(updatedCombatants).filter(
    (id) => updatedCombatants[id].isAlive
  );

  // Status flags to carry into the NEXT turn
  const nextAdvantage: Record<string, boolean> = {};
  const nextStagger: Record<string, boolean> = {};

  // Track if a block successfully intercepted an attack
  const successfulBlocks: Set<string> = new Set();

  // 1. Prepare scheduled actions and calculate effective speeds
  const scheduledMap: Record<string, ScheduledAction> = {};
  const originPositions: Record<string, Position> = {};

  for (const id of aliveIds) {
    const combatant = updatedCombatants[id];
    originPositions[id] = { ...combatant.position };

    const action = actions[id] || {
      combatantId: id,
      actionId: 'step',
      direction: 'STAY',
    };

    const actionDef = ACTIONS[action.actionId] || ACTIONS['step'];

    // Update facing if non-STAY direction given
    let dir: Direction;
    if (action.direction && action.direction !== 'STAY') {
      combatant.facing = action.direction;
      dir = action.direction;
    } else if (actionDef.id === 'step') {
      dir = 'STAY';
    } else {
      // Directional actions (block, strike_fast, strike_heavy) read the facing direction
      dir = combatant.facing && combatant.facing !== 'STAY' ? combatant.facing : 'E';
    }

    // Calculate effective speed based on Advantage and Stagger
    let speed = actionDef.baseSpeed ?? 0.35;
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
  for (const id of aliveIds) {
    const scheduled = scheduledMap[id];
    const combatant = updatedCombatants[id];

    if (scheduled.actionId === 'step' && scheduled.direction !== 'STAY') {
      const nextPos = getNeighbor(combatant.position, scheduled.direction);

      if (!isWithinBounds(nextPos, gridWidth, gridHeight)) {
        intendedPositions[id] = { ...combatant.position };
        events.push({
          speedTimestamp: scheduled.effectiveSpeed,
          type: 'mutual_bounce',
          actorId: id,
          fromPosition: originPositions[id],
          toPosition: originPositions[id],
          message: `${combatant.name} stepped into an arena wall and stayed put.`,
        });
      } else {
        intendedPositions[id] = nextPos;
      }
    } else {
      intendedPositions[id] = { ...combatant.position };
    }
    scheduled.intendedMovePos = intendedPositions[id];
  }

  // Detect head-on swaps: Player A moves to B's origin while Player B moves to A's origin
  for (let i = 0; i < aliveIds.length; i++) {
    for (let j = i + 1; j < aliveIds.length; j++) {
      const idA = aliveIds[i];
      const idB = aliveIds[j];
      const movesToB = isEqual(intendedPositions[idA], originPositions[idB]);
      const movesToA = isEqual(intendedPositions[idB], originPositions[idA]);

      if (movesToB && movesToA) {
        const combatantA = updatedCombatants[idA];
        const combatantB = updatedCombatants[idB];

        if (combatantA.pushPower > combatantB.pushPower) {
          intendedPositions[idB] = originPositions[idB];
          events.push({
            speedTimestamp: 0.35,
            type: 'sumo_push',
            actorId: idA,
            targetId: idB,
            fromPosition: originPositions[idA],
            toPosition: intendedPositions[idA],
            message: `${combatantA.name} overpowered and pushed ${combatantB.name}!`,
          });
        } else if (combatantB.pushPower > combatantA.pushPower) {
          intendedPositions[idA] = originPositions[idA];
          events.push({
            speedTimestamp: 0.35,
            type: 'sumo_push',
            actorId: idB,
            targetId: idA,
            fromPosition: originPositions[idB],
            toPosition: intendedPositions[idB],
            message: `${combatantB.name} overpowered and pushed ${combatantA.name}!`,
          });
        } else {
          intendedPositions[idA] = originPositions[idA];
          intendedPositions[idB] = originPositions[idB];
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
    const key = `${intendedPositions[id].x},${intendedPositions[id].y}`;
    if (!tileClaimants[key]) tileClaimants[key] = [];
    tileClaimants[key].push(id);
  }

  for (const key of Object.keys(tileClaimants)) {
    const claimants = tileClaimants[key];
    if (claimants.length > 1) {
      claimants.sort(
        (a, b) => updatedCombatants[b].pushPower - updatedCombatants[a].pushPower
      );

      const topPower = updatedCombatants[claimants[0]].pushPower;
      const secondPower = updatedCombatants[claimants[1]].pushPower;

      if (topPower > secondPower) {
        const winnerId = claimants[0];
        const winner = updatedCombatants[winnerId];

        for (let i = 1; i < claimants.length; i++) {
          const loserId = claimants[i];
          const loser = updatedCombatants[loserId];
          intendedPositions[loserId] = originPositions[loserId];

          events.push({
            speedTimestamp: 0.35,
            type: 'sumo_push',
            actorId: winnerId,
            targetId: loserId,
            fromPosition: originPositions[loserId],
            toPosition: originPositions[loserId],
            message: `${winner.name} (Power ${topPower}) pushed ${loser.name} (Power ${loser.pushPower}) out of tile (${key})!`,
          });
        }
      } else {
        for (const loserId of claimants) {
          intendedPositions[loserId] = originPositions[loserId];
        }

        events.push({
          speedTimestamp: 0.35,
          type: 'mutual_bounce',
          actorId: claimants[0],
          targetId: claimants[1],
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
      const combatant = updatedCombatants[item.actorId];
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
  for (let i = 0; i < attackActions.length; i++) {
    for (let j = i + 1; j < attackActions.length; j++) {
      const a = attackActions[i];
      const b = attackActions[j];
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
            message: `⚔️ CLASH! ${updatedCombatants[a.actorId].name} and ${updatedCombatants[b.actorId].name} both struck at the exact same instant (${a.effectiveSpeed.toFixed(2)}s)! Both parried with 0 damage.`,
          });
        }
      }
    }
  }

  for (const item of attackActions) {
    if (clashingPairs.has(item.actorId)) {
      continue; // Clashed already handled
    }

    const combatant = updatedCombatants[item.actorId];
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

    const actionDef = ACTIONS[item.actionId] || ACTIONS['strike_fast'];

    // Determine target location at this time:
    // If attack executes before step speed (0.35s), opponents are still at origin positions.
    // If attack executes at or after step speed (0.35s), opponents have moved to intendedPositions.
    const stepMoveSpeed = 0.35;
    const targetIsPostMove = item.effectiveSpeed >= stepMoveSpeed;

    const hitTarget = Object.values(updatedCombatants).find((c) => {
      if (!c.isAlive || c.id === item.actorId) return false;
      const targetPosAtTime = targetIsPostMove
        ? intendedPositions[c.id]
        : originPositions[c.id];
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
        isEqual(targetGuard.guardedTile, originPositions[item.actorId]));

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
      const combatant = updatedCombatants[item.actorId];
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
    const prevPos = updatedCombatants[id].position;
    const finalPos = intendedPositions[id];
    updatedCombatants[id].position = finalPos;

    if (!isEqual(prevPos, finalPos)) {
      events.push({
        speedTimestamp: 0.35,
        type: 'step_move',
        actorId: id,
        fromPosition: prevPos,
        toPosition: finalPos,
        message: `${updatedCombatants[id].name} moved to (${finalPos.x}, ${finalPos.y}).`,
      });
    }
  }

  // 5. Apply new Advantage and Stagger flags for the NEXT turn
  for (const id of aliveIds) {
    const combatant = updatedCombatants[id];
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
  let winnerId: string | undefined = undefined;
  if (survivors.length === 1 && aliveIds.length > 1) {
    winnerId = survivors[0].id;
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
