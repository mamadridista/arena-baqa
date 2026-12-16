// ==================== رندر HUD بازی، نوبت تصادفی، اورلی شمارش معکوس ۴/۶/۲۰ ثانیه و صفحه قهرمانی ====================
import {
  GAME_MODES,
  toPersianDigits,
  escapeHtml
} from '../config.js';
import {
  state,
  getAlivePlayers,
  getCurrentTurnPlayer,
  isMyOnlineTurn,
  amIOnlineHost
} from '../state.js';
import {
  getRemainingMs,
  renderBombTimerUI,
  runStartCountdown,
  runRoundEndCountdown,
  runVictoryCountdown,
  stopOverlayCountdown
} from '../core/timer.js';
import { renderQuizChallenge } from '../games/quiz.js';
import { renderWordsChallenge } from '../games/words.js';
import { renderMathChallenge } from '../games/math.js';
import { renderStroopChallenge } from '../games/stroop.js';
import { renderSpyChallenge } from '../games/spy.js';
import { renderPatternChallenge } from '../games/pattern.js';
import { syncReactionsBarVisibility } from '../online/reactions.js';
import { sfx } from '../audio.js';
import { haptic, shareResultToTelegram } from '../telegram.js';
import { showScreen } from './screens.js';

let gameViewHandlers = {
  onPassBomb: null,
  onQuitGame: null,
  onReturnFromVictory: null,
  onResetScoresFromVictory: null
};

let confettiAnimId = null;

