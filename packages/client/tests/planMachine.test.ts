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
    weight: 2,
    isAlive: true,
    stagger: 0,
    ...overrides,
  };
}

/** A Plan Machine in a world the test controls, planning Combat Cycle 1 unless told otherwise. */
function setup(self: Combatant = warrior(), start: PlanIntent | null = cycle(1)) {
  const world: PlanWorld = { self, mapSize: MAP, defeatShown: false };
  const plan = new PlanMachine(() => world);
  if (start) plan.handle(start);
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
const cycle = (cycleNumber: number): PlanIntent => ({ kind: 'cycle_start', cycleNumber });
const countdownEnds: PlanIntent = { kind: 'countdown_ended' };
const roundStops: PlanIntent = { kind: 'round_stopped' };

const lockIn = (actionId: string, direction?: Direction, cycleNumber = 1): ClientMessage => ({
  type: 'lock_in',
  cycleNumber,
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
    expect(run(cancel)).toEqual([{ type: 'cancel_action', cycleNumber: 1 }]);
    expect(run(key(act('strike_fast')))).toEqual([lockIn('strike_fast', 'N')]);
    expect(plan.view.direction).toBe('N');
  });

  it('clears the Plan on Cancel without sending it again', () => {
    const { plan, run } = setup();
    run(key(dir('E')), key(act('block')));

    expect(run(cancel)).toEqual([{ type: 'cancel_action', cycleNumber: 1 }]);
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

describe('PlanMachine while the outcome plays', () => {
  it('plans from where the outcome leaves the combatant, from the start of the cycle', () => {
    const { plan, world, run } = setup();
    run(key(dir('E')), up(dir('E')), countdownEnds);
    // The Step to (4,3) succeeded; on screen it is still under way.
    world.self = warrior({ position: { x: 4, y: 3 }, facing: 'E' });
    run(cycle(2));

    expect(run(hudAction('strike_fast'))).toEqual([lockIn('strike_fast', 'E', 2)]);
    expect(plan.view).toEqual({
      mode: 'planning',
      action: 'strike_fast',
      direction: 'E',
      status: { kind: 'set', summary: 'FAST STRIKE → E' },
      telegraph: {
        actionId: 'strike_fast',
        direction: 'E',
        from: { x: 4, y: 3 },
        target: { x: 5, y: 3 },
        windUp: 0.15,
      },
    });
  });

  it('checks a Plan against the position after the outcome', () => {
    const { plan, world, run } = setup(warrior({ position: { x: 1, y: 3 } }));
    world.self = warrior({ position: { x: 0, y: 3 }, facing: 'W' });
    run(cycle(2));

    expect(run(hudDirection('W'))).toEqual([]);
    expect(plan.view.status).toEqual({ kind: 'note', text: 'CANNOT STEP → W' });
  });

  it('takes no Plan from a defeated player, but says so only once the screen shows it', () => {
    const { plan, world, run } = setup();
    world.self = warrior({ isAlive: false, health: 0 });
    run(cycle(2));

    expect(run(hudAction('block'))).toEqual([]);
    expect(plan.view).toMatchObject({ mode: 'disabled', status: { kind: 'note' } });
    expect(plan.view.status).not.toHaveProperty('text');

    world.defeatShown = true;
    expect(plan.view.status).toEqual({ kind: 'note', text: 'DEFEATED' });
  });
});

describe('PlanMachine in the Locked Moment', () => {
  it('sends nothing and keeps the Plan on its way on the Map', () => {
    const { plan, run } = setup();
    run(key(dir('E')), up(dir('E')), countdownEnds);

    expect(plan.view).toMatchObject({
      mode: 'buffering',
      action: 'step',
      direction: undefined,
      status: { kind: 'note', text: 'LOCKED — QUEUE NEXT' },
      telegraph: { actionId: 'step', direction: 'E' },
    });

    expect(run(key(dir('S')), up(dir('S')))).toEqual([]);
    expect(plan.view).toMatchObject({
      action: 'step',
      direction: 'S',
      status: { kind: 'next', summary: 'STEP → S' },
      telegraph: { actionId: 'step', direction: 'E' },
    });
  });

  it('sends input from any device as the Plan of the next Combat Cycle when it starts', () => {
    const { run } = setup();
    run(countdownEnds);

    expect(
      run(key(dir('W')), up(dir('W')), hudAction('strike_fast'), hudDirection('N'), hudAction('block'))
    ).toEqual([]);
    expect(run(cycle(2))).toEqual([lockIn('block', 'N', 2)]);
  });

  it('fills a missing direction in from the Facing the outcome leaves', () => {
    const { world, run } = setup(warrior({ facing: 'N' }));
    run(countdownEnds, hudAction('strike_fast'));
    world.self = warrior({ facing: 'W' });

    expect(run(cycle(2))).toEqual([lockIn('strike_fast', 'W', 2)]);
  });

  it('does not send a next Plan that the outcome made illegal, and says why', () => {
    const { plan, world, run } = setup();
    run(countdownEnds, hudDirection('W'));
    world.self = warrior({ position: { x: 0, y: 3 } });

    expect(run(cycle(2))).toEqual([]);
    expect(plan.view.status).toEqual({ kind: 'note', text: 'CANNOT STEP → W' });
  });

  it('never sends cancel_action for a Cancel of the next Plan', () => {
    const { plan, run } = setup();
    run(countdownEnds, hudAction('block'));

    expect(run(cancel)).toEqual([]);
    expect(plan.view).toEqual({
      mode: 'buffering',
      action: 'step',
      direction: undefined,
      status: { kind: 'note', text: 'LOCKED — QUEUE NEXT' },
      telegraph: null,
    });
    expect(run(cycle(2))).toEqual([]);
  });

  it('repeats held keys into every new Combat Cycle', () => {
    const { run } = setup();
    run(key(dir('E')), countdownEnds);

    expect(run(cycle(2))).toEqual([lockIn('step', 'E', 2)]);
    run(countdownEnds, up(dir('E')));
    expect(run(cycle(3))).toEqual([]);
  });

  it('starts only while a Combat Cycle is running', () => {
    const { plan, run } = setup(warrior(), null);
    run(countdownEnds, cycle(1));

    expect(plan.view.mode).toBe('planning');
  });
});

describe('PlanMachine without a Plan to make', () => {
  it('ignores every input while defeated and says so', () => {
    const { plan, world, run } = setup(warrior({ isAlive: false, health: 0 }));
    world.defeatShown = true;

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
    const { plan, run } = setup(warrior(), null);
    expect(run(hudDirection('E'), cancel)).toEqual([]);

    run(cycle(1), hudAction('block'), roundStops);
    expect(plan.view).toEqual({
      mode: 'disabled',
      action: 'step',
      direction: undefined,
      status: { kind: 'note' },
      telegraph: null,
    });
    expect(run(cycle(1))).toEqual([]);
  });

  it('ignores input before the server says which combatant is ours', () => {
    const { world, run } = setup();
    world.self = undefined;
    expect(run(hudDirection('E'))).toEqual([]);
  });

  it('sends nothing between a restart and the first Combat Cycle, then repeats held keys', () => {
    const { run } = setup();
    run(roundStops);

    // Sent now, this would name a Combat Cycle of the old Round.
    expect(run(key(dir('E')))).toEqual([]);
    expect(run(cycle(1))).toEqual([lockIn('step', 'E')]);
  });

  it('drops the next Plan when the Round is over', () => {
    const { run } = setup();
    run(countdownEnds, hudAction('block'), roundStops);

    expect(run(cycle(1))).toEqual([]);
  });
});
