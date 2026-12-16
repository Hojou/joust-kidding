import { ACTIONS, Combatant, Direction, PhaseType, TimingConfig } from '@game/shared';
import { HeldKey, heldKeyFor, isCancelKey } from '../inputState.js';
import { OutcomeCallout, outcomeCalloutText } from '../outcomeCallouts.js';
import { requireElement } from './dom.js';
import { dockSlotDetail } from './dockSlot.js';

export interface HudCallbacks {
  onActionSelect: (actionId: string) => void;
  /** `undefined` is the centre button: no direction chosen (Hold, or the current Facing). */
  onDirectionSelect: (dir: Direction | undefined) => void;
  onCancel: () => void;
  /** A keyboard key went down; it repeats every Combat Cycle until `onKeyUp`. */
  onKeyDown: (key: HeldKey) => void;
  onKeyUp: (key: HeldKey) => void;
  /** The window lost focus, so every held key counts as released. */
  onKeysReleased: () => void;
  onAddBot: (isDummy?: boolean) => void;
  onRestart: () => void;
  onTogglePace: () => void;
}

/** Each D-pad button's element id and the direction it picks; the centre one picks none. */
const DIRECTION_BUTTONS: ReadonlyArray<readonly [string, Direction | undefined]> = [
  ['d-N', 'N'],
  ['d-S', 'S'],
  ['d-E', 'E'],
  ['d-W', 'W'],
  ['d-STAY', undefined],
];

export class HudManager {
  private cycleDisplay: HTMLElement;
  private timeDisplay: HTMLElement;
  private phaseDisplay: HTMLElement;
  private slotStep: HTMLElement;
  private slotStrikeFast: HTMLElement;
  private slotStrikeHeavy: HTMLElement;
  private slotBlock: HTMLElement;
  private slotCancel: HTMLElement;
  private committedBadge: HTMLElement;
  private outcomeCallouts: HTMLElement;
  private eventTicker: HTMLElement;
  private pacingBarFill: HTMLElement;
  private hudPing: HTMLElement;
  private btnPace: HTMLElement;
  private cycleTimerCard: HTMLElement;

  // Vitality & Danger HUD elements
  private playerVitalityCard: HTMLElement;
  private hudPlayerName: HTMLElement;
  private hudHpCurr: HTMLElement;
  private hudHpMax: HTMLElement;
  private hudHpNumber: HTMLElement;
  private hudHpFill: HTMLElement;
  private hudTacticalStatus: HTMLElement;
  private hudHitsRemaining: HTMLElement;
  private dangerVignette: HTMLElement;
  private criticalRetreatAlert: HTMLElement;
  private rosterList: HTMLElement;