// ==================== رندر نوار بالای بازی، ترتیب تصادفی نوبت‌ها و کارت بمب ====================
export function renderGameHUD() {
  const match = state.match;
  if (!match.active) return;

  const gameMeta = GAME_MODES[match.game] || GAME_MODES.quiz;
  const currentPlayer = getCurrentTurnPlayer();
  const alivePlayers = getAlivePlayers();

  const roundBadge = document.getElementById('round-badge');
  if (roundBadge) {
    roundBadge.textContent = `راند ${toPersianDigits(match.round || 1)}`;
  }

  const gamePill = document.getElementById('hud-game-pill');
  if (gamePill) {
    gamePill.textContent = `${gameMeta.icon} ${gameMeta.name}`;
  }

  const statusBar = document.getElementById('players-status-bar');
  if (statusBar) {
    const orderedAlive = [];
    const seenIds = new Set();

    (match.turnOrder || []).forEach((pid) => {
      const p = match.players.find((item) => item.id === pid && item.alive);
      if (p && !seenIds.has(p.id)) {
        orderedAlive.push(p);
        seenIds.add(p.id);
      }
    });

    alivePlayers.forEach((p) => {
      if (!seenIds.has(p.id)) {
        orderedAlive.push(p);
        seenIds.add(p.id);
      }
    });

    const eliminated = match.players.filter((p) => !p.alive);

    const aliveHtml = orderedAlive
      .map((p) => {
        const isCurrent = currentPlayer && p.id === currentPlayer.id;
        const chipCls = isCurrent
          ? 'border-emerald-400 bg-emerald-500/20 text-white active-player-ring scale-[1.04]'
          : 'border-slate-800 bg-slate-900/90 text-slate-300';

        return `
          <div class="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border ${chipCls} shrink-0 transition-all">
            ${isCurrent ? '<span class="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>' : ''}
            <span class="text-base leading-none">${escapeHtml(p.avatar)}</span>
            <span class="text-[11px] font-black max-w-[72px] truncate">${escapeHtml(p.name)}</span>
          </div>
        `;
      })
      .join('');

    const elimHtml = eliminated
      .map(
        (p) => `
          <div class="flex items-center gap-1 px-2 py-1.5 rounded-xl border border-slate-900 bg-slate-950/60 text-slate-600 opacity-55 shrink-0">
            <span class="text-sm leading-none grayscale">${escapeHtml(p.avatar)}</span>
            <span class="text-[10px] font-bold line-through max-w-[60px] truncate">${escapeHtml(p.name)}</span>
          </div>
        `
      )
      .join('');

    statusBar.innerHTML = aliveHtml + elimHtml;
  }

  const timerCard = document.getElementById('bomb-timer-card');
  const turnAvatar = document.getElementById('turn-avatar');
  const turnName = document.getElementById('turn-player-name');
  const botPill = document.getElementById('bot-thinking-pill');
  const turnBanner = document.getElementById('online-turn-banner');
  const passBtn = document.getElementById('pass-bomb-btn');

  if (currentPlayer) {
    const isHumanActiveTurn =
      match.phase === 'playing' &&
      !currentPlayer.isBot &&
      (!match.isOnline || isMyOnlineTurn());

    if (timerCard) {
      timerCard.classList.toggle('turn-card-mine', isHumanActiveTurn);
      timerCard.classList.toggle('turn-card-other', !isHumanActiveTurn);
    }

    if (turnAvatar) {
      turnAvatar.textContent = currentPlayer.avatar || '🦁';
      turnAvatar.className = isHumanActiveTurn
        ? 'w-12 h-12 rounded-2xl bg-emerald-500/20 border-2 border-emerald-400 flex items-center justify-center text-2xl shrink-0 shadow-lg shadow-emerald-500/20 transition-all'
        : 'w-12 h-12 rounded-2xl bg-slate-800/90 border-2 border-slate-700 flex items-center justify-center text-2xl shrink-0 transition-all';
    }

    if (turnName) turnName.textContent = currentPlayer.name || 'بازیکن';
    if (botPill) botPill.classList.toggle('hidden', !currentPlayer.isBot);

    if (turnBanner) {
      turnBanner.classList.remove('hidden');
      if (currentPlayer.isBot) {
        turnBanner.textContent = `🤖 نوبت ${currentPlayer.name} (ربات)...`;
        turnBanner.className =
          'inline-flex items-center gap-1 text-[11px] font-black mt-1 px-2.5 py-0.5 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-400/35';
      } else if (match.isOnline) {
        if (isMyOnlineTurn()) {
          turnBanner.textContent = '🎯 نوبت شماست! پاسخ دهید';
          turnBanner.className =
            'inline-flex items-center gap-1 text-[11px] font-black mt-1 px-2.5 py-0.5 rounded-lg bg-emerald-500/25 text-emerald-200 border border-emerald-400/50 animate-pulse';
        } else {
          turnBanner.textContent = `⏳ در انتظار ${currentPlayer.name}...`;
          turnBanner.className =
            'inline-flex items-center gap-1 text-[11px] font-bold mt-1 px-2.5 py-0.5 rounded-lg bg-slate-800/90 text-slate-300 border border-slate-700/80';
        }
      } else {
        turnBanner.textContent = `🎯 نوبت ${currentPlayer.name} — پاسخ دهید`;
        turnBanner.className =
          'inline-flex items-center gap-1 text-[11px] font-black mt-1 px-2.5 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-400/45';
      }
    }

    if (passBtn) {
      const canPass =
        match.phase === 'playing' &&
        alivePlayers.length > 1 &&
        !currentPlayer.isBot &&
        !currentPlayer.passUsed &&
        (!match.isOnline || isMyOnlineTurn());
      passBtn.disabled = !canPass;
    }
  }

  if (match.phase === 'playing' && match.roundEndsAt > 0) {
    renderBombTimerUI(getRemainingMs(match.roundEndsAt));
  }

  syncReactionsBarVisibility();
}

// ==================== نمایش نمای بازی فعال (۶ بازی کامل) ====================
export function renderActiveChallengeView() {
  const match = state.match;
  const gameId = match.game || 'quiz';
  const currentPlayer = getCurrentTurnPlayer();

  const viewIds = {
    quiz: 'view-quiz',
    words: 'view-words',
    math: 'view-math',
    stroop: 'view-stroop',
    spy: 'view-spy',
    pattern: 'view-pattern'
  };

  Object.entries(viewIds).forEach(([key, elId]) => {
    const el = document.getElementById(elId);
    if (!el) return;
    el.classList.toggle('hidden', key !== gameId);
  });

  const locked =
    match.phase !== 'playing' ||
    !currentPlayer ||
    currentPlayer.isBot ||
    (match.isOnline && !isMyOnlineTurn());

  const challenge = match.currentChallenge;
  if (!challenge) return;

  if (gameId === 'quiz') {
    renderQuizChallenge(challenge, { locked });
  } else if (gameId === 'words') {
    renderWordsChallenge(challenge, { locked });
  } else if (gameId === 'math') {
    renderMathChallenge(challenge, { locked });
  } else if (gameId === 'stroop') {
    renderStroopChallenge(challenge, { locked });
  } else if (gameId === 'spy') {
    renderSpyChallenge(challenge, { locked });
  } else if (gameId === 'pattern') {
    renderPatternChallenge(challenge, { locked });
  }
}

