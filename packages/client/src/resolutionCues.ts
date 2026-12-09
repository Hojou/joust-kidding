import type {
  CombatBadgeType,
  Combatant,
  Direction,
  Position,
  ResolutionEvent,
  RoundResolutionResult,
} from '@game/shared';

/** One Combat Cycle: 4 beats of the 120 BPM Soundtrack (ADR 0010). Playback never runs past it. */
export const COMBAT_CYCLE_MS = 2000;

/** How long before a Step lands its slide starts. */
const STEP_LEAD_MS = 170;
/** How long after the last event playback lets animations finish before it settles. */
const SETTLE_AFTER_MS = 260;
/** The shortest playback, so even a quiet Combat Cycle shows its outcome for a moment. */
const MIN_PLAYBACK_MS = 600;

/** How a strike turned out, as the renderer plays it. */
export type StrikeOutcome = 'hit' | 'guard_break' | 'blocked' | 'clash' | 'whiff' | 'disrupted';

/**
 * One thing to show during a Resolution Phase, at `atMs` after the outcome arrives. Cues
 * sit on the Speed timeline (1s of Speed is 1000ms of playback), except Combat Badges and
 * turns, which show the moment the Combat Cycle starts (ADR 0010).
 */
export type ResolutionCue =
  | { kind: 'turn'; atMs: number; combatantId: string; facing: Direction }
  | { kind: 'move'; atMs: number; combatantId: string; to: Position; arriveAtMs: number }
  | { kind: 'bounce'; atMs: number; combatantId: string }
  | { kind: 'guard'; atMs: number; combatantId: string; tile?: Position }
  | { kind: 'guard_whiff'; atMs: number; combatantId: string }
  /** A Block knocked aside by a faster strike before it came up. */
  | { kind: 'guard_disrupted'; atMs: number; combatantId: string }
  | {
      kind: 'wind_up';
      atMs: number;
      combatantId: string;
      actionId: string;
      impactAtMs: number;
      disrupted: boolean;
    }
  | {
      kind: 'strike';
      atMs: number;
      combatantId: string;
      actionId: string;
      outcome: StrikeOutcome;
      targetId?: string;
      tile?: Position;
      damage?: number;
    }
  | { kind: 'badge'; atMs: number; badge: CombatBadgeType; tile: Position }
  | { kind: 'health'; atMs: number; combatantId: string; health: number }
  | { kind: 'defeat'; atMs: number; combatantId: string }
  | { kind: 'log'; atMs: number; message: string }
  /** Playback is over: show the authoritative result. Always the last cue. */
  | { kind: 'settle'; atMs: number };

type StrikeEventType = Extract<ResolutionEvent['type'], `strike_${string}`>;

const STRIKE_OUTCOMES: Record<StrikeEventType, StrikeOutcome> = {
  strike_hit: 'hit',
  strike_guard_break: 'guard_break',
  strike_blocked: 'blocked',
  strike_clash: 'clash',
  strike_miss: 'whiff',
  strike_disrupted: 'disrupted',
};

/** Same-time cues apply in this order, so a health change shows before its defeat. */
const KIND_ORDER: Record<ResolutionCue['kind'], number> = {
  turn: 0,
  badge: 1,
  wind_up: 2,
  log: 3,
  move: 4,
  bounce: 4,
  guard: 4,
  guard_whiff: 4,
  guard_disrupted: 4,
  strike: 4,
  health: 5,
  defeat: 6,
  settle: 7,
};

function clampToCycle(ms: number): number {
  return Math.min(COMBAT_CYCLE_MS, Math.max(0, ms));
}

/**
 * Turns one Resolution Phase result into the cues that play it, sorted by time.
 * `before` is every combatant as it stood when the Combat Cycle started.
 */
