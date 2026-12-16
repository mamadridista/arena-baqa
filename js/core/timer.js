// ==================== مدیریت تایمر بمب، همگام‌سازی ساعت سرور، قانون ۳ ثانیه و شمارش معکوس‌ها ====================
import {
  ROUND_BOMB_SECONDS,
  BOMB_LOW_THRESHOLD_SEC,
  BOMB_MIN_TURN_SEC,
  START_COUNTDOWN_SEC,
  ROUND_END_COUNTDOWN_SEC,
  VICTORY_COUNTDOWN_SEC
} from '../config.js';
import { state } from '../state.js';
import { sfx } from '../audio.js';
import { haptic } from '../telegram.js';

let lastTickSecond = null;

// زمان فعلی همگام‌شده با سرور Firebase (رفع اختلاف ساعت بین گوشی‌های مختلف)
export function getSyncedNow() {
  return Date.now() + Number(state.fb.serverTimeOffsetMs || 0);
}

// محاسبه میلی‌ثانیه باقی‌مانده تا پایان تایمر
export function getRemainingMs(endsAt) {
  if (!endsAt) return 0;
  return Math.max(0, Number(endsAt) - getSyncedNow());
}

// اگر هنگام تغییر نوبت کمتر از ۳ ثانیه مانده باشد، زمان نفر بعدی به ۳ ثانیه افزایش می‌یابد
export function computeTurnEndsAtWithMinRule(currentEndsAt) {
  const now = getSyncedNow();
  const remMs = Math.max(0, Number(currentEndsAt || 0) - now);
  if (remMs > 0 && remMs < BOMB_LOW_THRESHOLD_SEC * 1000) {
    return {
      roundEndsAt: now + BOMB_MIN_TURN_SEC * 1000,
      bonusApplied: true
    };
  }
  return {
    roundEndsAt: Number(currentEndsAt),
    bonusApplied: false
  };
}

// نمایش نشان موقت «۳s» روی کارت تایمر هنگام تنظیم مجدد زمان روی ۳ ثانیه
export function showBonusTimeEffect() {
  const badge = document.getElementById('bonus-time-badge');
  const card = document.getElementById('bomb-timer-card');
  if (badge) {
    badge.textContent = '۳s';
    badge.classList.remove('hidden');
    badge.classList.remove('animate-pop');
    void badge.offsetWidth;
    badge.classList.add('animate-pop');
  }
  if (card) {
    card.classList.add('border-emerald-400');
  }
  setTimeout(() => {
    if (badge) badge.classList.add('hidden');
    if (card) card.classList.remove('border-emerald-400');
  }, 1150);
}

// بروزرسانی گرافیکی نوار و عدد تایمر ۳۰ ثانیه‌ای
export function renderBombTimerUI(remainingMs) {
  const totalMs = ROUND_BOMB_SECONDS * 1000;
  const clampedMs = Math.max(0, Math.min(totalMs, remainingMs));
  const ceilSec = Math.ceil(clampedMs / 1000);
  const pct = (clampedMs / totalMs) * 100;

  const timerText = document.getElementById('timer-text');
  const progressBar = document.getElementById('timer-progress-bar');
  const bombIcon = document.getElementById('bomb-icon');
  const dangerOverlay = document.getElementById('danger-edge-overlay');

  if (timerText) {
    timerText.textContent = String(ceilSec);
    if (ceilSec <= BOMB_LOW_THRESHOLD_SEC) {
      timerText.className = 'text-2xl font-black tabular-nums text-rose-400 leading-none';
    } else if (ceilSec <= 10) {
      timerText.className = 'text-2xl font-black tabular-nums text-amber-400 leading-none';
    } else {
      timerText.className = 'text-2xl font-black tabular-nums text-emerald-400 leading-none';
    }
  }

  if (progressBar) {
    progressBar.style.width = `${pct.toFixed(1)}%`;
    if (ceilSec <= BOMB_LOW_THRESHOLD_SEC) {
      progressBar.className = 'h-full bg-rose-500 transition-all duration-150';
    } else if (ceilSec <= 10) {
      progressBar.className = 'h-full bg-gradient-to-l from-amber-400 to-rose-500 transition-all duration-150';
    } else {
      progressBar.className = 'h-full bg-gradient-to-l from-emerald-400 to-cyan-400 transition-all duration-150';
    }
  }

  const isCritical = ceilSec > 0 && ceilSec <= BOMB_LOW_THRESHOLD_SEC;
  const isDanger = ceilSec > 0 && ceilSec <= 10;

  if (bombIcon) {
    bombIcon.classList.toggle('bomb-urgent', isCritical);
  }
  if (dangerOverlay) {
    dangerOverlay.classList.toggle('hidden', !isDanger);
  }
}

