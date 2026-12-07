import { ACTIONS, HOLD_ACTION, STEP_ACTION } from '../config/actions.js';
import { CLASSES } from '../config/warrior.js';
import { Combatant, Direction, Position } from '../types.js';
import { DIRECTION_VECTORS, getNeighbor, isWithinBounds } from './grid.js';

/** What a player picks in the Planning Phase. Without a direction, the Action uses the current Facing. */
export interface ActionChoice {
  actionId: string;
  direction?: Direction;
}

/** A legal Action, completed with the direction (the combatant's new Facing), target tile and Speed. */
export interface PlannedAction {
  actionId: string;
  direction: Direction;
  targetTile: Position;
  speed: number;
}

// Today's flat modifiers; #29 decides whether they come from the Action that earned them (ADR 0004).
const ADVANTAGE_BONUS = 0.1;
const STAGGER_PENALTY = 0.2;
const MIN_SPEED = 0.05;

function effectiveSpeed(baseSpeed: number, combatant: Combatant): number {
  let speed = baseSpeed;
  if (combatant.hasAdvantage) speed -= ADVANTAGE_BONUS;
  if (combatant.isStaggered) speed += STAGGER_PENALTY;
  return Math.max(MIN_SPEED, Math.round(speed * 100) / 100);
}

export interface MapSize {
  width: number;
  height: number;
}

export type ActionRejection =
  | 'defeated'
  | 'unknown_action'
  | 'unknown_direction'
  | 'not_in_class'
  | 'tile_unenterable';

export type ActionPlan =
  | { ok: true; action: PlannedAction }
  | { ok: false; reason: ActionRejection };

/**
 * Decides whether a combatant may take an Action, and what it resolves to.
 * The engine, server Lock-In validation, client telegraph and bot all go through here.
 */
export function planAction(combatant: Combatant, choice: ActionChoice, map: MapSize): ActionPlan {
  if (!combatant.isAlive) return { ok: false, reason: 'defeated' };
  const definition = ACTIONS[choice.actionId];
  if (!definition) return { ok: false, reason: 'unknown_action' };
  if (choice.direction !== undefined && !Object.hasOwn(DIRECTION_VECTORS, choice.direction)) {
    return { ok: false, reason: 'unknown_direction' };
  }
  const characterClass = CLASSES[combatant.classId];
  const isHold = definition.id === HOLD_ACTION.id;
  if (!isHold && !characterClass?.availableActionIds.includes(definition.id)) {
    return { ok: false, reason: 'not_in_class' };
  }
  // Turning only happens as part of an Action, so Hold always keeps the current Facing.
  const direction = isHold ? combatant.facing : (choice.direction ?? combatant.facing);
  const targetTile =
    definition.targetType === 'self'
      ? { ...combatant.position }
      : getNeighbor(combatant.position, direction);

  // A Step toward another combatant is legal (tile contests); a Step off the Map never is.
  if (definition.id === STEP_ACTION.id && !isWithinBounds(targetTile, map.width, map.height)) {
    return { ok: false, reason: 'tile_unenterable' };
  }

  return {
    ok: true,
    action: {
      actionId: definition.id,
      direction,
      targetTile,
      speed: effectiveSpeed(definition.baseSpeed, combatant),
    },
  };
}
