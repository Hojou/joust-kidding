import { ACTIONS, BLOCK_ACTION, FAST_STRIKE_ACTION } from '../src/config/actions.js';
import { ActionCatalogue } from '../src/config/catalogue.js';
import { WARRIOR_CLASS } from '../src/config/warrior.js';
import { ActionDefinition } from '../src/types.js';

// Test-only Actions for timeline rules today's Actions can't reach (Block is the fastest
// Action). Warriors may take them, next to their usual Actions, through `TEST_CATALOGUE`.

/** A strike faster than Block. */
export const JAB: ActionDefinition = {
  ...FAST_STRIKE_ACTION,
  id: 'jab',
  name: 'Jab',
  baseSpeed: 0.05,
  windUpTime: 0.05,
};

/** A Reflex slower than Fast Strike. */
export const SLOW_GUARD: ActionDefinition = {
  ...BLOCK_ACTION,
  id: 'slow_guard',
  name: 'Slow Guard',
  baseSpeed: 0.3,
};

/** A Reflex at exactly Fast Strike's Speed, under an id that isn't "block". */
export const PARRY: ActionDefinition = {
  ...BLOCK_ACTION,
  id: 'parry',
  name: 'Parry',
  baseSpeed: FAST_STRIKE_ACTION.baseSpeed,
};

const TEST_ACTIONS = [JAB, SLOW_GUARD, PARRY];

export const TEST_CATALOGUE: ActionCatalogue = {
  actions: { ...ACTIONS, ...Object.fromEntries(TEST_ACTIONS.map((a) => [a.id, a])) },
  classes: {
    [WARRIOR_CLASS.id]: {
      ...WARRIOR_CLASS,
      availableActionIds: [...WARRIOR_CLASS.availableActionIds, ...TEST_ACTIONS.map((a) => a.id)],
    },
  },
};
