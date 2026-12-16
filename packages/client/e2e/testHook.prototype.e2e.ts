// PROTOTYPE (#17), throwaway: one example of a browser test that drives the real HUD
// through data-testids and asserts on game state through window.__joust.
import { expect, test, type Page } from '@playwright/test';
import type { JoustTestState } from '../src/testHook.prototype.js';

/** A fresh copy of the client's state; `window.__joust` is only there in dev and test builds. */
function joust(page: Page): Promise<JoustTestState> {
  return page.evaluate(() => {
    if (!window.__joust) throw new Error('window.__joust is missing: not a dev or test build?');
    return window.__joust.state();
  });
}

/** Waits until `check` holds for the client's state, and returns that state. */
async function waitForJoust(
  page: Page,
  check: (s: JoustTestState) => boolean,
  message: string
): Promise<JoustTestState> {
  let last: JoustTestState | undefined;
  await expect
    .poll(async () => check((last = await joust(page))), { message, timeout: 15_000 })
    .toBe(true);
  return last!;
}

test('a Fast Strike on an adjacent Training Dummy shows HIT and takes its health', async ({ page }) => {
  await page.goto('/');

  // Joining alone starts a solo Round.
  const joined = await waitForJoust(
    page,
    (s) => s.connection === 'open' && s.selfId !== null,
    'connected and welcomed'
  );
  // The server has one room, so combatants from an earlier test may still be in it.
  const known = new Set(joined.combatants.map((c) => c.id));
  await page.getByTestId('add-dummy').click();
  const before = await waitForJoust(
    page,
    (s) => s.combatants.some((c) => c.kind === 'dummy' && !known.has(c.id)),
    'our Training Dummy joined'
  );
  const dummyId = before.combatants.find((c) => c.kind === 'dummy' && !known.has(c.id))!.id;

  // Start from the top of a Planning Phase so the whole countdown is ours.
  const planning = await waitForJoust(
    page,
    (s) => s.phase === 'planning' && s.combatCycle > before.combatCycle && !s.plan?.locked,
    'a fresh Planning Phase'
  );
  const self = planning.combatants.find((c) => c.isSelf)!;
  const dummy = planning.combatants.find((c) => c.id === dummyId)!;
  const dx = dummy.position.x - self.position.x;
  const dy = dummy.position.y - self.position.y;
  expect(Math.abs(dx) + Math.abs(dy), 'the dummy spawns beside us').toBe(1);
  const toward = dx === 1 ? 'E' : dx === -1 ? 'W' : dy === 1 ? 'S' : 'N';

  // Drive the real HUD: the dock slot, then the D-pad.
  await page.getByTestId('action-strike_fast').click();
  await page.getByTestId(`direction-${toward}`).click();

  const planned = await joust(page);
  expect(planned.plan).toMatchObject({ action: 'strike_fast', direction: toward, status: { kind: 'set' } });
  await expect(page.getByTestId('plan-status')).toContainText('✓');

  // Wait for that Combat Cycle's outcome to finish playing, then assert on state.
  const after = await waitForJoust(
    page,
    (s) => s.lastOutcome?.combatCycle === planning.combatCycle && !s.outcomePlaying,
    'the outcome of our Combat Cycle finished playing'
  );
  expect(after.lastOutcome?.callouts[0]).toMatchObject({ word: 'HIT', colour: 'green' });
  const hitDummy = after.combatants.find((c) => c.id === dummy.id)!;
  expect(hitDummy.health).toBeLessThan(hitDummy.maxHealth);

  // The HUD agrees with the state.
  await expect(page.getByTestId('outcome-callout').first()).toContainText('HIT');
  await expect(page.getByTestId(`roster-${dummy.id}`)).toContainText(`${hitDummy.health}/${hitDummy.maxHealth}`);
});
