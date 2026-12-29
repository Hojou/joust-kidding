import { COMBAT_CYCLE_MS, CombatCycleResult, ServerMessage } from '@game/shared';
import { describe, expect, it } from 'vitest';
import { decideBotAction } from '../src/bot.js';
import { ManualClock } from '../src/clock.js';
import { seededRandom } from '../src/random.js';
import { GameRoom } from '../src/room.js';

const MAX_CYCLES = 100;

/**
 * Plays one Round on fake time: a player who joins and Plans like a client does, against
 * Sparring Bots, for at most MAX_CYCLES. The player Holds now and then: two Warriors who
 * always close in on each other Bounce off the tile between them forever.
 * Returns every Combat Cycle's outcome as the player received it.
 */
function playRound(seed: number, botCount: number) {
  const clock = new ManualClock();
  const random = seededRandom(seed);
  const room = new GameRoom('simulation', { clock, random });
  const outcomes: CombatCycleResult[] = [];

  const player = room.addPlayer(
    {
      readyState: 1,
      send(data) {
        const msg = JSON.parse(data) as ServerMessage;
        if ((msg.type === 'cycle_start' || msg.type === 'round_over') && msg.outcome) {
          outcomes.push(msg.outcome);
        }
      },
    },
    'Alice'
  );
  for (let i = 0; i < botCount; i++) room.addBot();
  room.startRound();

  while (room.phase === 'planning' && room.cycleNumber <= MAX_CYCLES) {
    const { combatants, cycleNumber } = room.getGameState();
    const self = combatants[player];
    if (self?.isAlive && random() >= 0.25) {
      room.handleLockIn(player, cycleNumber, decideBotAction(self, combatants, random));
    }
    clock.advance(COMBAT_CYCLE_MS);
  }
  return { phase: room.phase, elapsedMs: clock.now(), outcomes };
}

describe('simulated Rounds', () => {
  it('plays a whole Round on fake time, one outcome per Combat Cycle', () => {
    const round = playRound(1, 1);
    expect(round.phase).toBe('round_over');
    expect(round.elapsedMs).toBe(round.outcomes.length * COMBAT_CYCLE_MS);
  });

  it('plays the same Round from the same seed, and another from another seed', () => {
    const first = playRound(1, 3);
    expect(playRound(1, 3)).toEqual(first);
    expect(playRound(2, 3)).not.toEqual(first);
  });
});
