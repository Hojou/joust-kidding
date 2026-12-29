/** One Combat Cycle: 4 beats of the 120 BPM Soundtrack. The server resolves on this beat (ADR 0010). */
export const COMBAT_CYCLE_MS = 2000;

/** How long before the server resolves a Plan should arrive, to absorb network jitter (ADR 0010). */
export const SAFETY_MARGIN_MS = 60;

/**
 * A player's countdown, from when the message that starts it reaches them. That message
 * and their last Plan each take half an RTT, so the whole RTT comes off.
 */
export function planningCountdownMs(msUntilResolve: number, rttMs: number): number {
  return Math.max(0, Math.round(msUntilResolve - rttMs - SAFETY_MARGIN_MS));
}
