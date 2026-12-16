// ==================== موتور صوتی Web Audio API آرنا بقا ====================
import { STORAGE_KEYS } from './config.js';

function loadSoundPreference() {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.SOUND);
    if (saved === '0' || saved === 'false') return false;
  } catch (e) {}
  return true;
}

class AudioFX {
  constructor() {
    this.enabled = loadSoundPreference();
    this.ctx = null;
  }

  init() {
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    } catch (e) {}
  }

  tone(freq, type = 'sine', dur = 0.12, vol = 0.12, delay = 0) {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;

    try {
      const now = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);

      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      osc.connect(gain);
      gain.connect(this.ctx.destination);

      osc.start(now);
      osc.stop(now + dur);
    } catch (e) {}
  }

  click() {
    this.tone(560, 'sine', 0.055, 0.08, 0);
  }

  tick(urgent = false) {
    if (urgent) {
      this.tone(980, 'triangle', 0.055, 0.14, 0);
    } else {
      this.tone(680, 'sine', 0.045, 0.065, 0);
    }
  }

  countdown(isGo = false) {
    if (isGo) {
      this.tone(880, 'triangle', 0.18, 0.16, 0);
      this.tone(1174.66, 'triangle', 0.22, 0.16, 0.08);
    } else {
      this.tone(520, 'sine', 0.09, 0.11, 0);
    }
  }

  bonus() {
    this.tone(659.25, 'sine', 0.09, 0.12, 0);
    this.tone(987.77, 'triangle', 0.15, 0.13, 0.06);
  }

  pass() {
    this.tone(440, 'triangle', 0.08, 0.11, 0);
    this.tone(660, 'triangle', 0.11, 0.11, 0.06);
  }

  success() {
    this.tone(523.25, 'triangle', 0.1, 0.13, 0);
    this.tone(659.25, 'triangle', 0.1, 0.13, 0.06);
    this.tone(783.99, 'triangle', 0.17, 0.15, 0.12);
  }

  error() {
    this.tone(240, 'sawtooth', 0.12, 0.11, 0);
    this.tone(185, 'sawtooth', 0.15, 0.11, 0.08);
  }

  boom() {
    this.tone(175, 'sawtooth', 0.24, 0.18, 0);
    this.tone(105, 'sawtooth', 0.38, 0.2, 0.13);
  }

  victory() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this.tone(freq, 'triangle', 0.24, 0.15, idx * 0.11);
    });
  }
}

export const sfx = new AudioFX();

export function syncSoundButtons() {
  const icon = sfx.enabled ? '🔊' : '🔇';
  const lobbyBtn = document.getElementById('lobby-sound-btn');
  const gameBtn = document.getElementById('game-sound-btn');
  if (lobbyBtn) lobbyBtn.textContent = icon;
  if (gameBtn) gameBtn.textContent = icon;
}

export function toggleSound() {
  sfx.enabled = !sfx.enabled;
  try {
    localStorage.setItem(STORAGE_KEYS.SOUND, sfx.enabled ? '1' : '0');
  } catch (e) {}
  syncSoundButtons();
  if (sfx.enabled) {
    sfx.click();
  }
}