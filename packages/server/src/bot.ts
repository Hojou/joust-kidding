import {
  Combatant,
  Direction,
  getDirectionBetween,
  manhattanDistance,
  QueuedAction,
} from '@game/shared';
import { Random } from './random.js';

const DIRECTIONS: Direction[] = ['N', 'S', 'E', 'W'];

/**
 * The Sparring Bot's Lock-In. The room checks it like a player's, so an illegal choice
 * (e.g. a Step off the Map) leaves the bot Holding.
 */
export function decideBotAction(
  bot: Combatant,
  allCombatants: Record<string, Combatant>,
  random: Random
): QueuedAction {
  const enemies = Object.values(allCombatants).filter(
    (c) => c.isAlive && c.id !== bot.id
  );

  // Find closest enemy
  let [nearestEnemy] = enemies;
  if (!nearestEnemy) {
    return { combatantId: bot.id, actionId: 'hold' };
  }
  let minDistance = Infinity;
  for (const enemy of enemies) {
    const d = manhattanDistance(bot.position, enemy.position);
    if (d < minDistance) {
      minDistance = d;
      nearestEnemy = enemy;
    }
  }

  // If directly adjacent, mindgame between strike_fast, strike_heavy, and block
  const targetDir = getDirectionBetween(bot.position, nearestEnemy.position);
  if (targetDir) {
    const roll = random();
    if (roll < 0.40) {
      return { combatantId: bot.id, actionId: 'strike_fast', direction: targetDir };
    } else if (roll < 0.70) {
      return { combatantId: bot.id, actionId: 'strike_heavy', direction: targetDir };
    } else if (roll < 0.90) {
      return { combatantId: bot.id, actionId: 'block', direction: targetDir };
    }
    // 10% chance to step/reposition
  }

  // Otherwise step towards nearest enemy
  const dx = nearestEnemy.position.x - bot.position.x;
  const dy = nearestEnemy.position.y - bot.position.y;

  const validDirs: Direction[] = [];
  if (dx > 0) validDirs.push('E');
  if (dx < 0) validDirs.push('W');
  if (dy > 0) validDirs.push('S');
  if (dy < 0) validDirs.push('N');

  const candidates = validDirs.length > 0 ? validDirs : DIRECTIONS;
  const chosenDir = candidates[Math.floor(random() * candidates.length)] ?? 'N';

  return { combatantId: bot.id, actionId: 'step', direction: chosenDir };
}
