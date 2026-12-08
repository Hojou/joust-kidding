import { ACTIONS } from '../config/actions.js';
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
  actionId: string;
  def: ActionDefinition;
  effectiveSpeed: number;
  direction: Direction;
  targetPos: Position;
  originPos: Position;
  intendedMovePos: Position;
  isDisrupted: boolean;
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

/**
 * Resolves one Combat Cycle. `actions` maps combatant id to its Lock-In; a missing or
 * illegal one (see `normalizeAction`) becomes Hold.
 */
export function resolveTurn(
  turnNumber: number,
  combatants: Record<string, Combatant>,
  actions: Readonly<Record<string, ActionChoice>>,
  gridWidth: number,
  gridHeight: number
): RoundResolutionResult {
  const events: ResolutionEvent[] = [];
  const updatedCombatants: Record<string, Combatant> = JSON.parse(
    JSON.stringify(combatants)
  );

  const combatantOf = (id: string) => requireEntry(updatedCombatants, id, 'combatant');

  const aliveIds = Object.keys(updatedCombatants).filter((id) => combatantOf(id).isAlive);

  // How each Action turned out; sets its actor's Stagger for the next Combat Cycle.
  const outcomes: Record<string, ActionOutcome> = {};

  // 1. Schedule each combatant's Action: its direction, target tile and Speed
  const scheduledMap: Record<string, ScheduledAction> = {};
  const originPositions: Record<string, Position> = {};
  // Filled for every alive combatant in step 1; intended positions in step 2.
  const scheduledOf = (id: string) => requireEntry(scheduledMap, id, 'scheduled action');
  const originOf = (id: string) => requireEntry(originPositions, id, 'origin position');

  for (const id of aliveIds) {
    const combatant = combatantOf(id);
    originPositions[id] = { ...combatant.position };

    const choice = actions[id];
    const normalized = choice && normalizeAction(combatant, choice, {
      width: gridWidth,
      height: gridHeight,
    });
    const action = normalized?.accepted ? normalized.action : holdAction(combatant);
    combatant.facing = action.direction;

    // Stagger lasts one Combat Cycle, so an Action it doesn't apply to still uses it up (ADR 0007).
    combatant.stagger = 0;

    scheduledMap[id] = {
      actorId: id,
      actionId: action.actionId,
      def: requireEntry(ACTIONS, action.actionId, 'action definition'),
      effectiveSpeed: action.speed,
      direction: action.direction,
      targetPos: action.target,
      originPos: { ...combatant.position },
      intendedMovePos: { ...combatant.position },
      isDisrupted: false,
    };
  }

  // What the client needs to animate every Action at once: each wind-up starts so its
  // impact lands at the Action's Speed.
  const scheduledActions: Record<string, ScheduledActionSummary> = {};
  for (const id of aliveIds) {
    const s = scheduledOf(id);
    scheduledActions[id] = {
      actorId: id,
      actionId: s.actionId,
      direction: s.direction,
      effectiveSpeed: s.effectiveSpeed,
      windUpTime: Math.min(s.def.windUpTime, s.effectiveSpeed),
    };
  }

  // 2. Resolve Steps in Speed order (ADR 0007). Steps at the same Speed land together;
  // a tile counts as occupied until its occupant's Step has landed, and a tile left by
  // an earlier Step is free. Failed Steps stay on their origin tile.
  const intendedPositions: Record<string, Position> = {};
  const intendedOf = (id: string) => requireEntry(intendedPositions, id, 'intended position');
  for (const id of aliveIds) {
    intendedPositions[id] = { ...originOf(id) };
  }
  const steps = aliveIds
    .map((id) => scheduledOf(id))
    .filter((s) => s.actionId === 'step');
  const stepSpeeds = [...new Set(steps.map((s) => s.effectiveSpeed))].sort((a, b) => a - b);
  for (const speed of stepSpeeds) {
    const attempts: StepAttempt[] = steps
      .filter((s) => s.effectiveSpeed === speed)
      .map((s) => ({
        id: s.actorId,
        origin: s.originPos,
        target: s.targetPos,
        weight: combatantOf(s.actorId).pushPower,
      }));
    const occupants = new Map(aliveIds.map((id) => [tileKey(intendedOf(id)), id]));
    const bounced = resolveSteps(attempts, occupants);

    for (const attempt of attempts) {
      const blockerId = bounced.get(attempt.id);
      if (blockerId === undefined) {
        intendedPositions[attempt.id] = { ...attempt.target };
        outcomes[attempt.id] = 'moved';
        continue;
      }
      outcomes[attempt.id] = 'bounced';
      const name = combatantOf(attempt.id).name;
      events.push({
        speedTimestamp: speed,
        type: 'step_bounce',
        actorId: attempt.id,
        targetId: blockerId,
        fromPosition: attempt.origin,
        toPosition: attempt.origin,
        message: `${name} bounced off ${combatantOf(blockerId).name} and stayed put.`,
      });
    }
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
          outcomes[a.actorId] = 'clash';
          outcomes[b.actorId] = 'clash';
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

  // Each combatant is where it stands at the strike's Speed: on its origin until its
  // own Step lands, so a strike at the same Speed as a Step sees the post-move tile.
  const positionAt = (id: string, speed: number): Position => {
    const scheduled = scheduledOf(id);
    return scheduled.actionId === 'step' && scheduled.effectiveSpeed <= speed
      ? intendedOf(id)
      : originOf(id);
  };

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
      outcomes[item.actorId] = 'disrupted';
      continue;
    }

    const actionDef = item.def;

    const hitTarget = Object.values(updatedCombatants).find((c) => {
      if (!c.isAlive || c.id === item.actorId) return false;
      return isEqual(positionAt(c.id, item.effectiveSpeed), item.targetPos);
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
      outcomes[item.actorId] = 'whiff';
      continue;
    }

    // Target is present! Check if target is actively blocking this direction
    const targetGuard = activeGuards[hitTarget.id];
    const meetsGuard =
      targetGuard !== undefined &&
      (isEqual(targetGuard.guardedTile, combatant.position) ||
        isEqual(targetGuard.guardedTile, originOf(item.actorId)));
    // Guard Break (ADR 0007): a breaksGuard strike lands through the Block as a hit.
    const breaksGuard = meetsGuard && actionDef.breaksGuard === true;

    if (meetsGuard && !breaksGuard) {
      // BLOCKED!
      outcomes[item.actorId] = 'blocked';
      outcomes[hitTarget.id] = 'intercepted';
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
      // HIT! (a Guard Break is a hit too, and Staggers the blocker by its broken outcome)
      hitTarget.health = Math.max(0, hitTarget.health - actionDef.damage);
      outcomes[item.actorId] = 'hit';
      if (breaksGuard) outcomes[hitTarget.id] = 'broken';

      events.push({
        speedTimestamp: item.effectiveSpeed,
        type: breaksGuard ? 'strike_guard_break' : 'strike_hit',
        badge: breaksGuard ? 'GUARD BREAK' : 'HIT',
        actorId: item.actorId,
        targetId: hitTarget.id,
        toPosition: item.targetPos,
        damage: actionDef.damage,
        targetHealthAfter: hitTarget.health,
        message: breaksGuard
          ? `🔨 GUARD BREAK! ${combatant.name} smashed through ${hitTarget.name}'s Block for ${actionDef.damage} damage! (${hitTarget.health} HP left)`
          : `💥 HIT! ${combatant.name} struck ${hitTarget.name} for ${actionDef.damage} damage! (${hitTarget.health} HP left)`,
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
      const outcome = outcomes[item.actorId];
      if (outcome !== 'intercepted' && outcome !== 'broken') {
        events.push({
          speedTimestamp: item.effectiveSpeed,
          type: 'block_whiff',
          badge: 'WHIFF',
          actorId: item.actorId,
          fromPosition: item.originPos,
          toPosition: item.targetPos,
          message: `${combatant.name} guarded against nothing and is off-balance! (WHIFF)`,
        });
        outcomes[item.actorId] = 'whiff';
      }
    }
  }

  // 4. Apply final movement positions; each Step lands at its own Speed
  for (const id of aliveIds) {
    const prevPos = combatantOf(id).position;
    const finalPos = intendedOf(id);
    combatantOf(id).position = finalPos;

    if (!isEqual(prevPos, finalPos)) {
      events.push({
        speedTimestamp: scheduledOf(id).effectiveSpeed,
        type: 'step_move',
        actorId: id,
        fromPosition: prevPos,
        toPosition: finalPos,
        message: `${combatantOf(id).name} moved to (${finalPos.x}, ${finalPos.y}).`,
      });
    }
  }

  // 5. Each outcome Staggers its own actor for the next Combat Cycle, replacing (never
  // adding to) any earlier Stagger. A missing entry means no Stagger.
  for (const id of aliveIds) {
    const combatant = combatantOf(id);
    const outcome = outcomes[id];
    if (combatant.isAlive && outcome) {
      combatant.stagger = scheduledOf(id).def.staggerByOutcome[outcome] ?? 0;
    }
  }

  // Check winner
  const survivors = Object.values(updatedCombatants).filter((c) => c.isAlive);
  const [soleSurvivor, ...otherSurvivors] = survivors;
  let winnerId: string | undefined = undefined;
  if (soleSurvivor && otherSurvivors.length === 0 && aliveIds.length > 1) {
    winnerId = soleSurvivor.id;
  }

  // Tag each event with the Action its actor played, so the client can pick its animation.
  for (const event of events) {
    const scheduled = scheduledMap[event.actorId];
    if (event.type === 'combatant_defeat' || !scheduled) continue;
    event.actionId = scheduled.actionId;
    event.direction = scheduled.direction;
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