  constructor(callbacks: HudCallbacks) {
    this.cycleDisplay = requireElement('cycle-display');
    this.timeDisplay = requireElement('time-display');
    this.phaseDisplay = requireElement('phase-display');
    this.committedBadge = requireElement('committed-badge');
    this.outcomeCallouts = requireElement('outcome-callouts');
    this.eventTicker = requireElement('event-ticker');
    this.pacingBarFill = requireElement('pacing-bar-fill');
    this.hudPing = requireElement('hud-ping');
    this.btnPace = requireElement('btn-pace');
    this.cycleTimerCard = requireElement('cycle-timer-card');

    // Action Slots
    this.slotStep = requireElement('slot-step');
    this.slotStrikeFast = requireElement('slot-strike-fast');
    this.slotStrikeHeavy = requireElement('slot-strike-heavy');
    this.slotBlock = requireElement('slot-block');
    this.slotCancel = requireElement('slot-cancel');
    for (const el of document.querySelectorAll<HTMLElement>('[data-action-speed]')) {
      const action = ACTIONS[el.dataset['actionSpeed'] ?? ''];
      if (action) el.textContent = dockSlotDetail(action);
    }

    // Health & Danger elements
    this.playerVitalityCard = requireElement('player-vitality-card');
    this.hudPlayerName = requireElement('hud-player-name');
    this.hudHpCurr = requireElement('hud-hp-curr');
    this.hudHpMax = requireElement('hud-hp-max');
    this.hudHpNumber = requireElement('hud-hp-number');
    this.hudHpFill = requireElement('hud-hp-fill');
    this.hudTacticalStatus = requireElement('hud-tactical-status');
    this.hudHitsRemaining = requireElement('hud-hits-remaining');
    this.dangerVignette = requireElement('danger-vignette');
    this.criticalRetreatAlert = requireElement('critical-retreat-alert');
    this.rosterList = requireElement('roster-list');

    // Action Slot clicks
    this.slotStep.addEventListener('click', () => {
      callbacks.onActionSelect('step');
    });
    this.slotStrikeFast.addEventListener('click', () => {
      callbacks.onActionSelect('strike_fast');
    });
    this.slotStrikeHeavy.addEventListener('click', () => {
      callbacks.onActionSelect('strike_heavy');
    });
    this.slotBlock.addEventListener('click', () => {
      callbacks.onActionSelect('block');
    });
    this.slotCancel.addEventListener('click', () => {
      callbacks.onCancel();
    });

    // Direction buttons
    for (const [buttonId, d] of DIRECTION_BUTTONS) {
      const btn = document.getElementById(buttonId);
      if (btn) {
        btn.addEventListener('click', () => {
          callbacks.onDirectionSelect(d);
        });
      }
    }

    // Top buttons
    this.btnPace.addEventListener('click', () => {
      callbacks.onTogglePace();
    });
    requireElement('btn-add-dummy').addEventListener('click', () => {
      callbacks.onAddBot(true);
    });
    requireElement('btn-add-bot').addEventListener('click', () => {
      callbacks.onAddBot(false);
    });
    requireElement('btn-restart').addEventListener('click', () => {
      callbacks.onRestart();
    });

    // Two-handed keyboard: WASD picks the direction, U/I/O the Action. Held keys repeat.
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isCancelKey(e.key)) {
        e.preventDefault();
        if (!e.repeat) callbacks.onCancel();
        return;
      }
      const key = heldKeyFor(e.key);
      if (key && !e.repeat) callbacks.onKeyDown(key);
    });
    window.addEventListener('keyup', (e) => {
      const key = heldKeyFor(e.key);
      if (key) callbacks.onKeyUp(key);
    });
    window.addEventListener('blur', () => {
      callbacks.onKeysReleased();
    });
  }

  public updatePing(rttMs: number) {
    const rounded = Math.max(0, Math.round(rttMs));
    this.hudPing.textContent = `• ${rounded}ms`;
    if (rounded <= 80) {
      this.hudPing.style.color = '#4ade80';
    } else if (rounded <= 180) {
      this.hudPing.style.color = '#fbbf24';
    } else {
      this.hudPing.style.color = '#f87171';
    }
  }

  public updateTimingConfig(config: TimingConfig) {
    const maxSec = (config.maxPlanningMs / 1000).toFixed(1);
    if (config.preset === 'blitz') {
      this.btnPace.textContent = `🔥 Pace: Blitz (${maxSec}s)`;
      this.btnPace.style.borderColor = '#f59e0b';
    } else {
      this.btnPace.textContent = `⚡ Pace: Normal (${maxSec}s)`;
      this.btnPace.style.borderColor = 'rgba(255, 255, 255, 0.15)';
    }
  }

  public updateCombatants(combatants: Record<string, Combatant>, myPlayerId: string | null) {
    const me = myPlayerId ? combatants[myPlayerId] : undefined;

    if (me) {
      const staggerText = me.stagger > 0 ? ` ⚠️ STAGGERED (+${me.stagger.toFixed(2)}s)` : '';
      this.hudPlayerName.textContent = `${me.name} (You)${staggerText}`;
      const hp = Math.max(0, me.health);
      this.hudHpCurr.textContent = `${hp}`;
      this.hudHpMax.textContent = `${me.maxHealth}`;

      const pct = Math.max(0, Math.min(100, (hp / me.maxHealth) * 100));
      this.hudHpFill.style.width = `${pct}%`;

      if (!me.isAlive || hp <= 0) {
        this.hudHpFill.className = 'vitality-bar-fill critical';
        this.hudHpNumber.className = 'vitality-hp-number critical';
        this.playerVitalityCard.className = 'player-vitality-card interactive danger';
        this.hudTacticalStatus.className = 'tactical-status-badge critical';
        this.hudTacticalStatus.textContent = '💀 DEFEATED';
        this.hudHitsRemaining.textContent = '0 HP';
        this.dangerVignette.classList.remove('active');
        this.criticalRetreatAlert.classList.remove('visible');
      } else if (hp <= 35) {
        this.hudHpFill.className = 'vitality-bar-fill critical';
        this.hudHpNumber.className = 'vitality-hp-number critical';
        this.playerVitalityCard.className = 'player-vitality-card interactive danger';
        this.hudTacticalStatus.className = 'tactical-status-badge critical';
        this.hudTacticalStatus.textContent = '🚨 CRITICAL! 1 HEAVY HIT FROM DEFEAT';
        this.hudHitsRemaining.textContent = `${hp} HP — RETREAT!`;
        this.dangerVignette.classList.add('active');
        this.criticalRetreatAlert.classList.add('visible');
      } else if (hp <= 65) {
        this.hudHpFill.className = 'vitality-bar-fill warning';
        this.hudHpNumber.className = 'vitality-hp-number warning';
        this.playerVitalityCard.className = 'player-vitality-card interactive';
        this.hudTacticalStatus.className = 'tactical-status-badge warning';
        this.hudTacticalStatus.textContent = '🟠 CAUTION! WATCH HEAVY STRIKES';
        this.hudHitsRemaining.textContent = `${hp} HP • Heavy: 35 / Fast: 15`;
        this.dangerVignette.classList.remove('active');
        this.criticalRetreatAlert.classList.remove('visible');
      } else {
        this.hudHpFill.className = 'vitality-bar-fill';
        this.hudHpNumber.className = 'vitality-hp-number';
        this.playerVitalityCard.className = 'player-vitality-card interactive';
        this.hudTacticalStatus.className = 'tactical-status-badge';
        this.hudTacticalStatus.textContent = `🟢 READY • ${hp} HP`;
        this.hudHitsRemaining.textContent = 'Heavy: 35 / Fast: 15';
        this.dangerVignette.classList.remove('active');
        this.criticalRetreatAlert.classList.remove('visible');
      }
    }

    this.updateRoster(combatants, myPlayerId);
  }

  private updateRoster(combatants: Record<string, Combatant>, myPlayerId: string | null) {
    this.rosterList.innerHTML = '';
    const list = Object.values(combatants);

    for (const c of list) {
      const isSelf = c.id === myPlayerId;
      const item = document.createElement('div');
      item.className = 'roster-item';
      item.dataset['testid'] = `roster-${c.id}`;

      const header = document.createElement('div');
      header.className = 'roster-item-header';

      const nameEl = document.createElement('span');
      nameEl.className = isSelf ? 'roster-item-name is-self' : 'roster-item-name';
      const staggerTag = c.stagger > 0 ? ' ⚠️' : '';
      nameEl.textContent = `${isSelf ? '★ You' : c.name}${staggerTag}${!c.isAlive ? ' (Dead)' : ''}`;

      const hpEl = document.createElement('span');
      hpEl.className = 'roster-item-hp';
      hpEl.textContent = `${Math.max(0, c.health)}/${c.maxHealth}`;

      header.appendChild(nameEl);
      header.appendChild(hpEl);
      item.appendChild(header);

      const track = document.createElement('div');
      track.className = 'roster-bar-track';

      const fill = document.createElement('div');
      const hpPct = Math.max(0, Math.min(100, (c.health / c.maxHealth) * 100));
      fill.style.width = `${hpPct}%`;

      if (!c.isAlive) {
        fill.className = 'roster-bar-fill dead';
      } else if (c.health <= 35) {
        fill.className = 'roster-bar-fill danger';
      } else if (!isSelf) {
        fill.className = 'roster-bar-fill enemy';
      } else {
        fill.className = 'roster-bar-fill';
      }

      track.appendChild(fill);
      item.appendChild(track);
      this.rosterList.appendChild(item);
    }
  }

  public setAction(actionId: string) {
    this.slotStep.classList.toggle('selected', actionId === 'step');
    this.slotStrikeFast.classList.toggle('selected', actionId === 'strike_fast');
    this.slotStrikeHeavy.classList.toggle('selected', actionId === 'strike_heavy');
    this.slotBlock.classList.toggle('selected', actionId === 'block');
  }

  public setDirection(dir: Direction | undefined) {
    for (const [buttonId, d] of DIRECTION_BUTTONS) {
      const btn = document.getElementById(buttonId);
      if (btn) {
        btn.classList.toggle('active', d === dir);
      }
    }
  }

  public updatePhase(phase: PhaseType, _timeRemaining: number, cycleNumber: number, combatantCount = 2) {
    const soloTag = combatantCount === 1 ? ' (Solo)' : '';
    this.cycleDisplay.textContent = `Cycle ${cycleNumber}${soloTag}`;

    if (phase === 'planning') {
      this.phaseDisplay.textContent = combatantCount === 1 ? 'SOLO PRACTICE (PLANNING)' : 'PLANNING PHASE';
      this.phaseDisplay.className = 'phase-tag';
      this.pacingBarFill.classList.remove('resolution');
      this.cycleTimerCard.classList.remove('resolution');
    } else if (phase === 'resolution') {
      this.phaseDisplay.textContent = combatantCount === 1 ? 'RESOLVING ACTION...' : 'RESOLVING COMBAT...';
      this.phaseDisplay.className = 'phase-tag resolution';
      this.pacingBarFill.classList.add('resolution');
      this.cycleTimerCard.classList.add('resolution');
    } else if (phase === 'round_over') {
      this.phaseDisplay.textContent = 'ROUND OVER';
      this.phaseDisplay.className = 'phase-tag resolution';
      this.pacingBarFill.classList.remove('resolution');
      this.cycleTimerCard.classList.add('resolution');
    } else {
      this.phaseDisplay.textContent = 'WAITING FOR PLAYERS';
      this.phaseDisplay.className = 'phase-tag';
      this.pacingBarFill.classList.remove('resolution');
      this.cycleTimerCard.classList.remove('resolution');
    }
  }

  public updateSmoothTimer(ratio: number, secondsRemaining: number) {
    this.pacingBarFill.style.width = `${Math.max(0, Math.min(100, ratio * 100))}%`;
    this.timeDisplay.textContent = `${Math.max(0, secondsRemaining).toFixed(1)}s`;
  }

  public setCommitted(committed: boolean, actionSummary?: string) {
    this.committedBadge.classList.remove('queued');
    if (committed && actionSummary) {
      this.committedBadge.textContent = `${actionSummary} ✓`;
      this.committedBadge.classList.add('active');
    } else {
      this.committedBadge.textContent = actionSummary || 'AIM WITH WASD / CLICK';
      this.committedBadge.classList.remove('active');
    }
  }

  public setQueued(actionSummary: string) {
    this.committedBadge.textContent = `NEXT: ${actionSummary}`;
    this.committedBadge.classList.remove('active');
    this.committedBadge.classList.add('queued');
  }

  /** Shows the local player's Outcome Callouts above the dock, replacing any shown before. */
  public showOutcomeCallouts(callouts: readonly OutcomeCallout[]) {
    this.outcomeCallouts.replaceChildren(
      ...callouts.map((c) => {
        const el = document.createElement('div');
        el.className = `outcome-callout ${c.colour}`;
        el.dataset['testid'] = 'outcome-callout';
        el.textContent = outcomeCalloutText(c);
        return el;
      })
    );
  }

  public logTicker(msg: string) {
    const el = document.createElement('div');
    el.className = 'ticker-msg';
    el.textContent = msg;
    this.eventTicker.prepend(el);

    if (this.eventTicker.children.length > 5 && this.eventTicker.lastChild) {
      this.eventTicker.removeChild(this.eventTicker.lastChild);
    }
  }
}
