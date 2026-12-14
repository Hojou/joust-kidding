import type { ResolutionEvent, RoundResolutionResult } from '@game/shared';

/** The word an Outcome Callout shows (glossary). */
export type OutcomeCalloutWord =
  | 'HIT'
  | 'BLOCKED'
  | 'COUNTER'
  | 'COUNTERED'
  | 'WHIFF'
  | 'CLASH'
  | 'STAGGERED'
  | 'BOUNCE';

/** From the local player's point of view: green is good for them, red bad, grey neutral. */
export type OutcomeCalloutColour = 'green' | 'red' | 'grey';

/** How one of the local player's own exchanges turned out, e.g. `HIT 25` in green. */
export interface OutcomeCallout {
  word: OutcomeCalloutWord;
  colour: OutcomeCalloutColour;
  /** Damage dealt or taken in the exchange, if any. */
  damage?: number;
}

/** The most callouts one Combat Cycle shows. */
export const MAX_OUTCOME_CALLOUTS = 3;

function callout(
  word: OutcomeCalloutWord,
  colour: OutcomeCalloutColour,
  damage?: number
): OutcomeCallout {
  return damage === undefined ? { word, colour } : { word, colour, damage };
}

/**
 * The Outcome Callouts the local player sees for one Resolution Phase: one per exchange
 * that involves them (their own Action, or a strike on them), in Speed order, at most
 * `MAX_OUTCOME_CALLOUTS`. Exchanges between other fighters give none (#63).
 *
 * A Counter is one exchange: the faster strike's hit names it, and the Countered Action's
 * own event adds nothing. A hit is a Counter when its target's strike or Reflex was
 * Countered at a later Speed than the hit landed.
 */
export function outcomeCallouts(
  result: RoundResolutionResult,
  localPlayerId: string | null
): OutcomeCallout[] {
  if (!localPlayerId) return [];
  const me = localPlayerId;

  // Who was Countered, and at the Speed their Action would have triggered.
  // `block_disrupted` / `strike_disrupted` are renamed to Counter by #34.
  const counteredAt = new Map<string, number>();
  for (const e of result.events) {
    if (e.type === 'strike_disrupted' || e.type === 'block_disrupted') {
      counteredAt.set(e.actorId, e.speedTimestamp ?? 0);
    }
  }
  const isCounter = (e: ResolutionEvent): boolean => {
    const at = e.targetId === undefined ? undefined : counteredAt.get(e.targetId);
    return at !== undefined && (e.speedTimestamp ?? 0) < at;
  };

  const callouts: OutcomeCallout[] = [];
  for (const e of result.events) {
    const mine = e.actorId === me;
    const onMe = e.targetId === me;
    if (!mine && !onMe) continue;

    switch (e.type) {
      case 'strike_hit':
        if (isCounter(e)) {
          callouts.push(mine ? callout('COUNTER', 'green', e.damage) : callout('COUNTERED', 'red', e.damage));
        } else {
          callouts.push(callout('HIT', mine ? 'green' : 'red', e.damage));
        }
        break;
      case 'strike_guard_break':
        callouts.push(mine ? callout('HIT', 'green', e.damage) : callout('STAGGERED', 'red', e.damage));
        break;
      case 'strike_blocked':
        callouts.push(callout('BLOCKED', mine ? 'red' : 'green'));
        break;
      case 'strike_clash':
        callouts.push(callout('CLASH', 'grey'));
        break;
      case 'strike_miss':
      case 'block_whiff':
        if (mine) callouts.push(callout('WHIFF', 'grey'));
        break;
      case 'step_bounce':
        if (mine) callouts.push(callout('BOUNCE', 'grey'));
        break;
      // Countered Actions are named by the hit that Countered them; the rest carry no outcome.
      case 'strike_disrupted':
      case 'block_disrupted':
      case 'block_guard':
      case 'step_move':
      case 'combatant_defeat':
        break;
    }
  }
  return callouts.slice(0, MAX_OUTCOME_CALLOUTS);
}

/** The text an Outcome Callout shows, e.g. `HIT 25` or `BLOCKED`. */
export function outcomeCalloutText(c: OutcomeCallout): string {
  return c.damage === undefined ? c.word : `${c.word} ${c.damage}`;
}
