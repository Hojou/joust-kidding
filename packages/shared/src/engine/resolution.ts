import { ACTIONS } from '../config/actions.js';
import {
  Combatant,
  Direction,
  Position,
  QueuedAction,
  ResolutionEvent,
  RoundResolutionResult,
  ScheduledActionSummary,
} from '../types.js';
import { getNeighbor, isEqual, isWithinBounds } from './grid.js';

interface ScheduledAction {
  actorId: string;
  actionId: string;
  effectiveSpeed: number;
  windUpTime: number;
  direction: Direction;
  originPos: Position;
  isDisrupted: boolean;
}

interface ActiveGuard {
  guardedTile: Position;
  facing: Direction;
  activatedAt: number;
}

const DEFAULT_ADVANTAGE_BONUS = 0.10;
const DEFAULT_STAGGER_PENALTY = 0.20;

function roundSpeed(value: number): number {
  return Math.max(0.05, Math.round(value * 100) / 100);
}

function posKey(pos: Position): string {
  return `${pos.x},${pos.y}`;
}

function resolveFacingAndDirection(
  combatant: Combatant,
  action: QueuedAction,
  actionId: string
): Direction {
  if (action.direction && action.direction !== 'STAY') {
    combatant.facing = action.direction;
    return action.direction;
  }
  if (actionId === 'step') {
    return 'STAY';
  }
  // Directional combat actions (block, strike_fast, strike_heavy) read current facing
  return combatant.facing && combatant.facing !== 'STAY' ? combatant.facing : 'E';
}

function buildScheduledActions(
  aliveIds: string[],
  updatedCombatants: Record<string, Combatant>,
  actions: Record<string, QueuedAction>
): {
  scheduledMap: Record<string, ScheduledAction>;
  scheduledSummaries: Record<string, ScheduledActionSummary>;
} {
  const scheduledMap: Record<string, ScheduledAction> = {};
  const scheduledSummaries: Record<string, ScheduledActionSummary> = {};

  for (const id of aliveIds) {
    const combatant = updatedCombatants[id];
    const action = actions[id] || {
      combatantId: id,
      actionId: 'step',
      direction: 'STAY',
    };

    const actionDef = ACTIONS[action.actionId] || ACTIONS['step'];
    const dir = resolveFacingAndDirection(combatant, action, actionDef.id);

    let speed = actionDef.baseSpeed ?? 0.35;
    if (combatant.hasAdvantage) {
      speed -= combatant.advantageBonus ?? DEFAULT_ADVANTAGE_BONUS;
    }
    if (combatant.isStaggered) {
      speed += combatant.staggerPenalty ?? DEFAULT_STAGGER_PENALTY;
    }
    const effectiveSpeed = roundSpeed(speed);
    const windUpTime = roundSpeed(Math.min(actionDef.windUpTime ?? effectiveSpeed, effectiveSpeed));

    // Clear current turn status (consumed for this action)
    combatant.hasAdvantage = false;
    combatant.isStaggered = false;
    combatant.advantageBonus = undefined;
    combatant.staggerPenalty = undefined;

    scheduledMap[id] = {
      actorId: id,
      actionId: actionDef.id,
      effectiveSpeed,
      windUpTime,
      direction: dir,
      originPos: { ...combatant.position },
      isDisrupted: false,
    };

    scheduledSummaries[id] = {
      actorId: id,
      actionId: actionDef.id,
      direction: dir,
      effectiveSpeed,
      windUpTime,
    };
  }

  return { scheduledMap, scheduledSummaries };
}

