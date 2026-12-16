import { ActionDefinition } from '../types.js';

export const STEP_ACTION: ActionDefinition = {
  id: 'step',
  kind: 'step',
  name: 'Step',
  description: 'Move 1 tile in an orthogonal direction. Bounces off occupied tiles; the heaviest wins a contested empty tile.',
  windUpTime: 0.15,
  baseSpeed: 0.35,
  range: 1,
  damage: 0,
  staggerApplies: true,
  staggerByOutcome: { moved: 0, bounced: 0 },
};

export const FAST_STRIKE_ACTION: ActionDefinition = {
  id: 'strike_fast',
  kind: 'strike',
  name: 'Fast Strike',
  description: 'A swift jab (0.15s wind-up, 0.05s execute) that Counters slower attacks before they execute.',
  windUpTime: 0.15,
  baseSpeed: 0.20,
  range: 1,
  damage: 15,
  staggerApplies: true,
  staggerByOutcome: { hit: 0, blocked: 0.15, whiff: 0.15, countered: 0.15, clash: 0 },
};

export const HEAVY_STRIKE_ACTION: ActionDefinition = {
  id: 'strike_heavy',
  kind: 'strike',
  name: 'Heavy Strike',
  description: 'A devastating swing (0.35s wind-up, 0.15s execute) dealing 35 damage. Breaks through a Block, but a faster strike can Counter it.',
  windUpTime: 0.35,
  baseSpeed: 0.50,
  range: 1,
  damage: 35,
  breaksGuard: true,
  staggerApplies: true,
  // Never Blocked: it breaks the guard instead (Guard Break), which counts as a hit.
  staggerByOutcome: { hit: 0, whiff: 0.25, countered: 0.25, clash: 0 },
};

export const BLOCK_ACTION: ActionDefinition = {
  id: 'block',
  kind: 'reflex',
  name: 'Block',
  description: 'Raise your guard in faced direction (0.05s wind-up, 0.05s execute). Stops a frontal Fast Strike; a Heavy Strike breaks it.',
  windUpTime: 0.05,
  baseSpeed: 0.10,
  range: 0,
  damage: 0,
  staggerApplies: false,
  staggerByOutcome: { intercepted: 0, broken: 0.2, whiff: 0.2, countered: 0.2 },
};

/**
 * Standing still for a Combat Cycle. Legal for every living combatant without being in
 * its class's Action list, and what a missing or rejected Lock-In becomes. It has no
 * direction, so Facing doesn't change, and no outcome, so it leaves no Stagger.
 */
export const HOLD_ACTION: ActionDefinition = {
  id: 'hold',
  kind: 'hold',
  name: 'Hold',
  description: 'Stand still and keep your Facing.',
  windUpTime: 0,
  baseSpeed: 0,
  range: 0,
  damage: 0,
  staggerApplies: false,
  staggerByOutcome: {},
};

export const ACTIONS: Record<string, ActionDefinition> = {
  [HOLD_ACTION.id]: HOLD_ACTION,
  [STEP_ACTION.id]: STEP_ACTION,
  [FAST_STRIKE_ACTION.id]: FAST_STRIKE_ACTION,
  [HEAVY_STRIKE_ACTION.id]: HEAVY_STRIKE_ACTION,
  [BLOCK_ACTION.id]: BLOCK_ACTION,
};