// ==================== ۱. اورلی شمارش معکوس ۴ ثانیه‌ای شروع بازی ====================
export function hideStartCountdownOverlay() {
  const overlay = document.getElementById('start-countdown-overlay');
  if (overlay) overlay.classList.add('hidden');
}

export function showStartCountdownOverlay({ endsAt = null, onComplete } = {}) {
  const overlay = document.getElementById('start-countdown-overlay');
  const gameLabel = document.getElementById('start-countdown-game');
  const numEl = document.getElementById('start-countdown-num');

  const gameMeta = GAME_MODES[state.match.game] || GAME_MODES.quiz;
  if (gameLabel) {
    gameLabel.textContent = `${gameMeta.icon} ${gameMeta.name}`;
  }

  if (overlay) {
    overlay.classList.remove('hidden');
  }

  runStartCountdown({
    endsAt: endsAt || state.match.countdownEndsAt,
    onTick: (sec) => {
      if (!numEl) return;
      const displayNum = Math.max(1, sec);
      numEl.textContent = toPersianDigits(displayNum);
      numEl.classList.remove('animate-countdown');
      void numEl.offsetWidth;
      numEl.classList.add('animate-countdown');
    },
    onComplete: () => {
      hideStartCountdownOverlay();
      if (typeof onComplete === 'function') {
        onComplete();
      }
    }
  });
}

// ==================== ۲. مودال پایان راند با شمارش معکوس ۶ ثانیه‌ای خودکار ====================
export function hideRoundEndModal() {
  const modal = document.getElementById('round-end-modal');
  if (modal) modal.classList.add('hidden');
}

export function showRoundEndModal({ endsAt = null, onComplete } = {}) {
  const modal = document.getElementById('round-end-modal');
  const elim = state.match.lastElimination || {};
  const survivors = getAlivePlayers();

  const avatarEl = document.getElementById('elim-avatar');
  const titleEl = document.getElementById('elim-title');
  const reasonEl = document.getElementById('elim-reason');
  const answerBox = document.getElementById('elim-answer-box');
  const answerText = document.getElementById('elim-correct-answer');
  const survivorsEl = document.getElementById('survivors-list-modal');
  const nextPreviewEl = document.getElementById('next-round-preview');
  const countdownEl = document.getElementById('round-end-countdown');

  if (avatarEl) avatarEl.textContent = elim.avatar || '💥';
  if (titleEl) titleEl.textContent = `${elim.name || 'بازیکن'} حذف شد`;
  if (reasonEl) reasonEl.textContent = elim.reason || 'زمان تمام شد!';

  if (answerBox && answerText) {
    if (elim.correctAnswer) {
      answerBox.classList.remove('hidden');
      answerText.textContent = elim.correctAnswer;
    } else {
      answerBox.classList.add('hidden');
    }
  }

  if (survivorsEl) {
    survivorsEl.innerHTML = survivors
      .map(
        (p) => `
          <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-slate-200">
            <span>${escapeHtml(p.avatar)}</span>
            <span>${escapeHtml(p.name)}</span>
          </span>
        `
      )
      .join('');
  }

  const nextRoundNum = Number(state.match.round || 1) + 1;
  if (nextPreviewEl) {
    nextPreviewEl.textContent = `راند ${toPersianDigits(nextRoundNum)}`;
  }

  if (modal) {
    modal.classList.remove('hidden');
  }

  runRoundEndCountdown({
    endsAt: endsAt || state.match.countdownEndsAt,
    onTick: (sec) => {
      if (countdownEl) {
        countdownEl.textContent = toPersianDigits(Math.max(1, sec));
      }
    },
    onComplete: () => {
      hideRoundEndModal();
      if (typeof onComplete === 'function') {
        onComplete();
      }
    }
  });
}