export function scheduleResolutionCues(
  result: RoundResolutionResult,
  before: Record<string, Combatant>
): ResolutionCue[] {
  const cues: ResolutionCue[] = [];
  let lastEventMs = 0;

  for (const [id, after] of Object.entries(result.updatedCombatants)) {
    const was = before[id];
    if (was && was.facing !== after.facing) {
      cues.push({ kind: 'turn', atMs: 0, combatantId: id, facing: after.facing });
    }
  }

  const disrupted = new Set(
    result.events.filter((e) => e.type === 'strike_disrupted').map((e) => e.actorId)
  );
  for (const scheduled of Object.values(result.scheduledActions ?? {})) {
    if (!scheduled.actionId.startsWith('strike')) continue;
    cues.push({
      kind: 'wind_up',
      atMs: 0,
      combatantId: scheduled.actorId,
      actionId: scheduled.actionId,
      impactAtMs: clampToCycle(scheduled.effectiveSpeed * 1000),
      disrupted: disrupted.has(scheduled.actorId),
    });
  }

  for (const event of result.events) {
    const atMs = clampToCycle((event.speedTimestamp ?? 0) * 1000);
    lastEventMs = Math.max(lastEventMs, atMs);
    const actorTile = before[event.actorId]?.position;

    if (event.badge) {
      const tile = event.type.startsWith('strike') ? (event.toPosition ?? actorTile) : actorTile;
      if (tile) cues.push({ kind: 'badge', atMs: 0, badge: event.badge, tile });
    }

    switch (event.type) {
      case 'strike_hit':
      case 'strike_guard_break':
      case 'strike_blocked':
      case 'strike_clash':
      case 'strike_miss':
      case 'strike_disrupted': {
        cues.push({ kind: 'log', atMs, message: event.message });
        const outcome = STRIKE_OUTCOMES[event.type];
        const actionId = event.actionId ?? result.scheduledActions?.[event.actorId]?.actionId;
        if (actionId) {
          cues.push({
            kind: 'strike',
            atMs,
            combatantId: event.actorId,
            actionId,
            outcome,
            targetId: event.targetId,
            tile: outcome === 'disrupted' ? actorTile : event.toPosition,
            damage: event.damage,
          });
        }
        if (event.targetId && event.targetHealthAfter !== undefined) {
          cues.push({
            kind: 'health',
            atMs,
            combatantId: event.targetId,
            health: event.targetHealthAfter,
          });
        }
        break;
      }
      case 'step_move': {
        if (!event.toPosition) break;
        const startMs = Math.max(0, atMs - STEP_LEAD_MS);
        cues.push({ kind: 'log', atMs: startMs, message: event.message });
        cues.push({
          kind: 'move',
          atMs: startMs,
          combatantId: event.actorId,
          to: event.toPosition,
          arriveAtMs: atMs,
        });
        break;
      }
      case 'step_bounce':
        cues.push({ kind: 'log', atMs, message: event.message });
        cues.push({ kind: 'bounce', atMs, combatantId: event.actorId });
        break;
      case 'block_guard':
        cues.push({ kind: 'log', atMs, message: event.message });
        cues.push({ kind: 'guard', atMs, combatantId: event.actorId, tile: event.toPosition });
        break;
      case 'block_whiff':
        cues.push({ kind: 'log', atMs, message: event.message });
        cues.push({ kind: 'guard_whiff', atMs, combatantId: event.actorId });
        break;
      case 'block_disrupted':
        cues.push({ kind: 'log', atMs, message: event.message });
        cues.push({ kind: 'guard_disrupted', atMs, combatantId: event.actorId });
        break;
      case 'combatant_defeat':
        cues.push({ kind: 'log', atMs, message: event.message });
        if (event.targetId) cues.push({ kind: 'defeat', atMs, combatantId: event.targetId });
        break;
    }
  }

  cues.push({
    kind: 'settle',
    atMs: clampToCycle(Math.max(lastEventMs + SETTLE_AFTER_MS, MIN_PLAYBACK_MS)),
  });

  // A stable sort keeps same-time cues of one kind in event order.
  return cues.sort((a, b) => a.atMs - b.atMs || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
}