function resolveStepsAtTimestamp(
  timestamp: number,
  steppers: ScheduledAction[],
  updatedCombatants: Record<string, Combatant>,
  scheduledMap: Record<string, ScheduledAction>,
  activeGuards: Record<string, ActiveGuard>,
  gridWidth: number,
  gridHeight: number,
  events: ResolutionEvent[]
): void {
  const aliveNow = Object.keys(updatedCombatants).filter(
    (id) => updatedCombatants[id].isAlive
  );
  if (aliveNow.length === 0) return;

  const currentPos: Record<string, Position> = {};
  const intended: Record<string, Position> = {};
  for (const id of aliveNow) {
    currentPos[id] = { ...updatedCombatants[id].position };
    intended[id] = { ...updatedCombatants[id].position };
  }

  const activeSteppers = new Set<string>();
  for (const s of steppers) {
    const nextPos = getNeighbor(currentPos[s.actorId], s.direction);
    if (!isWithinBounds(nextPos, gridWidth, gridHeight)) {
      events.push({
        speedTimestamp: timestamp,
        type: 'mutual_bounce',
        actionId: 'step',
        direction: s.direction,
        actorId: s.actorId,
        fromPosition: currentPos[s.actorId],
        toPosition: currentPos[s.actorId],
        message: `${updatedCombatants[s.actorId].name} stepped into an arena wall and stayed put.`,
      });
    } else {
      intended[s.actorId] = nextPos;
      activeSteppers.add(s.actorId);
    }
  }

  if (activeSteppers.size === 0) return;

  const pushedVictims = new Set<string>();
  const failedPushDests = new Set<string>();

  const revertClaimant = (id: string) => {
    if (pushedVictims.has(id)) {
      failedPushDests.add(`${id}->${posKey(intended[id])}`);
      pushedVictims.delete(id);
    }
    intended[id] = { ...currentPos[id] };
  };

  // Detect head-on swaps: A moves to B's current tile while B moves to A's current tile
  for (let i = 0; i < steppers.length; i++) {
    for (let j = i + 1; j < steppers.length; j++) {
      const idA = steppers[i].actorId;
      const idB = steppers[j].actorId;
      if (!activeSteppers.has(idA) || !activeSteppers.has(idB)) continue;

      const movesToB = isEqual(intended[idA], currentPos[idB]);
      const movesToA = isEqual(intended[idB], currentPos[idA]);
      if (!movesToB || !movesToA) continue;

      const combatantA = updatedCombatants[idA];
      const combatantB = updatedCombatants[idB];

      if (combatantA.pushPower === combatantB.pushPower) {
        intended[idA] = { ...currentPos[idA] };
        intended[idB] = { ...currentPos[idB] };
        events.push({
          speedTimestamp: timestamp,
          type: 'mutual_bounce',
          actionId: 'step',
          actorId: idA,
          targetId: idB,
          fromPosition: currentPos[idA],
          toPosition: currentPos[idB],
          message: `${combatantA.name} and ${combatantB.name} collided head-on with equal force and bounced back!`,
        });
        continue;
      }

      const winnerId = combatantA.pushPower > combatantB.pushPower ? idA : idB;
      const loserId = winnerId === idA ? idB : idA;
      const pushDir = scheduledMap[winnerId].direction;
      const pushDest = getNeighbor(currentPos[loserId], pushDir);

      const destBlocked =
        !isWithinBounds(pushDest, gridWidth, gridHeight) ||
        aliveNow.some(
          (id) =>
            id !== winnerId &&
            id !== loserId &&
            (isEqual(currentPos[id], pushDest) || isEqual(intended[id], pushDest))
        );

      if (!destBlocked) {
        intended[loserId] = pushDest;
        pushedVictims.add(loserId);
        events.push({
          speedTimestamp: timestamp,
          type: 'sumo_push',
          actionId: 'step',
          direction: pushDir,
          actorId: winnerId,
          targetId: loserId,
          fromPosition: currentPos[loserId],
          toPosition: pushDest,
          message: `${updatedCombatants[winnerId].name} overpowered and pushed ${updatedCombatants[loserId].name}!`,
        });
      } else {
        intended[idA] = { ...currentPos[idA] };
        intended[idB] = { ...currentPos[idB] };
        events.push({
          speedTimestamp: timestamp,
          type: 'mutual_bounce',
          actionId: 'step',
          actorId: winnerId,
          targetId: loserId,
          fromPosition: currentPos[winnerId],
          toPosition: currentPos[loserId],
          message: `${updatedCombatants[winnerId].name} couldn't push ${updatedCombatants[loserId].name} past a blocked tile and both bounced!`,
        });
      }
    }
  }

  // Fixed-point resolution of all tile overlaps (contested moves + stationary displacements)
  const maxIterations = aliveNow.length + 4;
  for (let iter = 0; iter < maxIterations; iter++) {
    const tileClaimants: Record<string, string[]> = {};
    for (const id of aliveNow) {
      const key = posKey(intended[id]);
      if (!tileClaimants[key]) tileClaimants[key] = [];
      tileClaimants[key].push(id);
    }

    let hadConflict = false;

    for (const key of Object.keys(tileClaimants)) {
      const claimants = tileClaimants[key];
      if (claimants.length <= 1) continue;
      hadConflict = true;

      const tilePos = intended[claimants[0]];
      const occ = claimants.find(
        (id) => isEqual(currentPos[id], tilePos) && isEqual(intended[id], tilePos)
      );

      if (occ) {
        const incoming = claimants
          .filter((id) => id !== occ)
          .sort(
            (a, b) =>
              updatedCombatants[b].pushPower - updatedCombatants[a].pushPower ||
              a.localeCompare(b)
          );
        const top = incoming[0];
        const occPower = updatedCombatants[occ].pushPower;
        const topPower = updatedCombatants[top].pushPower;
        const beatsSecondIncoming =
          incoming.length === 1 || topPower > updatedCombatants[incoming[1]].pushPower;

        if (topPower > occPower && beatsSecondIncoming) {
          const pushDir = scheduledMap[top].direction;
          const pushDest = getNeighbor(tilePos, pushDir);
          const pushKey = `${occ}->${posKey(pushDest)}`;
          const destOccupied = aliveNow.some(
            (id) => id !== occ && isEqual(intended[id], pushDest)
          );

          if (
            isWithinBounds(pushDest, gridWidth, gridHeight) &&
            !destOccupied &&
            !failedPushDests.has(pushKey)
          ) {
            intended[occ] = pushDest;
            pushedVictims.add(occ);
            for (let k = 1; k < incoming.length; k++) {
              revertClaimant(incoming[k]);
            }
            events.push({
              speedTimestamp: timestamp,
              type: 'sumo_push',
              actionId: 'step',
              direction: pushDir,
              actorId: top,
              targetId: occ,
              fromPosition: tilePos,
              toPosition: pushDest,
              message: `${updatedCombatants[top].name} (Power ${topPower}) displaced ${updatedCombatants[occ].name} (Power ${occPower}) to (${posKey(pushDest)})!`,
            });
          } else {
            for (const inc of incoming) {
              revertClaimant(inc);
            }
            events.push({
              speedTimestamp: timestamp,
              type: 'mutual_bounce',
              actionId: 'step',
              actorId: top,
              targetId: occ,
              fromPosition: currentPos[top],
              toPosition: tilePos,
              message: `${updatedCombatants[top].name} collided with pinned ${updatedCombatants[occ].name} and bounced back!`,
            });
          }
        } else {
          for (const inc of incoming) {
            revertClaimant(inc);
          }
          if (occPower > topPower) {
            events.push({
              speedTimestamp: timestamp,
              type: 'sumo_push',
              actionId: 'step',
              actorId: occ,
              targetId: top,
              fromPosition: currentPos[top],
              toPosition: currentPos[top],
              message: `${updatedCombatants[occ].name} (Power ${occPower}) held ground and repelled ${updatedCombatants[top].name} (Power ${topPower})!`,
            });
          } else {
            events.push({
              speedTimestamp: timestamp,
              type: 'mutual_bounce',
              actionId: 'step',
              actorId: top,
              targetId: occ,
              fromPosition: currentPos[top],
              toPosition: tilePos,
              message: `${updatedCombatants[top].name} and ${updatedCombatants[occ].name} bounced off tile (${key})!`,
            });
          }
        }
      } else {
        claimants.sort(
          (a, b) =>
            updatedCombatants[b].pushPower - updatedCombatants[a].pushPower ||
            a.localeCompare(b)
        );
        const topPower = updatedCombatants[claimants[0]].pushPower;
        const secondPower = updatedCombatants[claimants[1]].pushPower;

        if (topPower > secondPower) {
          const winnerId = claimants[0];
          const winner = updatedCombatants[winnerId];
          for (let i = 1; i < claimants.length; i++) {
            const loserId = claimants[i];
            const loser = updatedCombatants[loserId];
            revertClaimant(loserId);
            events.push({
              speedTimestamp: timestamp,
              type: 'sumo_push',
              actionId: 'step',
              actorId: winnerId,
              targetId: loserId,
              fromPosition: currentPos[loserId],
              toPosition: currentPos[loserId],
              message: `${winner.name} (Power ${topPower}) pushed ${loser.name} (Power ${loser.pushPower}) out of tile (${key})!`,
            });
          }
        } else {
          for (const id of claimants) {
            revertClaimant(id);
          }
          events.push({
            speedTimestamp: timestamp,
            type: 'mutual_bounce',
            actionId: 'step',
            actorId: claimants[0],
            targetId: claimants[1],
            message: `Contest for tile (${key}) resulted in a tie! Contenders bounced back.`,
          });
        }
      }
    }

    if (!hadConflict) break;
  }

  // Final safety pass ensuring no two alive combatants ever end on the same tile
  const finalClaims: Record<string, string[]> = {};
  for (const id of aliveNow) {
    const key = posKey(intended[id]);
    if (!finalClaims[key]) finalClaims[key] = [];
    finalClaims[key].push(id);
  }
  for (const claimants of Object.values(finalClaims)) {
    if (claimants.length > 1) {
      for (const id of claimants) {
        if (!isEqual(intended[id], currentPos[id])) {
          revertClaimant(id);
        }
      }
    }
  }

  // Commit resolved movement positions
  for (const id of aliveNow) {
    if (!isEqual(currentPos[id], intended[id])) {
      updatedCombatants[id].position = { ...intended[id] };

      // Keep active guard tile aligned if a defending combatant was displaced
      if (activeGuards[id]) {
        activeGuards[id].guardedTile = getNeighbor(
          updatedCombatants[id].position,
          activeGuards[id].facing
        );
      }

      if (!pushedVictims.has(id)) {
        events.push({
          speedTimestamp: timestamp,
          type: 'step_move',
          actionId: 'step',
          direction: scheduledMap[id].direction,
          actorId: id,
          fromPosition: currentPos[id],
          toPosition: { ...intended[id] },
          message: `${updatedCombatants[id].name} moved to (${intended[id].x}, ${intended[id].y}).`,
        });
      }
    }
  }
}

