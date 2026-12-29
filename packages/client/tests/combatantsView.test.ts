import type { Combatant } from '@game/shared';
import { describe, expect, it } from 'vitest';
import { CombatantsView } from '../src/combatantsView.js';

function warrior(id: string, overrides: Partial<Combatant> = {}): Combatant {
  return {
    id,
    name: id,
    classId: 'warrior',
    position: { x: 3, y: 3 },
    facing: 'N',
    health: 100,
    maxHealth: 100,
    weight: 2,
    isAlive: true,
    stagger: 0,
    ...overrides,
  };
}

/** `me` steps to (4,3) and is hit for 15; the outcome has just started to play. */
function playing() {
  const view = new CombatantsView();
  view.sync({ me: warrior('me'), foe: warrior('foe') });
  const after = { me: warrior('me', { position: { x: 4, y: 3 }, health: 85 }), foe: warrior('foe') };
  view.startOutcome(after);
  return { view, after };
}

describe('CombatantsView', () => {
  it('shows a state sync at once when no outcome plays', () => {
    const view = new CombatantsView();
    view.sync({ me: warrior('me', { health: 40 }) });

    expect(view.shown['me']?.health).toBe(40);
    expect(view.actual['me']?.health).toBe(40);
  });

  it('knows where the outcome leaves everyone while the screen still shows the start', () => {
    const { view } = playing();

    expect(view.actual['me']).toMatchObject({ position: { x: 4, y: 3 }, health: 85 });
    expect(view.shown['me']).toMatchObject({ position: { x: 3, y: 3 }, health: 100 });
  });

  it('changes health on screen when the blow lands, even if a state sync arrives first', () => {
    const { view, after } = playing();

    view.sync(after);
    expect(view.shown['me']).toMatchObject({ position: { x: 3, y: 3 }, health: 100 });

    view.showHealth('me', 85);
    expect(view.shown['me']?.health).toBe(85);
  });

  it('shows a defeat when the blow lands', () => {
    const view = new CombatantsView();
    view.sync({ me: warrior('me', { health: 10 }) });
    view.startOutcome({ me: warrior('me', { health: 0, isAlive: false }) });

    expect(view.shown['me']?.isAlive).toBe(true);
    view.showDefeat('me');
    expect(view.shown['me']).toMatchObject({ isAlive: false, health: 0 });
  });

  it('adds who joined and drops who left while an outcome plays', () => {
    const { view, after } = playing();
    view.sync({ me: after.me, late: warrior('late') });

    expect(Object.keys(view.shown)).toEqual(['me', 'late']);
    expect(view.shown['me']?.health).toBe(100);
  });

  it('shows the actual state once the outcome has played out', () => {
    const { view } = playing();
    view.settle();

    expect(view.isPlaying).toBe(false);
    expect(view.shown).toEqual(view.actual);
    // Separate copies: animations write to the one on screen.
    expect(view.shown['me']).not.toBe(view.actual['me']);
  });
});