// توقف تایمر بمب
export function stopBombTimer() {
  if (state.timers.bombInterval) {
    clearInterval(state.timers.bombInterval);
    state.timers.bombInterval = null;
  }
  lastTickSecond = null;
  const dangerOverlay = document.getElementById('danger-edge-overlay');
  const bombIcon = document.getElementById('bomb-icon');
  if (dangerOverlay) dangerOverlay.classList.add('hidden');
  if (bombIcon) bombIcon.classList.remove('bomb-urgent');
}

// شروع حلقه تایمر ۳۰ ثانیه‌ای برای راند فعال
export function startRoundBombTimer({ onExpire } = {}) {
  stopBombTimer();

  const tick = () => {
    if (!state.match.active || state.match.phase !== 'playing') {
      stopBombTimer();
      return;
    }

    const remMs = getRemainingMs(state.match.roundEndsAt);
    const ceilSec = Math.ceil(remMs / 1000);
    renderBombTimerUI(remMs);

    if (ceilSec !== lastTickSecond && ceilSec > 0) {
      lastTickSecond = ceilSec;
      if (ceilSec <= BOMB_LOW_THRESHOLD_SEC) {
        sfx.tick(true);
        haptic('medium');
      } else if (ceilSec <= 10) {
        sfx.tick(false);
        haptic('light');
      }
    }

    if (remMs <= 0) {
      stopBombTimer();
      if (typeof onExpire === 'function') {
        onExpire();
      }
    }
  };

  tick();
  state.timers.bombInterval = setInterval(tick, 120);
}

// ==================== مدیریت شمارش معکوس‌های خودکار (۴ث شروع، ۶ث بین راند، ۲۰ث نتایج بی‌صدا) ====================
export function stopOverlayCountdown() {
  if (state.timers.overlayInterval) {
    clearInterval(state.timers.overlayInterval);
    state.timers.overlayInterval = null;
  }
}

export function startAutoCountdown({ endsAt, fallbackSeconds, silent = false, onTick, onComplete }) {
  stopOverlayCountdown();

  const targetEndsAt = Number(endsAt) || (getSyncedNow() + Number(fallbackSeconds || 4) * 1000);
  let lastShownSec = null;
  let completed = false;

  const step = () => {
    const remMs = getRemainingMs(targetEndsAt);
    const ceilSec = Math.max(0, Math.ceil(remMs / 1000));

    if (ceilSec !== lastShownSec) {
      lastShownSec = ceilSec;
      if (typeof onTick === 'function') {
        onTick(ceilSec);
      }
      if (ceilSec > 0 && !silent) {
        sfx.countdown(ceilSec);
        haptic('light');
      }
    }

    if (remMs <= 0 && !completed) {
      completed = true;
      stopOverlayCountdown();
      if (typeof onComplete === 'function') {
        onComplete();
      }
    }
  };

  step();
  state.timers.overlayInterval = setInterval(step, 120);
}

export function runStartCountdown({ endsAt, onTick, onComplete }) {
  startAutoCountdown({
    endsAt,
    fallbackSeconds: START_COUNTDOWN_SEC,
    silent: false,
    onTick,
    onComplete
  });
}

export function runRoundEndCountdown({ endsAt, onTick, onComplete }) {
  startAutoCountdown({
    endsAt,
    fallbackSeconds: ROUND_END_COUNTDOWN_SEC,
    silent: false,
    onTick,
    onComplete
  });
}

// شمارش معکوس ۲۰ ثانیه‌ای پایان بازی کاملاً بی‌صدا (silent: true)
export function runVictoryCountdown({ endsAt, onTick, onComplete }) {
  startAutoCountdown({
    endsAt,
    fallbackSeconds: VICTORY_COUNTDOWN_SEC,
    silent: true,
    onTick,
    onComplete
  });
}