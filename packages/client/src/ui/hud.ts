import { Combatant, Direction, HOLD_ACTION, PhaseType } from '@game/shared';
import { requireElement } from './dom.js';

const DIRECTIONS: Direction[] = ['N', 'S', 'E', 'W'];

export interface HudCallbacks {
  onActionSelect: (actionId: string) => void;
  onDirectionSelect: (dir: Direction) => void;
  onCancel: () => void;
  onAddBot: (isDummy?: boolean) => void;
  onRestart: () => void;
}

export class HudManager {
  private turnDisplay: HTMLElement;
  private timeDisplay: HTMLElement;
  private phaseDisplay: HTMLElement;
  private slotStep: HTMLElement;
  private slotStrikeFast: HTMLElement;
  private slotStrikeHeavy: HTMLElement;
  private slotBlock: HTMLElement;
  private slotCancel: HTMLElement;
  private committedBadge: HTMLElement;
  private eventTicker: HTMLElement;
  private pacingBarFill: HTMLElement;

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

  public selectedAction = HOLD_ACTION.id;
  public selectedDirection: Direction | undefined = undefined;
  private rejectedFlashTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(callbacks: HudCallbacks) {
    this.turnDisplay = requireElement('turn-display');
    this.timeDisplay = requireElement('time-display');
    this.phaseDisplay = requireElement('phase-display');
    this.committedBadge = requireElement('committed-badge');
    this.eventTicker = requireElement('event-ticker');
    this.pacingBarFill = requireElement('pacing-bar-fill');

    // Action Slots
    this.slotStep = requireElement('slot-step');
    this.slotStrikeFast = requireElement('slot-strike-fast');
    this.slotStrikeHeavy = requireElement('slot-strike-heavy');
    this.slotBlock = requireElement('slot-block');
    this.slotCancel = requireElement('slot-cancel');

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
      this.setAction('step');
      callbacks.onActionSelect('step');
    });
    this.slotStrikeFast.addEventListener('click', () => {
      this.setAction('strike_fast');
      callbacks.onActionSelect('strike_fast');
    });
    this.slotStrikeHeavy.addEventListener('click', () => {
      this.setAction('strike_heavy');
      callbacks.onActionSelect('strike_heavy');
    });
    this.slotBlock.addEventListener('click', () => {
      this.setAction('block');
      callbacks.onActionSelect('block');
    });
    this.slotCancel.addEventListener('click', () => {
      this.resetSelection();
      callbacks.onCancel();
    });

    // Direction buttons; the centre one Holds
    requireElement('d-hold').addEventListener('click', () => {
      this.resetSelection();
      callbacks.onCancel();
    });
    for (const d of DIRECTIONS) {
      const btn = document.getElementById(`d-${d}`);
      if (btn) {
        btn.addEventListener('click', () => {
          this.setDirection(d);
          callbacks.onDirectionSelect(d);
        });
      }
    }

    // Top buttons
    document.getElementById('btn-add-dummy')?.addEventListener('click', () => {
      callbacks.onAddBot(true);
    });
    document.getElementById('btn-add-bot')?.addEventListener('click', () => {
      callbacks.onAddBot(false);
    });
    requireElement('btn-restart').addEventListener('click', () => {
      callbacks.onRestart();
    });

    // Two-Handed Keyboard Shortcuts
    // Left Hand: WASD / Arrow Keys (Direction & Facing)
    // Right Hand: J/K/L or U/I/O or 1/2/3 (Action Modifiers)
    // Cancel: Space / P / Escape
    window.addEventListener('keydown', (e) => {
      const key = e.key.toLowerCase();

      // Directions (Left hand)
      if (e.key === 'ArrowUp' || key === 'w') {
        this.setDirection('N');
        callbacks.onDirectionSelect('N');
      } else if (e.key === 'ArrowDown' || key === 's') {
        this.setDirection('S');
        callbacks.onDirectionSelect('S');
      } else if (e.key === 'ArrowLeft' || key === 'a') {
        this.setDirection('W');
        callbacks.onDirectionSelect('W');
      } else if (e.key === 'ArrowRight' || key === 'd') {
        this.setDirection('E');
        callbacks.onDirectionSelect('E');
      }

      // Actions (Right hand home-row)
      else if (key === 'j' || key === 'u' || e.key === '1') {
        this.setAction('strike_fast');
        callbacks.onActionSelect('strike_fast');
      } else if (key === 'k' || key === 'i' || e.key === '2') {
        this.setAction('strike_heavy');
        callbacks.onActionSelect('strike_heavy');
      } else if (key === 'l' || key === 'o' || e.key === '3') {
        this.setAction('block');
        callbacks.onActionSelect('block');
      }

      // Cancel
      else if (e.key === ' ' || key === 'p' || e.key === 'Escape') {
        e.preventDefault();
        this.resetSelection();
        callbacks.onCancel();
      }
    });
  }

  public resetSelection() {
    this.setAction(HOLD_ACTION.id);
    this.setDirection(undefined);
  }

  public updateCombatants(combatants: Record<string, Combatant>, myPlayerId: string | null) {
    const me = myPlayerId ? combatants[myPlayerId] : null;

    if (me) {
      const advantageText = me.hasAdvantage ? ' ✨ ADVANTAGE (-0.10s)' : me.isStaggered ? ' ⚠️ STAGGERED (+0.20s)' : '';
      this.hudPlayerName.textContent = `${me.name} (You)${advantageText}`;
      this.hudHpCurr.textContent = `${Math.max(0, me.health)}`;
      this.hudHpMax.textContent = `${me.maxHealth}`;

      const pct = Math.max(0, Math.min(100, (me.health / me.maxHealth) * 100));
      this.hudHpFill.style.width = `${pct}%`;

      const strikesLeft = Math.ceil(Math.max(0, me.health) / 25);

      if (!me.isAlive || me.health <= 0) {
        this.hudHpFill.className = 'vitality-bar-fill critical';
        this.hudHpNumber.className = 'vitality-hp-number critical';
        this.playerVitalityCard.className = 'player-vitality-card interactive danger';
        this.hudTacticalStatus.className = 'tactical-status-badge critical';
        this.hudTacticalStatus.textContent = '💀 DEFEATED';
        this.hudHitsRemaining.textContent = '0 Strikes Left';
        this.dangerVignette.classList.remove('active');
        this.criticalRetreatAlert.classList.remove('visible');
      } else if (strikesLeft <= 1) {
        this.hudHpFill.className = 'vitality-bar-fill critical';
        this.hudHpNumber.className = 'vitality-hp-number critical';
        this.playerVitalityCard.className = 'player-vitality-card interactive danger';
        this.hudTacticalStatus.className = 'tactical-status-badge critical';
        this.hudTacticalStatus.textContent = '🚨 CRITICAL! 1 HIT FROM DEFEAT';
        this.hudHitsRemaining.textContent = '1 Strike Left — RETREAT!';
        this.dangerVignette.classList.add('active');
        this.criticalRetreatAlert.classList.add('visible');
      } else if (strikesLeft === 2) {
        this.hudHpFill.className = 'vitality-bar-fill warning';
        this.hudHpNumber.className = 'vitality-hp-number warning';
        this.playerVitalityCard.className = 'player-vitality-card interactive';
        this.hudTacticalStatus.className = 'tactical-status-badge warning';
        this.hudTacticalStatus.textContent = '🟠 CAUTION! 2 HITS REMAINING';
        this.hudHitsRemaining.textContent = '2 Strikes Left — Watch Spacing';
        this.dangerVignette.classList.remove('active');
        this.criticalRetreatAlert.classList.remove('visible');
      } else {
        this.hudHpFill.className = 'vitality-bar-fill';
        this.hudHpNumber.className = 'vitality-hp-number';
        this.playerVitalityCard.className = 'player-vitality-card interactive';
        this.hudTacticalStatus.className = 'tactical-status-badge';
        this.hudTacticalStatus.textContent = '🟢 READY • 4 HITS TO DEFEAT';
        this.hudHitsRemaining.textContent = '4 Strikes Left';
        this.dangerVignette.classList.remove('active');
        this.criticalRetreatAlert.classList.remove('visible');
      }
    }

    // Update arena combatants roster
    this.updateRoster(combatants, myPlayerId);
  }

  private updateRoster(combatants: Record<string, Combatant>, myPlayerId: string | null) {
    this.rosterList.innerHTML = '';
    const list = Object.values(combatants);

    for (const c of list) {
      const isSelf = c.id === myPlayerId;
      const item = document.createElement('div');
      item.className = 'roster-item';

      const header = document.createElement('div');
      header.className = 'roster-item-header';

      const nameEl = document.createElement('span');
      nameEl.className = isSelf ? 'roster-item-name is-self' : 'roster-item-name';
      const auraTag = c.hasAdvantage ? ' ✨' : c.isStaggered ? ' ⚠️' : '';
      nameEl.textContent = `${isSelf ? '★ You' : c.name}${auraTag}${!c.isAlive ? ' (Dead)' : ''}`;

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
      } else if (c.health <= 25) {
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
    this.selectedAction = actionId;
    this.slotStep.classList.toggle('selected', actionId === 'step');
    this.slotStrikeFast.classList.toggle('selected', actionId === 'strike_fast');
    this.slotStrikeHeavy.classList.toggle('selected', actionId === 'strike_heavy');
    this.slotBlock.classList.toggle('selected', actionId === 'block');
  }

  /** Highlights the staged direction; undefined highlights the centre Hold button. */
  public setDirection(dir: Direction | undefined) {
    this.selectedDirection = dir;
    for (const d of DIRECTIONS) {
      const btn = document.getElementById(`d-${d}`);
      if (btn) {
        btn.classList.toggle('active', d === dir);
      }
    }
    document.getElementById('d-hold')?.classList.toggle('active', dir === undefined);
  }

  public updatePhase(phase: PhaseType, _timeRemaining: number, turnNumber: number, combatantCount = 2) {
    const soloTag = combatantCount === 1 ? ' (Solo)' : '';
    this.turnDisplay.textContent = `Turn ${turnNumber}${soloTag}`;

    if (phase === 'planning') {
      this.phaseDisplay.textContent = combatantCount === 1 ? 'SOLO PRACTICE (PLANNING)' : 'PLANNING PHASE';
      this.phaseDisplay.className = 'phase-tag';
      this.pacingBarFill.classList.remove('resolution');
    } else if (phase === 'resolution') {
      this.phaseDisplay.textContent = combatantCount === 1 ? 'RESOLVING ACTION...' : 'RESOLVING COMBAT...';
      this.phaseDisplay.className = 'phase-tag resolution';
      this.pacingBarFill.classList.add('resolution');
    } else if (phase === 'round_over') {
      this.phaseDisplay.textContent = 'ROUND OVER';
      this.phaseDisplay.className = 'phase-tag resolution';
    } else {
      this.phaseDisplay.textContent = 'WAITING FOR PLAYERS';
      this.phaseDisplay.className = 'phase-tag';
    }
  }

  public updateSmoothTimer(ratio: number, secondsRemaining: number) {
    this.pacingBarFill.style.width = `${Math.max(0, Math.min(100, ratio * 100))}%`;
    this.timeDisplay.textContent = `${Math.max(0, secondsRemaining).toFixed(1)}s`;
  }

  public setCommitted(committed: boolean, actionSummary?: string) {
    if (committed && actionSummary) {
      this.committedBadge.textContent = `${actionSummary} ✓`;
      this.committedBadge.classList.add('active');
    } else {
      this.committedBadge.textContent = 'AIM WITH WASD / CLICK';
      this.committedBadge.classList.remove('active');
    }
  }

  /** Briefly shows why a choice was not locked in, then restores the Lock-In badge. */
  public flashRejected(reason: string) {
    if (this.rejectedFlashTimer === undefined) {
      const previousText = this.committedBadge.textContent;
      const wasActive = this.committedBadge.classList.contains('active');
      this.rejectedFlashTimer = setTimeout(() => {
        this.rejectedFlashTimer = undefined;
        this.committedBadge.textContent = previousText;
        this.committedBadge.classList.toggle('active', wasActive);
      }, 1200);
    }
    this.committedBadge.textContent = `⛔ ${reason}`;
    this.committedBadge.classList.remove('active');
  }

  public logTicker(msg: string) {
    const el = document.createElement('div');
    el.className = 'ticker-msg';
    el.textContent = msg;
    this.eventTicker.prepend(el);

    if (this.eventTicker.children.length > 5) {
      this.eventTicker.removeChild(this.eventTicker.lastChild!);
    }
  }
}