// ==================== ۳. صفحه نتایج و قهرمان با شمارش معکوس ۲۰ ثانیه‌ای بی‌صدا ====================
export function stopVictoryConfetti() {
  if (confettiAnimId) {
    cancelAnimationFrame(confettiAnimId);
    confettiAnimId = null;
  }
  const canvas = document.getElementById('confetti-canvas');
  if (canvas) {
    canvas.classList.add('hidden');
  }
}

function startVictoryConfetti() {
  stopVictoryConfetti();
  const canvas = document.getElementById('confetti-canvas');
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  canvas.classList.remove('hidden');

  const colors = ['#38bdf8', '#10b981', '#facc15', '#f43f5e', '#a855f7'];
  const pieces = Array.from({ length: 55 }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * canvas.height * 0.5,
    w: 6 + Math.random() * 6,
    h: 8 + Math.random() * 8,
    color: colors[Math.floor(Math.random() * colors.length)],
    vy: 2.2 + Math.random() * 3.2,
    vx: (Math.random() - 0.5) * 2.2,
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.12
  }));

  const startTime = Date.now();
  const renderFrame = () => {
    if (Date.now() - startTime > 5500 || state.screen !== 'victory') {
      stopVictoryConfetti();
      return;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    pieces.forEach((p) => {
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vrot;

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    });

    confettiAnimId = requestAnimationFrame(renderFrame);
  };

  confettiAnimId = requestAnimationFrame(renderFrame);
}

export function showVictoryScreen({ endsAt = null, onComplete } = {}) {
  hideStartCountdownOverlay();
  hideRoundEndModal();
  showScreen('victory');

  const results = state.match.victoryResults || {};
  const standings = Array.isArray(results.standings) ? results.standings : [];
  const winner = results.winner || standings[0] || {};

  const winnerAvatar = document.getElementById('winner-avatar');
  const winnerName = document.getElementById('winner-name');
  const winnerSub = document.getElementById('winner-subtitle');
  const standingsList = document.getElementById('final-standings-list');
  const countdownEl = document.getElementById('victory-countdown');
  const playAgainBtn = document.getElementById('play-again-btn');
  const resetScoresBtn = document.getElementById('victory-reset-scores-btn');
  const shareBtn = document.getElementById('share-result-btn');

  if (winnerAvatar) winnerAvatar.textContent = winner.avatar || '👑';
  if (winnerName) winnerName.textContent = winner.name || 'قهرمان';
  if (winnerSub) {
    const pts = Math.max(0, Number(winner.earnedPoints ?? 100));
    winnerSub.textContent = `👑 +${toPersianDigits(pts)} امتیاز`;
  }

  if (standingsList) {
    const medals = { 1: '🥇', 2: '🥈', 3: '🥉' };
    standingsList.innerHTML = standings
      .map((item) => {
        const rank = Number(item.rank || 1);
        const earned = Math.max(0, Number(item.earnedPoints || 0));
        const total = Math.max(0, Number(item.sessionScore || 0));
        const rankBadge = medals[rank] || toPersianDigits(rank);
        const rowStyle =
          rank === 1
            ? 'border-amber-400/50 bg-amber-500/15'
            : 'border-slate-800 bg-slate-950/85';

        const earnedBadge =
          earned > 0
            ? `<span class="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 text-[11px] font-black">+${toPersianDigits(earned)}</span>`
            : `<span class="px-2 py-0.5 rounded-md bg-slate-900 text-slate-400 text-[11px] font-bold">۰</span>`;

        return `
          <div class="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${rowStyle}">
            <div class="flex items-center gap-2 min-w-0">
              <span class="w-6 text-center text-sm font-black shrink-0">${rankBadge}</span>
              <span class="text-lg shrink-0">${escapeHtml(item.avatar || '🦁')}</span>
              <div class="min-w-0">
                <div class="text-xs font-black text-white truncate">${escapeHtml(item.name || 'بازیکن')}</div>
                <div class="text-[10px] font-bold text-slate-400">مجموع: ${toPersianDigits(total)} امتیاز</div>
              </div>
            </div>
            ${earnedBadge}
          </div>
        `;
      })
      .join('');
  }

  const isOnline = Boolean(state.match.isOnline);
  const canReset = isOnline ? amIOnlineHost() : standings.some((s) => Number(s.sessionScore || 0) > 0);

  if (playAgainBtn) {
    playAgainBtn.textContent = isOnline ? '🚪 بازگشت به اتاق' : '🔄 بازی مجدد';
  }

  if (resetScoresBtn && shareBtn) {
    if (canReset) {
      resetScoresBtn.classList.remove('hidden');
      shareBtn.classList.remove('col-span-2');
    } else {
      resetScoresBtn.classList.add('hidden');
      shareBtn.classList.add('col-span-2');
    }
  }

  sfx.victory();
  haptic('success');
  startVictoryConfetti();

  // شمارش معکوس ۲۰ ثانیه‌ای کاملاً بی‌صدا
  runVictoryCountdown({
    endsAt: endsAt || state.match.countdownEndsAt,
    onTick: (sec) => {
      if (countdownEl) {
        countdownEl.textContent = toPersianDigits(Math.max(1, sec));
      }
    },
    onComplete: () => {
      stopVictoryConfetti();
      if (typeof onComplete === 'function') {
        onComplete();
      }
    }
  });
}

