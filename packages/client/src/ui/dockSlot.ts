import type { ActionDefinition } from '@game/shared';

/**
 * The detail line under an Action's name on the dock, read from the Action data: its
 * Speed, and for a strike its damage and whether it breaks a Block. Players learn which
 * Actions are faster from here (#63).
 */
export function dockSlotDetail(action: ActionDefinition): string {
  const parts = [`Speed ${action.baseSpeed.toFixed(2)}s`];
  if (action.damage > 0) parts.push(`${action.damage} DMG`);
  if (action.breaksGuard) parts.push('Breaks Block');
  return parts.join(' • ');
}
