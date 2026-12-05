import { Combatant, Direction, QueuedAction } from '@game/shared';

const DIRECTIONS: Direction[] = ['N', 'S', 'E', 'W'];

export function decideBotAction(
  bot: Combatant,
  allCombatants: Record<string, Combatant>,
  _gridWidth: number,
  _gridHeight: number
): QueuedAction {
  // Find nearest alive enemy
  const enemies = Object.values(allCombatants).filter(
    (c) => c.isAlive && c.id !== bot.id
  );

  if (enemies.length === 0) {
    return { combatantId: bot.id, actionId: 'step', direction: 'STAY' };
  }

  // Find closest enemy
  let nearestEnemy = enemies[0];
  let minDistance = 999;
  for (const enemy of enemies) {
    const d =
      Math.abs(enemy.position.x - bot.position.x) +
      Math.abs(enemy.position.y - bot.position.y);
    if (d < minDistance) {
      minDistance = d;
      nearestEnemy = enemy;
    }
  }

  // If directly adjacent (distance === 1), mindgame between strike_fast, strike_heavy, and block
  if (minDistance === 1) {
    const dx = nearestEnemy.position.x - bot.position.x;
    const dy = nearestEnemy.position.y - bot.position.y;
    let targetDir: Direction = 'E';
    if (dx === 1) targetDir = 'E';
    else if (dx === -1) targetDir = 'W';
    else if (dy === 1) targetDir = 'S';
    else if (dy === -1) targetDir = 'N';

    const roll = Math.random();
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

  const chosenDir =
    validDirs.length > 0
      ? validDirs[Math.floor(Math.random() * validDirs.length)]
      : DIRECTIONS[Math.floor(Math.random() * DIRECTIONS.length)];

  return { combatantId: bot.id, actionId: 'step', direction: chosenDir };
}
