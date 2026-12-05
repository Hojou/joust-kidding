export * from './types.js';
export * from './config/actions.js';
export * from './config/warrior.js';
export * from './engine/grid.js';
export * from './engine/resolution.js';

// CI failure probe: deliberately invalid, reverted in the next commit.
export const ciProbe: number = 'not a number';
