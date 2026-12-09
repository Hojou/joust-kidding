import type { ClientMessage, Combatant, Direction, MapSize } from '@game/shared';
import { describe, expect, it } from 'vitest';
import type { HeldKey } from '../src/inputState.js';
import { PlanMachine } from '../src/planMachine.js';
import type { PlanIntent, PlanWorld } from '../src/planMachine.js';

const MAP: MapSize = { width: 7, height: 7 };

function warrior(overrides: Partial<Combatant> = {}): Combatant {
  return {
    id: 'me',
    name: 'Me',
    classId: 'warrior',
    position: { x: 3, y: 3 },
    facing: 'N',
    health: 100,
    maxHealth: 100,
    pushPower: 2,
    isAlive: true,
    stagger: 0,
    ...overrides,
  };
}

/** A Plan Machine in a world the test controls, in the Planning Phase unless told otherwise. */
function setup(self: Combatant = warrior(), phase: PlanIntent | null = { kind: 'phase', phase: 'planning' }) {
  const world: PlanWorld = { self, mapSize: MAP, outcomeShown: true };
  const plan = new PlanMachine(() => world);
  if (phase) plan.handle(phase);
  /** Sends intents in order and returns every message they sent. */
  const run = (...intents: PlanIntent[]): ClientMessage[] =>
    intents.flatMap((intent) => plan.handle(intent).send);
  return { plan, world, run };
}

const key = (k: HeldKey): PlanIntent => ({ kind: 'key_down', key: k });
const up = (k: HeldKey): PlanIntent => ({ kind: 'key_up', key: k });
const dir = (direction: Direction): HeldKey => ({ kind: 'direction', direction });
const act = (actionId: string): HeldKey => ({ kind: 'action', actionId });
const cancel: PlanIntent = { kind: 'cancel' };
const hudAction = (actionId: string): PlanIntent => ({ kind: 'action', actionId });
const hudDirection = (direction: Direction | undefined): PlanIntent => ({ kind: 'direction', direction });
const phase = (p: 'planning' | 'resolution' | 'round_over' | 'waiting'): PlanIntent => ({ kind: 'phase', phase: p });

const lockIn = (actionId: string, direction?: Direction): ClientMessage => ({
  type: 'lock_in',
  action:
    direction === undefined
      ? { combatantId: 'me', actionId: 'hold' }
      : { combatantId: 'me', actionId, direction },
});