// ==================== اتصال رویدادهای صفحه بازی و صفحه نتایج ====================
export function bindGameViewEvents({
  onPassBomb,
  onQuitGame,
  onReturnFromVictory,
  onResetScoresFromVictory
} = {}) {
  gameViewHandlers.onPassBomb = typeof onPassBomb === 'function' ? onPassBomb : null;
  gameViewHandlers.onQuitGame = typeof onQuitGame === 'function' ? onQuitGame : null;
  gameViewHandlers.onReturnFromVictory =
    typeof onReturnFromVictory === 'function' ? onReturnFromVictory : null;
  gameViewHandlers.onResetScoresFromVictory =
    typeof onResetScoresFromVictory === 'function' ? onResetScoresFromVictory : null;

  document.getElementById('pass-bomb-btn')?.addEventListener('click', () => {
    const btn = document.getElementById('pass-bomb-btn');
    if (!btn || btn.disabled) return;
    sfx.pass();
    haptic('medium');
    if (gameViewHandlers.onPassBomb) {
      gameViewHandlers.onPassBomb();
    }
  });

  document.getElementById('quit-game-btn')?.addEventListener('click', () => {
    sfx.click();
    haptic('warning');
    if (gameViewHandlers.onQuitGame) {
      gameViewHandlers.onQuitGame();
    }
  });

  document.getElementById('play-again-btn')?.addEventListener('click', () => {
    stopOverlayCountdown();
    stopVictoryConfetti();
    sfx.click();
    haptic('medium');
    if (gameViewHandlers.onReturnFromVictory) {
      gameViewHandlers.onReturnFromVictory();
    }
  });

  document.getElementById('victory-reset-scores-btn')?.addEventListener('click', () => {
    sfx.click();
    haptic('warning');
    if (gameViewHandlers.onResetScoresFromVictory) {
      gameViewHandlers.onResetScoresFromVictory();
    }
  });

  document.getElementById('share-result-btn')?.addEventListener('click', () => {
    const results = state.match.victoryResults || {};
    const gameMeta = GAME_MODES[state.match.game] || GAME_MODES.quiz;
    const winner = results.winner || {};
    const standings = Array.isArray(results.standings) ? results.standings : [];

    const topLines = standings
      .slice(0, 3)
      .map((s) => `${toPersianDigits(s.rank)}. ${s.avatar} ${s.name} (${toPersianDigits(Math.max(0, Number(s.sessionScore || 0)))} امتیاز)`)
      .join('\n');

    const summary = `🏆 نتیجه «آرنا بقا» (${gameMeta.name})\n👑 قهرمان: ${winner.avatar || '👑'} ${winner.name || 'قهرمان'}\n\n${topLines}\n\nبیا تو هم بازی کن:`;
    sfx.click();
    haptic('medium');
    shareResultToTelegram(summary);
  });
}