import { ActionDefinition } from '../types.js';

export const HOLD_ACTION: ActionDefinition = {
  id: 'hold',
  name: 'Hold',
  description: 'Stand still and keep your Facing. What you do when nothing else is locked in. Every class can Hold.',
  windUpTime: 0,
  executeTime: 0,
  baseSpeed: 0,
  range: 0,
  targetType: 'self',
  damage: 0,
};

export const STEP_ACTION: ActionDefinition = {
  id: 'step',
  name: 'Step',
  description: 'Move 1 tile in an orthogonal direction. Contesting a tile triggers a Sumo push or bounce.',
  windUpTime: 0.15,
  executeTime: 0.20,
  baseSpeed: 0.35,
  range: 1,
  targetType: 'direction',
  damage: 0,
  bonusOnSuccess: 0,
  penaltyOnFail: 0,
};

export const FAST_STRIKE_ACTION: ActionDefinition = {
  id: 'strike_fast',
  name: 'Fast Strike',
  description: 'A swift jab (0.15s wind-up, 0.05s execute) that disrupts slower attacks before they execute.',
  windUpTime: 0.15,
  executeTime: 0.05,
  baseSpeed: 0.20,
  range: 1,
  targetType: 'direction',
  damage: 15,
  bonusOnSuccess: 0.05,
  penaltyOnFail: 0.15,
};

export const HEAVY_STRIKE_ACTION: ActionDefinition = {
  id: 'strike_heavy',
  name: 'Heavy Strike',
  description: 'A devastating swing (0.35s wind-up, 0.15s execute) dealing 35 damage, but vulnerable to disruption.',
  windUpTime: 0.35,
  executeTime: 0.15,
  baseSpeed: 0.50,
  range: 1,
  targetType: 'direction',
  damage: 35,
  bonusOnSuccess: 0.10,
  penaltyOnFail: 0.25,
};

export const BLOCK_ACTION: ActionDefinition = {
  id: 'block',
  name: 'Block',
  description: 'Raise your guard in faced direction (0.05s wind-up, 0.05s execute). Negates frontal attacks and grants Advantage.',
  windUpTime: 0.05,
  executeTime: 0.05,
  baseSpeed: 0.10,
  range: 0,
  targetType: 'direction',
  damage: 0,
  isReflex: true,
  bonusOnSuccess: 0.15,
  penaltyOnFail: 0.20,
};

export const ACTIONS: Record<string, ActionDefinition> = {
  [HOLD_ACTION.id]: HOLD_ACTION,
  [STEP_ACTION.id]: STEP_ACTION,
  [FAST_STRIKE_ACTION.id]: FAST_STRIKE_ACTION,
  [HEAVY_STRIKE_ACTION.id]: HEAVY_STRIKE_ACTION,
  [BLOCK_ACTION.id]: BLOCK_ACTION,
};