describe('PlanMachine during the Planning Phase', () => {
  it('sends every Plan change as it happens and shows it on the HUD and the telegraph', () => {
    const { plan, run } = setup();

    expect(run(key(dir('E')))).toEqual([lockIn('step', 'E')]);
    expect(run(key(act('strike_heavy')))).toEqual([lockIn('strike_heavy', 'E')]);

    expect(plan.view).toEqual({
      mode: 'planning',
      action: 'strike_heavy',
      direction: 'E',
      status: { kind: 'set', summary: 'HEAVY STRIKE → E' },
      telegraph: {
        actionId: 'strike_heavy',
        direction: 'E',
        from: { x: 3, y: 3 },
        target: { x: 4, y: 3 },
        windUp: 0.35,
        next: false,
      },
    });
  });

  it('sends the same Plan from the keyboard and the HUD', () => {
    const keyboard = setup();
    const hud = setup();

    const fromKeys = keyboard.run(key(dir('W')), up(dir('W')), key(act('block')));
    const fromHud = hud.run(hudDirection('W'), hudAction('block'));

    expect(fromHud).toEqual(fromKeys);
    expect(hud.plan.view).toEqual(keyboard.plan.view);
  });

  it('fills a missing direction in from the server Facing', () => {
    const { plan, run } = setup(warrior({ facing: 'S' }));

    expect(run(hudAction('strike_fast'))).toEqual([lockIn('strike_fast', 'S')]);
    expect(plan.view.direction).toBe('S');
    expect(plan.view.status).toEqual({ kind: 'set', summary: 'FAST STRIKE → S' });
  });

  it('uses the server Facing for a Strike after Cancel, not the direction it last aimed', () => {
    const { plan, run } = setup(warrior({ facing: 'N' }));

    expect(run(key(dir('E')), up(dir('E')))).toEqual([lockIn('step', 'E')]);
    expect(run(cancel)).toEqual([{ type: 'cancel_action' }]);
    expect(run(key(act('strike_fast')))).toEqual([lockIn('strike_fast', 'N')]);
    expect(plan.view.direction).toBe('N');
  });

  it('clears the Plan on Cancel without sending it again', () => {
    const { plan, run } = setup();
    run(key(dir('E')), key(act('block')));

    expect(run(cancel)).toEqual([{ type: 'cancel_action' }]);
    expect(plan.view).toEqual({
      mode: 'planning',
      action: 'step',
      direction: undefined,
      status: { kind: 'note' },
      telegraph: null,
    });
  });

  it('cancels the same way from the HUD and the keyboard', () => {
    const keyboard = setup();
    const hud = setup();
    keyboard.run(key(dir('E')));
    hud.run(hudDirection('E'));

    expect(hud.run(cancel)).toEqual(keyboard.run(cancel));
    expect(hud.plan.view).toEqual(keyboard.plan.view);
  });

  it('never sends an illegal choice: the previous Plan stands and the HUD says why', () => {
    const { plan, run } = setup(warrior({ position: { x: 3, y: 0 } }));
    run(hudAction('block'), hudDirection('E'));

    expect(run(hudDirection('N'), hudAction('step'))).toEqual([lockIn('block', 'N')]);
    expect(plan.view.status).toEqual({
      kind: 'note',
      text: 'CANNOT STEP → N · BLOCK → N STANDS',
    });
    expect(plan.view.telegraph).toBeNull();
  });

  it('says why an illegal choice is not sent when there is no previous Plan', () => {
    const { plan, run } = setup(warrior({ position: { x: 3, y: 0 } }));

    expect(run(hudDirection('N'))).toEqual([]);
    expect(plan.view.status).toEqual({ kind: 'note', text: 'CANNOT STEP → N' });
  });

  it('sends Hold for the centre D-pad button', () => {
    const { plan, run } = setup();

    expect(run(hudDirection(undefined))).toEqual([lockIn('hold')]);
    expect(plan.view.status).toEqual({ kind: 'set', summary: 'HOLD' });
    expect(plan.view.telegraph).toBeNull();
  });
});

describe('PlanMachine after the countdown ends', () => {
  it('sends nothing during the Locked Moment and keeps the Plan on its way on the board', () => {
    const { plan, run } = setup();
    run(key(dir('E')), up(dir('E')), { kind: 'countdown_ended' });

    expect(plan.view).toMatchObject({
      mode: 'buffering',
      action: 'step',
      direction: undefined,
      status: { kind: 'note', text: 'LOCKED — QUEUE NEXT' },
      telegraph: { actionId: 'step', direction: 'E', next: false },
    });

    expect(run(key(dir('S')), up(dir('S')))).toEqual([]);
    expect(plan.view).toMatchObject({
      action: 'step',
      direction: 'S',
      status: { kind: 'next', summary: 'STEP → S' },
    });
  });

  it('ignores the countdown outside the Planning Phase', () => {
    const { plan, run } = setup(warrior(), null);
    run({ kind: 'countdown_ended' }, { kind: 'state_sync', phase: 'planning' });

    expect(plan.view.mode).toBe('planning');
  });
});

