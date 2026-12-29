import type { Combatant } from '@game/shared';

type Combatants = Record<string, Combatant>;

/**
 * Two views of the combatants. The server sends an outcome at the start of the Combat
 * Cycle, and players plan from where it leaves them (`actual`) while it still plays out on
 * screen (`shown`). Keeping them apart is what lets a health bar wait for its blow.
 */
export class CombatantsView {
  private latest: Combatants = {};
  private onScreen: Combatants = {};
  private playing = false;

  /** As the server last sent them: what a Plan starts from. */
  public get actual(): Readonly<Combatants> {
    return this.latest;
  }

  /** As the screen shows them: behind `actual` while an outcome plays. */
  public get shown(): Readonly<Combatants> {
    return this.onScreen;
  }

  public get isPlaying(): boolean {
    return this.playing;
  }

  /** A `state_sync`. While an outcome plays, only who is there changes on screen. */
  public sync(combatants: Combatants): void {
    this.latest = structuredClone(combatants);
    if (!this.playing) {
      this.onScreen = structuredClone(combatants);
      return;
    }
    this.onScreen = Object.fromEntries(
      Object.entries(combatants).map(([id, c]) => [id, this.onScreen[id] ?? structuredClone(c)])
    );
  }

  /** An outcome arrived and starts to play; the screen catches up as its blows land. */
  public startOutcome(updated: Combatants): void {
    this.latest = structuredClone(updated);
    this.playing = true;
  }

  /** The outcome has played out: the screen shows the actual state. */
  public settle(): void {
    this.playing = false;
    this.onScreen = structuredClone(this.latest);
  }

  public showHealth(id: string, health: number): void {
    const c = this.onScreen[id];
    if (c) c.health = health;
  }

  public showDefeat(id: string): void {
    const c = this.onScreen[id];
    if (!c) return;
    c.health = 0;
    c.isAlive = false;
  }
}
