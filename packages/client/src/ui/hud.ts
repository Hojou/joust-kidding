import { Combatant, Direction, PhaseType, TimingConfig } from '@game/shared';

export interface HudCallbacks {
  onActionSelect: (actionId: string) => void;
  onDirectionSelect: (dir: Direction) => void;
  onCancel: () => void;
  onAddBot: (isDummy?: boolean) => void;
  onRestart: () => void;
  onTogglePace: () => void;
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
  private hudPing: HTMLElement;
  private btnPace: HTMLElement;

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

  public selectedAction = 'step';
  public selectedDirection: Direction = 'STAY';

  constructor(callbacks: HudCallbacks) {
    this.turnDisplay = document.getElementById('turn-display')!;
    this.timeDisplay = document.getElementById('time-display')!;
    this.phaseDisplay = document.getElementById('phase-display')!;
    this.committedBadge = document.getElementById('committed-badge')!;
    this.eventTicker = document.getElementById('event-ticker')!;
    this.pacingBarFill = document.getElementById('pacing-bar-fill')!;
    this.hudPing = document.getElementById('hud-ping')!;
    this.btnPace = document.getElementById('btn-pace')!;

    // Action Slots
    this.slotStep = document.getElementById('slot-step')!;
    this.slotStrikeFast = document.getElementById('slot-strike-fast')!;
    this.slotStrikeHeavy = document.getElementById('slot-strike-heavy')!;
    this.slotBlock = document.getElementById('slot-block')!;
    this.slotCancel = document.getElementById('slot-cancel')!;

    // Health & Danger elements
    this.playerVitalityCard = document.getElementById('player-vitality-card')!;
    this.hudPlayerName = document.getElementById('hud-player-name')!;
    this.hudHpCurr = document.getElementById('hud-hp-curr')!;
    this.hudHpMax = document.getElementById('hud-hp-max')!;
    this.hudHpNumber = document.getElementById('hud-hp-number')!;
    this.hudHpFill = document.getElementById('hud-hp-fill')!;
    this.hudTacticalStatus = document.getElementById('hud-tactical-status')!;
    this.hudHitsRemaining = document.getElementById('hud-hits-remaining')!;
    this.dangerVignette = document.getElementById('danger-vignette')!;
    this.criticalRetreatAlert = document.getElementById('critical-retreat-alert')!;
    this.rosterList = document.getElementById('roster-list')!;

    // Action Slot clicks
    this.slotStep?.addEventListener('click', () => {
      this.setAction('step');
      callbacks.onActionSelect('step');
    });
    this.slotStrikeFast?.addEventListener('click', () => {
      this.setAction('strike_fast');
      callbacks.onActionSelect('strike_fast');
    });
    this.slotStrikeHeavy?.addEventListener('click', () => {
      this.setAction('strike_heavy');
      callbacks.onActionSelect('strike_heavy');
    });
    this.slotBlock?.addEventListener('click', () => {
      this.setAction('block');
      callbacks.onActionSelect('block');
    });
    this.slotCancel?.addEventListener('click', () => {
      this.resetSelection();
      callbacks.onCancel();
    });

    // Direction buttons
    const dirs: Direction[] = ['N', 'S', 'E', 'W', 'STAY'];
    for (const d of dirs) {
      const btn = document.getElementById(`d-${d}`);
      if (btn) {
        btn.addEventListener('click', () => {
          this.setDirection(d);
          callbacks.onDirectionSelect(d);
        });
      }
    }

    // Top buttons
    this.btnPace?.addEventListener('click', () => {
      callbacks.onTogglePace();
    });
    document.getElementById('btn-add-dummy')?.addEventListener('click', () => {
      callbacks.onAddBot(true);
    });
    document.getElementById('btn-add-bot')?.addEventListener('click', () => {
      callbacks.onAddBot(false);
    });
    document.getElementById('btn-restart')!.addEventListener('click', () => {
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
    this.selectedDirection = 'STAY';
    this.selectedAction = 'step';
    this.setAction('step');
    this.setDirection('STAY');
  }

  public updatePing(rttMs: number) {
    if (!this.hudPing) return;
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

  public updateTimingConfig(config?: TimingConfig) {
    if (!config || !this.btnPace) return;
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
    const me = myPlayerId ? combatants[myPlayerId] : null;

    if (me) {
      const advBonus = (me.advantageBonus ?? 0.10).toFixed(2);
      const stagPenalty = (me.staggerPenalty ?? 0.20).toFixed(2);
      const advantageText = me.hasAdvantage
        ? ` ✨ ADVANTAGE (-${advBonus}s)`
        : me.isStaggered
        ? ` ⚠️ STAGGERED (+${stagPenalty}s)`
        : '';

      this.hudPlayerName.textContent = `${me.name} (You)${advantageText}`;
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
    this.selectedAction = actionId;
    this.slotStep?.classList.toggle('selected', actionId === 'step');
    this.slotStrikeFast?.classList.toggle('selected', actionId === 'strike_fast');
    this.slotStrikeHeavy?.classList.toggle('selected', actionId === 'strike_heavy');
    this.slotBlock?.classList.toggle('selected', actionId === 'block');
  }

  public setDirection(dir: Direction) {
    this.selectedDirection = dir;
    const dirs: Direction[] = ['N', 'S', 'E', 'W', 'STAY'];
    for (const d of dirs) {
      const btn = document.getElementById(`d-${d}`);
      if (btn) {
        btn.classList.toggle('active', d === dir);
      }
    }
  }

  public updatePhase(phase: PhaseType, _timeRemaining: number, turnNumber: number, combatantCount = 2) {
    const soloTag = combatantCount === 1 ? ' (Solo)' : '';
    this.turnDisplay.textContent = `Turn ${turnNumber}${soloTag}`;

    if (phase === 'planning') {
      this.phaseDisplay.textContent = combatantCount === 1 ? 'SOLO PRACTICE (PLANNING)' : 'PLANNING PHASE';
      this.phaseDisplay.className = 'phase-tag';
      if (this.pacingBarFill) {
        this.pacingBarFill.classList.remove('resolution');
      }
    } else if (phase === 'resolution') {
      this.phaseDisplay.textContent = combatantCount === 1 ? 'RESOLVING ACTION...' : 'RESOLVING COMBAT...';
      this.phaseDisplay.className = 'phase-tag resolution';
      if (this.pacingBarFill) {
        this.pacingBarFill.classList.add('resolution');
      }
    } else if (phase === 'round_over') {
      this.phaseDisplay.textContent = 'ROUND OVER';
      this.phaseDisplay.className = 'phase-tag resolution';
    } else {
      this.phaseDisplay.textContent = 'WAITING FOR PLAYERS';
      this.phaseDisplay.className = 'phase-tag';
    }
  }

  public updateSmoothTimer(ratio: number, secondsRemaining: number) {
    if (this.pacingBarFill) {
      this.pacingBarFill.style.width = `${Math.max(0, Math.min(100, ratio * 100))}%`;
    }
    if (this.timeDisplay) {
      this.timeDisplay.textContent = `${Math.max(0, secondsRemaining).toFixed(1)}s`;
    }
  }

  public setCommitted(committed: boolean, actionSummary?: string) {
    if (committed && actionSummary) {
      this.committedBadge.textContent = `${actionSummary} ✓`;
      this.committedBadge.classList.add('active');
    } else {
      this.committedBadge.textContent = actionSummary || 'AIM WITH WASD / CLICK';
      this.committedBadge.classList.remove('active');
    }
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
