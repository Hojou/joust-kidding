import { CharacterClassDefinition } from '../types.js';

export const WARRIOR_CLASS: CharacterClassDefinition = {
  id: 'warrior',
  name: 'Warrior',
  description: 'A steadfast melee combatant with solid health, average Weight, and a direct sword strike.',
  maxHealth: 100,
  baseWeight: 2,
  availableActionIds: ['step', 'strike_fast', 'strike_heavy', 'block'],
};

export const CLASSES: Record<string, CharacterClassDefinition> = {
  [WARRIOR_CLASS.id]: WARRIOR_CLASS,
};