describe('PlanMachine during the Resolution Phase', () => {
  it('sends nothing from any device and sends the next Plan when the Planning Phase starts', () => {
    const { run } = setup();
    run(phase('resolution'));

    expect(
      run(key(dir('W')), up(dir('W')), hudAction('strike_fast'), hudDirection('N'), cancel)
    ).toEqual([]);
    expect(run(hudAction('block'))).toEqual([]);
    expect(run(phase('planning'))).toEqual([lockIn('block', 'N')]);
  });

  it('never sends cancel_action for a Cancel of the next Plan', () => {
    const { plan, run } = setup();
    run(phase('resolution'), hudAction('block'));

    expect(run(cancel)).toEqual([]);
    expect(plan.view).toEqual({
      mode: 'buffering',
      action: 'step',
      direction: undefined,
      status: { kind: 'note', text: 'RESOLVING — QUEUE NEXT' },
      telegraph: null,
    });
    expect(run(phase('planning'))).toEqual([]);
  });

  it('shows the next Plan as chosen while the outcome still plays', () => {
    const { plan, world, run } = setup();
    world.outcomeShown = false;
    run(phase('resolution'), hudAction('strike_fast'));

    expect(plan.view).toEqual({
      mode: 'buffering',
      action: 'strike_fast',
      direction: undefined,
      status: { kind: 'next', summary: 'FAST STRIKE' },
      telegraph: null,
    });
  });

  it('previews the next Plan from where the outcome leaves the combatant', () => {
    const { plan, world, run } = setup();
    run(phase('resolution'), hudAction('strike_fast'));
    world.self = warrior({ position: { x: 1, y: 1 }, facing: 'W' });

    expect(plan.view).toEqual({
      mode: 'buffering',
      action: 'strike_fast',
      direction: 'W',
      status: { kind: 'next', summary: 'FAST STRIKE → W' },
      telegraph: {
        actionId: 'strike_fast',
        direction: 'W',
        from: { x: 1, y: 1 },
        target: { x: 0, y: 1 },
        windUp: 0.15,
        next: true,
      },
    });
    expect(run(phase('planning'))).toEqual([lockIn('strike_fast', 'W')]);
  });

  it('says why a next Plan cannot be played from where the outcome leaves the combatant', () => {
    const { plan, world, run } = setup();
    run(phase('resolution'), hudDirection('W'));
    world.self = warrior({ position: { x: 0, y: 3 } });

    expect(plan.view.status).toEqual({ kind: 'note', text: 'CANNOT STEP → W' });
    expect(plan.view.telegraph).toBeNull();
    expect(run(phase('planning'))).toEqual([]);
  });

  it('repeats held keys into every new Planning Phase', () => {
    const { run } = setup();
    run(key(dir('E')), phase('resolution'));

    expect(run(phase('planning'))).toEqual([lockIn('step', 'E')]);
    run(phase('resolution'), up(dir('E')));
    expect(run(phase('planning'))).toEqual([]);
  });
});

describe('PlanMachine without a Plan to make', () => {
  it('ignores every input while defeated and says so', () => {
    const { plan, run } = setup(warrior({ isAlive: false, health: 0 }));

    expect(run(key(dir('E')), hudAction('block'), cancel)).toEqual([]);
    expect(plan.view).toEqual({
      mode: 'disabled',
      action: 'step',
      direction: undefined,
      status: { kind: 'note', text: 'DEFEATED' },
      telegraph: null,
    });
  });

  it('ignores every input before the Round starts and clears the Plan when it ends', () => {
    const { plan, run } = setup(warrior(), phase('waiting'));
    expect(run(hudDirection('E'), cancel)).toEqual([]);

    run(phase('planning'), hudAction('block'), phase('round_over'));
    expect(plan.view).toEqual({
      mode: 'disabled',
      action: 'step',
      direction: undefined,
      status: { kind: 'note' },
      telegraph: null,
    });
    expect(run(phase('planning'))).toEqual([]);
  });

  it('ignores input before the server says which combatant is ours', () => {
    const { world, run } = setup();
    world.self = undefined;
    expect(run(hudDirection('E'))).toEqual([]);
  });

  it('drops the next Plan when a state sync says the Round is over', () => {
    const { run } = setup();
    run(phase('resolution'), hudAction('block'), { kind: 'state_sync', phase: 'round_over' });

    expect(run(phase('planning'))).toEqual([]);
  });

  it('starts taking input when a state sync says a Planning Phase is on', () => {
    const { plan, run } = setup(warrior(), null);
    run({ kind: 'state_sync', phase: 'planning' });

    expect(plan.view.mode).toBe('planning');
    expect(run(hudDirection('E'))).toEqual([lockIn('step', 'E')]);
  });
});
