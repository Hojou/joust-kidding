import { HOLD_ACTION } from '../config/actions.js';
import { ActionCatalogue, CATALOGUE } from '../config/catalogue.js';
import {
  ActionChoice,
  ActionDefinition,
  Combatant,
  Direction,
  MapSize,
  Position,
  QueuedAction,
} from '../types.js';
import { DIRECTION_VECTORS, getNeighbor, isWithinBounds } from './grid.js';

/** An Action that passed the rules, ready to schedule on the Resolution Phase timeline. */
export interface AcceptedAction {
  actionId: string;
  /** Where the Action points, and the combatant's Facing from the Resolution Phase on. Hold keeps the current Facing. */
  direction: Direction;
  /** A Step's destination, or the tile a strike or Block points at. Hold targets its own tile. */
  target: Position;
  /** When the Action triggers in the Resolution Phase, in seconds. */
  speed: number;
}

export type ActionRejectionReason =
  /** The combatant is defeated, so it has no Action at all. */
  | 'dead'
  /** No Action has this id. */
  | 'unknown_action'
  /** The Action isn't in the combatant's class's list (or the class is unknown). */
  | 'not_in_class'
  /** The direction isn't one of N, S, E, W. */
  | 'invalid_direction'
  /** A Step into a tile that can never be entered: off the Map. */
  | 'unenterable_tile';

export type NormalizedAction =
  | { accepted: true; action: AcceptedAction }
  | { accepted: false; reason: ActionRejectionReason };

/** The choice to stand still. Every living combatant may Hold. */
export const HOLD: ActionChoice = { actionId: HOLD_ACTION.id };

const DIRECTIONS = new Set<string>(Object.keys(DIRECTION_VECTORS));

/**
 * Turns a player's choice into the Action it schedules, or says why it isn't legal.
 * The one place that knows how a choice becomes a direction, target tile and Speed;
 * the engine, the server's Lock-In check and the client telegraph all go through it.
 *
 * - A missing direction is filled in from the combatant's current Facing.
 * - Legal: the combatant is alive and the Action is in its class's list; Hold is always legal.
 * - A Step must end on a tile that can be entered. A Step toward another combatant is
 *   legal (tile contests settle it); strikes and Blocks may point anywhere, even at a wall.
 * - Speed is the base Speed plus the combatant's Stagger, if Stagger applies to the Action.
 *
 * `catalogue` holds the Actions and classes to check against; tests may add their own.
 */
export function normalizeAction(
  combatant: Combatant,
  choice: ActionChoice,
  map: MapSize,
  catalogue: ActionCatalogue = CATALOGUE
): NormalizedAction {
  if (!combatant.isAlive) return reject('dead');
  if (choice.actionId === HOLD_ACTION.id) return accept(holdAction(combatant));

  const def = catalogue.actions[choice.actionId];
  if (!def) return reject('unknown_action');
  if (!catalogue.classes[combatant.classId]?.availableActionIds.includes(def.id)) {
    return reject('not_in_class');
  }

  const direction = choice.direction ?? combatant.facing;
  if (!DIRECTIONS.has(direction)) return reject('invalid_direction');

  const action = schedule(combatant, def, direction);
  if (def.kind === 'step' && !isEnterable(action.target, map)) return reject('unenterable_tile');
  return accept(action);
}

/** Hold for a living combatant: stays on its tile, keeps its Facing. */
export function holdAction(combatant: Combatant): AcceptedAction {
  return schedule(combatant, HOLD_ACTION, combatant.facing);
}

/** The Lock-In message for an accepted Action: Hold alone carries no direction. */
export function toQueuedAction(combatantId: string, action: AcceptedAction): QueuedAction {
  return action.actionId === HOLD_ACTION.id
    ? { combatantId, actionId: 'hold' }
    : { combatantId, actionId: action.actionId, direction: action.direction };
}

function schedule(
  combatant: Combatant,
  def: ActionDefinition,
  direction: Direction
): AcceptedAction {
  const stagger = def.staggerApplies ? combatant.stagger : 0;
  return {
    actionId: def.id,
    direction,
    target: def.kind === 'hold' ? { ...combatant.position } : getNeighbor(combatant.position, direction),
    speed: Math.round((def.baseSpeed + stagger) * 1000) / 1000,
  };
}

/** Off the Map today; impassable terrain later. */
function isEnterable(tile: Position, map: MapSize): boolean {
  return isWithinBounds(tile, map.width, map.height);
}

function accept(action: AcceptedAction): NormalizedAction {
  return { accepted: true, action };
}

function reject(reason: ActionRejectionReason): NormalizedAction {
  return { accepted: false, reason };
}