function resolveStrikesAtTimestamp(
  timestamp: number,
  attacks: ScheduledAction[],
  updatedCombatants: Record<string, Combatant>,
  scheduledMap: Record<string, ScheduledAction>,
  activeGuards: Record<string, ActiveGuard>,
  successfulBlocks: Set<string>,
  nextAdvantage: Record<string, number>,
  nextStagger: Record<string, number>,
  events: ResolutionEvent[]
): void {
  if (attacks.length === 0) return;

  // Snapshot live positions and alive flags at the start of this instant
  const snapshotPos: Record<string, Position> = {};
  const snapshotAlive: Record<string, boolean> = {};
  for (const c of Object.values(updatedCombatants)) {
    snapshotPos[c.id] = { ...c.position };
    snapshotAlive[c.id] = c.isAlive;
  }

  const targetPosByActor: Record<string, Position> = {};
  for (const atk of attacks) {
    targetPosByActor[atk.actorId] = getNeighbor(snapshotPos[atk.actorId], atk.direction);
  }

  // 1. Detect Clashes between simultaneous strikes at identical timestamp
  const clashingAtT = new Set<string>();
  for (let i = 0; i < attacks.length; i++) {
    for (let j = i + 1; j < attacks.length; j++) {
      const a = attacks[i];
      const b = attacks[j];
      const posA = snapshotPos[a.actorId];
      const posB = snapshotPos[b.actorId];
      const targetA = targetPosByActor[a.actorId];
      const targetB = targetPosByActor[b.actorId];

      if (isEqual(targetA, posB) && isEqual(targetB, posA)) {
        clashingAtT.add(a.actorId);
        clashingAtT.add(b.actorId);
        events.push({
          speedTimestamp: timestamp,
          type: 'strike_clash',
          actionId: a.actionId,
          direction: a.direction,
          badge: 'CLASH',
          actorId: a.actorId,
          targetId: b.actorId,
          fromPosition: posA,
          toPosition: targetA,
          message: `⚔️ CLASH! ${updatedCombatants[a.actorId].name} and ${updatedCombatants[b.actorId].name} both struck at the exact same instant (${timestamp.toFixed(2)}s)! Both parried with 0 damage.`,
        });
      }
    }
  }

  // 2. Evaluate non-clashing strikes
  const defeatedAtT: Array<{ victimId: string; killerId: string; pos: Position }> = [];

  for (const item of attacks) {
    if (clashingAtT.has(item.actorId)) continue;

    const attacker = updatedCombatants[item.actorId];
    const actionDef = ACTIONS[item.actionId] || ACTIONS['strike_fast'];
    const posA = snapshotPos[item.actorId];
    const targetPos = targetPosByActor[item.actorId];

    const hitTarget = Object.values(updatedCombatants).find(
      (c) => snapshotAlive[c.id] && c.id !== item.actorId && isEqual(snapshotPos[c.id], targetPos)
    );

    if (!hitTarget) {
      events.push({
        speedTimestamp: timestamp,
        type: 'strike_miss',
        actionId: item.actionId,
        direction: item.direction,
        badge: 'WHIFF',
        actorId: item.actorId,
        fromPosition: posA,
        toPosition: targetPos,
        message: `${attacker.name} swung into empty air at (${targetPos.x}, ${targetPos.y}). (WHIFF)`,
      });
      nextStagger[item.actorId] = Math.max(
        nextStagger[item.actorId] ?? 0,
        actionDef.penaltyOnFail ?? 0.15
      );
      continue;
    }

    const targetGuard = activeGuards[hitTarget.id];
    const isBlocked = Boolean(targetGuard && isEqual(targetGuard.guardedTile, posA));

    if (isBlocked) {
      successfulBlocks.add(hitTarget.id);
      nextAdvantage[hitTarget.id] = Math.max(
        nextAdvantage[hitTarget.id] ?? 0,
        ACTIONS['block'].bonusOnSuccess ?? 0.15
      );
      events.push({
        speedTimestamp: timestamp,
        type: 'strike_blocked',
        actionId: item.actionId,
        direction: item.direction,
        badge: 'BLOCKED',
        actorId: item.actorId,
        targetId: hitTarget.id,
        fromPosition: posA,
        toPosition: targetPos,
        message: `🛡️ BLOCKED! ${hitTarget.name} anticipated and blocked ${attacker.name}'s attack!`,
      });
    } else {
      const wasAlreadyFatal = hitTarget.health <= 0;
      hitTarget.health = Math.max(0, hitTarget.health - actionDef.damage);
      nextAdvantage[item.actorId] = Math.max(
        nextAdvantage[item.actorId] ?? 0,
        actionDef.bonusOnSuccess ?? 0.05
      );

      events.push({
        speedTimestamp: timestamp,
        type: 'strike_hit',
        actionId: item.actionId,
        direction: item.direction,
        badge: 'HIT',
        actorId: item.actorId,
        targetId: hitTarget.id,
        fromPosition: posA,
        toPosition: targetPos,
        damage: actionDef.damage,
        targetHealthAfter: hitTarget.health,
        message: `💥 HIT! ${attacker.name} struck ${hitTarget.name} for ${actionDef.damage} damage! (${hitTarget.health} HP left)`,
      });

      if (hitTarget.health > 0) {
        const targetScheduled = scheduledMap[hitTarget.id];
        if (
          targetScheduled &&
          targetScheduled.actionId.startsWith('strike') &&
          targetScheduled.effectiveSpeed > timestamp &&
          !targetScheduled.isDisrupted
        ) {
          targetScheduled.isDisrupted = true;
          const targetDef = ACTIONS[targetScheduled.actionId] || ACTIONS['strike_heavy'];
          nextStagger[hitTarget.id] = Math.max(
            nextStagger[hitTarget.id] ?? 0,
            targetDef.penaltyOnFail ?? 0.20
          );
          events.push({
            speedTimestamp: timestamp,
            type: 'strike_disrupted',
            actionId: targetScheduled.actionId,
            direction: targetScheduled.direction,
            badge: 'DISRUPTED',
            actorId: hitTarget.id,
            targetId: item.actorId,
            fromPosition: snapshotPos[hitTarget.id],
            message: `⚠️ DISRUPTED! ${hitTarget.name}'s attack was interrupted by a faster strike!`,
          });
        }
      } else if (!wasAlreadyFatal) {
        defeatedAtT.push({
          victimId: hitTarget.id,
          killerId: item.actorId,
          pos: targetPos,
        });
      }
    }
  }

  // Mark defeats after all simultaneous strikes at this timestamp finish
  for (const defeat of defeatedAtT) {
    const victim = updatedCombatants[defeat.victimId];
    victim.isAlive = false;
    events.push({
      speedTimestamp: timestamp,
      type: 'combatant_defeat',
      actorId: defeat.killerId,
      targetId: defeat.victimId,
      toPosition: defeat.pos,
      message: `💀 ${victim.name} was defeated!`,
    });
  }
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

  const { scheduledMap, scheduledSummaries } = buildScheduledActions(
    aliveIds,
    updatedCombatants,
    actions
  );

  const scheduledList = Object.values(scheduledMap).sort(
    (a, b) => a.effectiveSpeed - b.effectiveSpeed
  );

  const timestamps = Array.from(
    new Set(scheduledList.map((s) => s.effectiveSpeed))
  ).sort((a, b) => a - b);

  const activeGuards: Record<string, ActiveGuard> = {};
  const successfulBlocks = new Set<string>();
  const nextAdvantage: Record<string, number> = {};
  const nextStagger: Record<string, number> = {};

  // Unified chronological timeline across every unique effectiveSpeed
  for (const t of timestamps) {
    const itemsAtT = scheduledList.filter((s) => s.effectiveSpeed === t);

    // 1. Activate Blocks at timestamp t
    for (const item of itemsAtT) {
      if (item.actionId === 'block' && updatedCombatants[item.actorId].isAlive) {
        const combatant = updatedCombatants[item.actorId];
        const guardedTile = getNeighbor(combatant.position, item.direction);
        activeGuards[item.actorId] = {
          guardedTile,
          facing: item.direction,
          activatedAt: t,
        };
        events.push({
          speedTimestamp: t,
          type: 'block_guard',
          actionId: 'block',
          direction: item.direction,
          actorId: item.actorId,
          fromPosition: { ...combatant.position },
          toPosition: guardedTile,
          message: `${combatant.name} raised their shield in guard facing ${item.direction}.`,
        });
      }
    }

    // 2. Resolve Steps & Push Power collisions at timestamp t
    const steppersAtT = itemsAtT.filter(
      (s) =>
        s.actionId === 'step' &&
        s.direction !== 'STAY' &&
        updatedCombatants[s.actorId].isAlive
    );
    if (steppersAtT.length > 0) {
      resolveStepsAtTimestamp(
        t,
        steppersAtT,
        updatedCombatants,
        scheduledMap,
        activeGuards,
        gridWidth,
        gridHeight,
        events
      );
    }

    // 3. Resolve Strikes at timestamp t (skipping already defeated or disrupted actors)
    const attacksAtT = itemsAtT.filter(
      (s) =>
        s.actionId.startsWith('strike') &&
        updatedCombatants[s.actorId].isAlive &&
        !s.isDisrupted
    );
    resolveStrikesAtTimestamp(
      t,
      attacksAtT,
      updatedCombatants,
      scheduledMap,
      activeGuards,
      successfulBlocks,
      nextAdvantage,
      nextStagger,
      events
    );
  }

  // Evaluate Whiffed Blocks for surviving defenders whose guard never intercepted a strike
  const lastTimestamp = timestamps.length > 0 ? timestamps[timestamps.length - 1] : 0.5;
  const whiffTime = Math.max(0.55, Math.round((lastTimestamp + 0.05) * 100) / 100);

  for (const id of Object.keys(activeGuards)) {
    const combatant = updatedCombatants[id];
    if (combatant.isAlive && !successfulBlocks.has(id)) {
      const guard = activeGuards[id];
      events.push({
        speedTimestamp: whiffTime,
        type: 'block_whiff',
        actionId: 'block',
        direction: guard.facing,
        badge: 'WHIFF',
        actorId: id,
        fromPosition: { ...combatant.position },
        toPosition: guard.guardedTile,
        message: `${combatant.name} guarded against nothing and is off-balance! (WHIFF)`,
      });
      nextStagger[id] = Math.max(
        nextStagger[id] ?? 0,
        ACTIONS['block'].penaltyOnFail ?? DEFAULT_STAGGER_PENALTY
      );
    }
  }

  // Apply numeric Advantage & Stagger carry-over for NEXT Planning Phase
  for (const id of aliveIds) {
    const combatant = updatedCombatants[id];
    if (!combatant.isAlive) continue;

    if ((nextAdvantage[id] ?? 0) > 0) {
      combatant.hasAdvantage = true;
      combatant.advantageBonus = nextAdvantage[id];
    }
    if ((nextStagger[id] ?? 0) > 0) {
      combatant.isStaggered = true;
      combatant.staggerPenalty = nextStagger[id];
    }
  }

  // Winner check
  const survivors = Object.values(updatedCombatants).filter((c) => c.isAlive);
  let winnerId: string | undefined = undefined;
  if (survivors.length === 1 && aliveIds.length > 1) {
    winnerId = survivors[0].id;
  }

  events.sort((a, b) => (a.speedTimestamp ?? 0) - (b.speedTimestamp ?? 0));

  return {
    turnNumber,
    events,
    updatedCombatants,
    scheduledActions: scheduledSummaries,
    winnerId,
  };
}
