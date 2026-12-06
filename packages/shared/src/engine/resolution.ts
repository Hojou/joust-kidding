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
import { requireEntry } from './lookup.js';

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
  return combatant.facing !== 'STAY' ? combatant.facing : 'E';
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
  const fallbackStep = requireEntry(ACTIONS, 'step', 'default step Action');

  for (const id of aliveIds) {
    const combatant = requireEntry(updatedCombatants, id, 'alive Combatant');
    const action = actions[id] ?? {
      combatantId: id,
      actionId: 'step',
      direction: 'STAY',
    };

    const actionDef = ACTIONS[action.actionId] ?? fallbackStep;
    const dir = resolveFacingAndDirection(combatant, action, actionDef.id);

    let speed = actionDef.baseSpeed;
    if (combatant.hasAdvantage) {
      speed -= combatant.advantageBonus ?? DEFAULT_ADVANTAGE_BONUS;
    }
    if (combatant.isStaggered) {
      speed += combatant.staggerPenalty ?? DEFAULT_STAGGER_PENALTY;
    }
    const effectiveSpeed = roundSpeed(speed);
    const windUpTime = roundSpeed(Math.min(actionDef.windUpTime, effectiveSpeed));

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
    (id) => requireEntry(updatedCombatants, id, 'Combatant').isAlive
  );
  if (aliveNow.length === 0) return;

  const currentPos: Record<string, Position> = {};
  const intended: Record<string, Position> = {};
  for (const id of aliveNow) {
    const pos = requireEntry(updatedCombatants, id, 'Combatant').position;
    currentPos[id] = { ...pos };
    intended[id] = { ...pos };
  }

  const activeSteppers = new Set<string>();
  for (const s of steppers) {
    const origin = requireEntry(currentPos, s.actorId, 'origin position');
    const actor = requireEntry(updatedCombatants, s.actorId, 'stepper Combatant');
    const nextPos = getNeighbor(origin, s.direction);
    if (!isWithinBounds(nextPos, gridWidth, gridHeight)) {
      events.push({
        speedTimestamp: timestamp,
        type: 'mutual_bounce',
        actionId: 'step',
        direction: s.direction,
        actorId: s.actorId,
        fromPosition: origin,
        toPosition: origin,
        message: `${actor.name} stepped into an arena wall and stayed put.`,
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
    const prevIntended = requireEntry(intended, id, 'intended position');
    const origin = requireEntry(currentPos, id, 'origin position');
    if (pushedVictims.has(id)) {
      failedPushDests.add(`${id}->${posKey(prevIntended)}`);
      pushedVictims.delete(id);
    }
    intended[id] = { ...origin };
  };

  // Detect head-on swaps: A moves to B's current tile while B moves to A's current tile
  for (let i = 0; i < steppers.length; i++) {
    const stepA = steppers[i];
    if (!stepA) continue;
    for (let j = i + 1; j < steppers.length; j++) {
      const stepB = steppers[j];
      if (!stepB) continue;
      const idA = stepA.actorId;
      const idB = stepB.actorId;
      if (!activeSteppers.has(idA) || !activeSteppers.has(idB)) continue;

      const intendedA = requireEntry(intended, idA, 'intended A');
      const intendedB = requireEntry(intended, idB, 'intended B');
      const originA = requireEntry(currentPos, idA, 'origin A');
      const originB = requireEntry(currentPos, idB, 'origin B');

      if (!isEqual(intendedA, originB) || !isEqual(intendedB, originA)) continue;

      const combatantA = requireEntry(updatedCombatants, idA, 'combatant A');
      const combatantB = requireEntry(updatedCombatants, idB, 'combatant B');

      if (combatantA.pushPower === combatantB.pushPower) {
        intended[idA] = { ...originA };
        intended[idB] = { ...originB };
        events.push({
          speedTimestamp: timestamp,
          type: 'mutual_bounce',
          actionId: 'step',
          actorId: idA,
          targetId: idB,
          fromPosition: originA,
          toPosition: originB,
          message: `${combatantA.name} and ${combatantB.name} collided head-on with equal force and bounced back!`,
        });
        continue;
      }

      const winnerId = combatantA.pushPower > combatantB.pushPower ? idA : idB;
      const loserId = winnerId === idA ? idB : idA;
      const winner = requireEntry(updatedCombatants, winnerId, 'winner');
      const loser = requireEntry(updatedCombatants, loserId, 'loser');
      const loserOrigin = requireEntry(currentPos, loserId, 'loser origin');
      const winnerOrigin = requireEntry(currentPos, winnerId, 'winner origin');
      const pushDir = requireEntry(scheduledMap, winnerId, 'winner schedule').direction;
      const pushDest = getNeighbor(loserOrigin, pushDir);

      const destBlocked =
        !isWithinBounds(pushDest, gridWidth, gridHeight) ||
        aliveNow.some(
          (id) =>
            id !== winnerId &&
            id !== loserId &&
            (isEqual(requireEntry(currentPos, id, 'currentPos'), pushDest) ||
              isEqual(requireEntry(intended, id, 'intended'), pushDest))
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
          fromPosition: loserOrigin,
          toPosition: pushDest,
          message: `${winner.name} overpowered and pushed ${loser.name}!`,
        });
      } else {
        intended[idA] = { ...originA };
        intended[idB] = { ...originB };
        events.push({
          speedTimestamp: timestamp,
          type: 'mutual_bounce',
          actionId: 'step',
          actorId: winnerId,
          targetId: loserId,
          fromPosition: winnerOrigin,
          toPosition: loserOrigin,
          message: `${winner.name} couldn't push ${loser.name} past a blocked tile and both bounced!`,
        });
      }
    }
  }

  // Fixed-point resolution of all tile overlaps (contested moves + stationary displacements)
  const maxIterations = aliveNow.length + 4;
  for (let iter = 0; iter < maxIterations; iter++) {
    const tileClaimants: Record<string, string[]> = {};
    for (const id of aliveNow) {
      const key = posKey(requireEntry(intended, id, 'intended position'));
      const list = tileClaimants[key];
      if (list) {
        list.push(id);
      } else {
        tileClaimants[key] = [id];
      }
    }

    let hadConflict = false;

    for (const [key, claimants] of Object.entries(tileClaimants)) {
      if (claimants.length <= 1) continue;
      hadConflict = true;

      const firstClaimant = claimants[0];
      if (!firstClaimant) continue;
      const tilePos = requireEntry(intended, firstClaimant, 'tile position');
      const occ = claimants.find(
        (id) =>
          isEqual(requireEntry(currentPos, id, 'currentPos'), tilePos) &&
          isEqual(requireEntry(intended, id, 'intended'), tilePos)
      );

      if (occ) {
        const incoming = claimants
          .filter((id) => id !== occ)
          .sort(
            (a, b) =>
              requireEntry(updatedCombatants, b, 'b').pushPower -
                requireEntry(updatedCombatants, a, 'a').pushPower ||
              a.localeCompare(b)
          );
        const top = incoming[0];
        if (!top) continue;
        const occCombatant = requireEntry(updatedCombatants, occ, 'occupant');
        const topCombatant = requireEntry(updatedCombatants, top, 'top incoming');
        const occPower = occCombatant.pushPower;
        const topPower = topCombatant.pushPower;
        const secondIncoming = incoming[1];
        const beatsSecondIncoming =
          !secondIncoming ||
          topPower > requireEntry(updatedCombatants, secondIncoming, 'second').pushPower;

        if (topPower > occPower && beatsSecondIncoming) {
          const pushDir = requireEntry(scheduledMap, top, 'top schedule').direction;
          const pushDest = getNeighbor(tilePos, pushDir);
          const pushKey = `${occ}->${posKey(pushDest)}`;
          const destOccupied = aliveNow.some(
            (id) => id !== occ && isEqual(requireEntry(intended, id, 'intended'), pushDest)
          );

          if (
            isWithinBounds(pushDest, gridWidth, gridHeight) &&
            !destOccupied &&
            !failedPushDests.has(pushKey)
          ) {
            intended[occ] = pushDest;
            pushedVictims.add(occ);
            for (let k = 1; k < incoming.length; k++) {
              const incId = incoming[k];
              if (incId) revertClaimant(incId);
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
              message: `${topCombatant.name} (Power ${topPower}) displaced ${occCombatant.name} (Power ${occPower}) to (${posKey(pushDest)})!`,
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
              fromPosition: requireEntry(currentPos, top, 'top origin'),
              toPosition: tilePos,
              message: `${topCombatant.name} collided with pinned ${occCombatant.name} and bounced back!`,
            });
          }
        } else {
          for (const inc of incoming) {
            revertClaimant(inc);
          }
          const topOrigin = requireEntry(currentPos, top, 'top origin');
          if (occPower > topPower) {
            events.push({
              speedTimestamp: timestamp,
              type: 'sumo_push',
              actionId: 'step',
              actorId: occ,
              targetId: top,
              fromPosition: topOrigin,
              toPosition: topOrigin,
              message: `${occCombatant.name} (Power ${occPower}) held ground and repelled ${topCombatant.name} (Power ${topPower})!`,
            });
          } else {
            events.push({
              speedTimestamp: timestamp,
              type: 'mutual_bounce',
              actionId: 'step',
              actorId: top,
              targetId: occ,
              fromPosition: topOrigin,
              toPosition: tilePos,
              message: `${topCombatant.name} and ${occCombatant.name} bounced off tile (${key})!`,
            });
          }
        }
      } else {
        claimants.sort(
          (a, b) =>
            requireEntry(updatedCombatants, b, 'b').pushPower -
              requireEntry(updatedCombatants, a, 'a').pushPower ||
            a.localeCompare(b)
        );
        const topId = claimants[0];
        const secondId = claimants[1];
        if (!topId || !secondId) continue;
        const topPower = requireEntry(updatedCombatants, topId, 'top').pushPower;
        const secondPower = requireEntry(updatedCombatants, secondId, 'second').pushPower;

        if (topPower > secondPower) {
          const winner = requireEntry(updatedCombatants, topId, 'winner');
          for (let i = 1; i < claimants.length; i++) {
            const loserId = claimants[i];
            if (!loserId) continue;
            const loser = requireEntry(updatedCombatants, loserId, 'loser');
            const loserOrigin = requireEntry(currentPos, loserId, 'loser origin');
            revertClaimant(loserId);
            events.push({
              speedTimestamp: timestamp,
              type: 'sumo_push',
              actionId: 'step',
              actorId: topId,
              targetId: loserId,
              fromPosition: loserOrigin,
              toPosition: loserOrigin,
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
            actorId: topId,
            targetId: secondId,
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
    const key = posKey(requireEntry(intended, id, 'intended'));
    const list = finalClaims[key];
    if (list) {
      list.push(id);
    } else {
      finalClaims[key] = [id];
    }
  }
  for (const claimants of Object.values(finalClaims)) {
    if (claimants.length > 1) {
      for (const id of claimants) {
        if (
          !isEqual(
            requireEntry(intended, id, 'intended'),
            requireEntry(currentPos, id, 'currentPos')
          )
        ) {
          revertClaimant(id);
        }
      }
    }
  }

  // Commit resolved movement positions
  for (const id of aliveNow) {
    const origin = requireEntry(currentPos, id, 'origin');
    const dest = requireEntry(intended, id, 'intended');
    if (!isEqual(origin, dest)) {
      const combatant = requireEntry(updatedCombatants, id, 'combatant');
      combatant.position = { ...dest };

      // Keep active guard tile aligned if a defending combatant was displaced
      const guard = activeGuards[id];
      if (guard) {
        guard.guardedTile = getNeighbor(combatant.position, guard.facing);
      }

      if (!pushedVictims.has(id)) {
        const schedule = requireEntry(scheduledMap, id, 'schedule');
        events.push({
          speedTimestamp: timestamp,
          type: 'step_move',
          actionId: 'step',
          direction: schedule.direction,
          actorId: id,
          fromPosition: origin,
          toPosition: { ...dest },
          message: `${combatant.name} moved to (${dest.x}, ${dest.y}).`,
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

  const fallbackStrike = requireEntry(ACTIONS, 'strike_fast', 'fallback strike Action');
  const blockActionDef = requireEntry(ACTIONS, 'block', 'block Action');

  // Snapshot live positions and alive flags at the start of this instant
  const snapshotPos: Record<string, Position> = {};
  const snapshotAlive: Record<string, boolean> = {};
  for (const c of Object.values(updatedCombatants)) {
    snapshotPos[c.id] = { ...c.position };
    snapshotAlive[c.id] = c.isAlive;
  }

  const targetPosByActor: Record<string, Position> = {};
  for (const atk of attacks) {
    targetPosByActor[atk.actorId] = getNeighbor(
      requireEntry(snapshotPos, atk.actorId, 'attacker snapshot pos'),
      atk.direction
    );
  }

  // 1. Detect Clashes between simultaneous strikes at identical timestamp
  const clashingAtT = new Set<string>();
  for (let i = 0; i < attacks.length; i++) {
    const a = attacks[i];
    if (!a) continue;
    for (let j = i + 1; j < attacks.length; j++) {
      const b = attacks[j];
      if (!b) continue;
      const posA = requireEntry(snapshotPos, a.actorId, 'posA');
      const posB = requireEntry(snapshotPos, b.actorId, 'posB');
      const targetA = requireEntry(targetPosByActor, a.actorId, 'targetA');
      const targetB = requireEntry(targetPosByActor, b.actorId, 'targetB');

      if (isEqual(targetA, posB) && isEqual(targetB, posA)) {
        clashingAtT.add(a.actorId);
        clashingAtT.add(b.actorId);
        const actorA = requireEntry(updatedCombatants, a.actorId, 'actorA');
        const actorB = requireEntry(updatedCombatants, b.actorId, 'actorB');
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
          message: `⚔️ CLASH! ${actorA.name} and ${actorB.name} both struck at the exact same instant (${timestamp.toFixed(2)}s)! Both parried with 0 damage.`,
        });
      }
    }
  }

  // 2. Evaluate non-clashing strikes
  const defeatedAtT: Array<{ victimId: string; killerId: string; pos: Position }> = [];

  for (const item of attacks) {
    if (clashingAtT.has(item.actorId)) continue;

    const attacker = requireEntry(updatedCombatants, item.actorId, 'attacker');
    const actionDef = ACTIONS[item.actionId] ?? fallbackStrike;
    const posA = requireEntry(snapshotPos, item.actorId, 'attacker pos');
    const targetPos = requireEntry(targetPosByActor, item.actorId, 'target pos');

    const hitTarget = Object.values(updatedCombatants).find(
      (c) =>
        snapshotAlive[c.id] &&
        c.id !== item.actorId &&
        isEqual(requireEntry(snapshotPos, c.id, 'target snapshot pos'), targetPos)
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
        blockActionDef.bonusOnSuccess ?? 0.15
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
          const targetDef = ACTIONS[targetScheduled.actionId] ?? fallbackStrike;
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
            fromPosition: requireEntry(snapshotPos, hitTarget.id, 'disrupted snapshot pos'),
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
    const victim = requireEntry(updatedCombatants, defeat.victimId, 'defeated victim');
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
    (id) => requireEntry(updatedCombatants, id, 'Combatant').isAlive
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
      if (item.actionId === 'block') {
        const combatant = requireEntry(updatedCombatants, item.actorId, 'blocker');
        if (!combatant.isAlive) continue;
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
        requireEntry(updatedCombatants, s.actorId, 'stepper').isAlive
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
        requireEntry(updatedCombatants, s.actorId, 'attacker').isAlive &&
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
  const lastTimestamp = timestamps[timestamps.length - 1] ?? 0.5;
  const whiffTime = Math.max(0.55, Math.round((lastTimestamp + 0.05) * 100) / 100);
  const blockDef = requireEntry(ACTIONS, 'block', 'block Action');

  for (const [id, guard] of Object.entries(activeGuards)) {
    const combatant = requireEntry(updatedCombatants, id, 'guarding combatant');
    if (combatant.isAlive && !successfulBlocks.has(id)) {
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
        blockDef.penaltyOnFail ?? DEFAULT_STAGGER_PENALTY
      );
    }
  }

  // Apply numeric Advantage & Stagger carry-over for NEXT Planning Phase
  for (const id of aliveIds) {
    const combatant = requireEntry(updatedCombatants, id, 'combatant');
    if (!combatant.isAlive) continue;

    const advBonus = nextAdvantage[id] ?? 0;
    if (advBonus > 0) {
      combatant.hasAdvantage = true;
      combatant.advantageBonus = advBonus;
    }
    const stagPenalty = nextStagger[id] ?? 0;
    if (stagPenalty > 0) {
      combatant.isStaggered = true;
      combatant.staggerPenalty = stagPenalty;
    }
  }

  // Winner check
  const survivors = Object.values(updatedCombatants).filter((c) => c.isAlive);
  let winnerId: string | undefined = undefined;
  if (survivors.length === 1 && aliveIds.length > 1) {
    winnerId = survivors[0]?.id;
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
