import { ActionDefinition, CharacterClassDefinition } from '../types.js';
import { ACTIONS } from './actions.js';
import { CLASSES } from './warrior.js';

/** The Actions and classes the rules read: which Actions exist, and which a class may take. */
export interface ActionCatalogue {
  actions: Readonly<Record<string, ActionDefinition>>;
  classes: Readonly<Record<string, CharacterClassDefinition>>;
}

/** The game's own Actions and classes. Tests may pass their own catalogue instead. */
export const CATALOGUE: ActionCatalogue = { actions: ACTIONS, classes: CLASSES };
