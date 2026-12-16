// ==================== منطق بازی ششم: الگو نوری (افزایش تدریجی سختی، چرخه عمر مستقل و ربات هوشمند) ====================
import {
  BOT_DIFFICULTY,
  DEFAULT_BOT_DIFFICULTY,
  toPersianDigits,
  generateUniqueId
} from '../config.js';
import { state } from '../state.js';
import { sfx } from '../audio.js';
import { haptic } from '../telegram.js';

let patternAnswerCallback = null;
let playbackTimerIds = [];
let playerInputStep = 0;
let isPlayingSequence = false;
let isInputLocked = false;
let activeRenderedChallengeId = '';

// ==================== پاکسازی کامل تایمرها و وضعیت‌های داخلی (چرخه عمر مستقل) ====================
export function cleanupPatternGame() {
  playbackTimerIds.forEach((id) => clearTimeout(id));
  playbackTimerIds = [];
  isPlayingSequence = false;
  isInputLocked = true;
  playerInputStep = 0;
  activeRenderedChallengeId = '';
}

// محاسبه پارامترهای سختی تدریجی بر اساس شماره راند (همیشه منصفانه و قابل تشخیص)
export function computePatternDifficultyParams(round = 1) {
  const r = Math.max(1, Number(round || 1));
  // طول توالی: راند ۱ -> ۳ خانه، راند ۲ -> ۴ خانه، راند ۳ -> ۵ خانه، راند ۴ -> ۶ خانه، راند ۵+ -> ۷ خانه (سقف)
  const length = Math.min(7, 2 + r);
  // فاصله بین روشن شدن خانه‌ها (حداقل ۲۷۰ میلی‌ثانیه تا چشم انسان راحت تشخیص دهد)
  const stepIntervalMs = Math.max(270, 450 - (r - 1) * 35);
  // مدت روشن ماندن هر خانه (حداقل ۱۹۰ میلی‌ثانیه)
  const litDurationMs = Math.max(190, 320 - (r - 1) * 25);

  return {
    length,
    stepIntervalMs,
    litDurationMs
  };
}

// ==================== ساخت الگوی تصادفی شبکه ۳×۳ متناسب با راند ====================
export function createPatternChallenge(round = 1) {
  const params = computePatternDifficultyParams(round);
  const pool = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const sequence = [];

  for (let i = 0; i < params.length; i++) {
    const pickIdx = Math.floor(Math.random() * pool.length);
    sequence.push(pool[pickIdx]);
    pool.splice(pickIdx, 1);
  }

  const challengeId = generateUniqueId('pat');

  // توجه: در الگو نوری، توالی باید برای نمایش روی بوم به بازیکنان فرستاده شود تا انیمیشن نوری پخش شود
  const publicChallenge = {
    challengeId,
    type: 'pattern',
    sequence,
    length: params.length,
    stepIntervalMs: params.stepIntervalMs,
    litDurationMs: params.litDurationMs
  };

  const answerKey = {
    challengeId,
    type: 'pattern',
    sequence,
    correctAnswer: sequence.map((n) => `خانه ${toPersianDigits(n + 1)}`).join(' ← ')
  };

  return {
    publicChallenge,
    answerKey
  };
}

// ==================== اعتبارسنجی ترتیب لمس‌شده توسط بازیکن ====================
export function evaluatePatternSequence(answerKey, submittedSequence = []) {
  if (!answerKey || answerKey.type !== 'pattern' || !Array.isArray(answerKey.sequence)) {
    return null;
  }
  const expected = answerKey.sequence;
  const actual = Array.isArray(submittedSequence) ? submittedSequence : [];
  const isCorrect =
    expected.length === actual.length &&
    expected.every((cell, i) => Number(cell) === Number(actual[i]));

  return {
    isCorrect,
    correctAnswer: answerKey.correctAnswer || ''
  };
}

// ==================== رندر شبکه ۳×۳ و اجرای نمایش نوری الگو ====================
export function renderPatternChallenge(challenge, { locked = false } = {}) {
  if (!challenge) return;

  const statusEl = document.getElementById('pattern-status-badge');
  const progressEl = document.getElementById('pattern-progress-dots');
  const gridEl = document.getElementById('pattern-grid');
  if (!gridEl) return;

  const renderKey = `${challenge.challengeId}_${locked}`;
  if (renderKey === activeRenderedChallengeId) {
    return;
  }

  cleanupPatternGame();
  activeRenderedChallengeId = renderKey;
  playerInputStep = 0;
  isInputLocked = Boolean(locked);

  gridEl.innerHTML = Array.from({ length: 9 }, (_, idx) => {
    return `
      <button
        type="button"
        data-cell-idx="${idx}"
        ${locked ? 'disabled' : ''}
        class="pattern-cell ${locked ? 'spectator-locked' : ''} rounded-2xl bg-slate-900/95 border-2 border-slate-700/85 hover:border-cyan-400/60 flex items-center justify-center text-base font-black text-slate-600"
      >
        <span class="w-2.5 h-2.5 rounded-full bg-slate-700/80 pointer-events-none"></span>
      </button>
    `;
  }).join('');

  if (progressEl) {
    const total = (challenge.sequence || []).length;
    progressEl.innerHTML = Array.from({ length: total }, () => {
      return '<span class="w-2.5 h-2.5 rounded-full transition-all bg-slate-700"></span>';
    }).join('');
  }

  isPlayingSequence = true;
  if (statusEl) {
    statusEl.textContent = locked ? '👀 تماشای الگو...' : '👀 ترتیب روشن شدن را به خاطر بسپار!';
    statusEl.className =
      'inline-block px-4 py-1.5 rounded-full text-xs font-black bg-cyan-500/20 text-cyan-200 border border-cyan-400/40';
  }

  const cells = gridEl.querySelectorAll('button[data-cell-idx]');
  const seq = challenge.sequence || [];
  const stepInterval = Number(challenge.stepIntervalMs || 420);
  const litDuration = Number(challenge.litDurationMs || 300);
  const expectedChallengeId = challenge.challengeId;

  seq.forEach((cellIndex, order) => {
    const onTimer = setTimeout(() => {
      if (state.match.currentChallenge?.challengeId !== expectedChallengeId) return;
      const cell = cells[cellIndex];
      if (!cell) return;
      cell.classList.add('pattern-cell-lit');
      if (!locked) {
        sfx.countdown(order + 1);
      }
      const offTimer = setTimeout(() => {
        cell.classList.remove('pattern-cell-lit');
      }, litDuration);
      playbackTimerIds.push(offTimer);
    }, 200 + order * stepInterval);

    playbackTimerIds.push(onTimer);
  });

  const finishPlaybackTimer = setTimeout(() => {
    if (state.match.currentChallenge?.challengeId !== expectedChallengeId) return;
    isPlayingSequence = false;
    if (!locked && statusEl) {
      statusEl.textContent = '👆 حالا به همان ترتیب لمس کن!';
      statusEl.className =
        'inline-block px-4 py-1.5 rounded-full text-xs font-black bg-emerald-500/20 text-emerald-200 border border-emerald-400/45 animate-pulse';
    }
  }, 220 + seq.length * stepInterval);

  playbackTimerIds.push(finishPlaybackTimer);
}

// ==================== اتصال کلیک خانه‌های شبکه ۳×۳ ====================
export function bindPatternEvents(onAnswerSubmit) {
  patternAnswerCallback = typeof onAnswerSubmit === 'function' ? onAnswerSubmit : null;

  const gridEl = document.getElementById('pattern-grid');
  if (!gridEl) return;

  let currentClickedSequence = [];

  gridEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-cell-idx]');
    if (!btn || btn.disabled || isInputLocked || isPlayingSequence) return;

    const challenge = state.match.currentChallenge;
    if (!challenge || challenge.type !== 'pattern') return;

    if (playerInputStep === 0) {
      currentClickedSequence = [];
    }

    const clickedIdx = Number(btn.dataset.cellIdx);
    const expectedIdx = challenge.sequence[playerInputStep];
    currentClickedSequence.push(clickedIdx);

    if (clickedIdx === expectedIdx) {
      btn.classList.add('pattern-cell-hit');
      playerInputStep += 1;
      sfx.click();
      haptic('light');

      const progressEl = document.getElementById('pattern-progress-dots');
      if (progressEl) {
        const dots = progressEl.querySelectorAll('span');
        if (dots[playerInputStep - 1]) {
          dots[playerInputStep - 1].className =
            'w-2.5 h-2.5 rounded-full bg-emerald-400 scale-110 transition-all';
        }
      }

      if (playerInputStep >= challenge.sequence.length) {
        isInputLocked = true;
        cleanupPatternGame();
        sfx.success();
        haptic('success');

        if (patternAnswerCallback) {
          await patternAnswerCallback({
            matchId: state.match.matchId,
            challengeId: challenge.challengeId,
            isCorrect: true,
            submittedSequence: [...currentClickedSequence]
          });
        }
      }
      return;
    }

    // لمس خانه اشتباه => حذف در همان راند
    isInputLocked = true;
    cleanupPatternGame();
    btn.classList.add('pattern-cell-miss', 'animate-shake');

    const cells = gridEl.querySelectorAll('button[data-cell-idx]');
    if (cells[expectedIdx]) {
      cells[expectedIdx].classList.add('pattern-cell-lit');
    }

    sfx.error();
    haptic('error');

    if (patternAnswerCallback) {
      await patternAnswerCallback({
        matchId: state.match.matchId,
        challengeId: challenge.challengeId,
        isCorrect: false,
        submittedSequence: [...currentClickedSequence]
      });
    }
  });
}

// ==================== تصمیم‌گیری ربات هوشمند در الگو نوری (پردازش واقعی گام‌به‌گام توالی) ====================
export function pickPatternBotAnswer(challenge, difficulty = DEFAULT_BOT_DIFFICULTY) {
  const seq = Array.isArray(challenge?.sequence) ? challenge.sequence : [0, 1, 2];
  const diffCfg = BOT_DIFFICULTY[difficulty] || BOT_DIFFICULTY.normal;
  // احتمال به خاطر سپردن هر گام توالی بر اساس سطح دشواری ربات
  const perStepRecall = Math.pow(diffCfg.baseAccuracy, 1 / Math.max(2, seq.length));

  const botSteps = [];
  for (let i = 0; i < seq.length; i++) {
    if (Math.random() <= perStepRecall) {
      botSteps.push(seq[i]);
    } else {
      const wrongCells = [0, 1, 2, 3, 4, 5, 6, 7, 8].filter((c) => c !== seq[i]);
      botSteps.push(wrongCells[Math.floor(Math.random() * wrongCells.length)]);
      break;
    }
  }

  const isCorrect =
    botSteps.length === seq.length && botSteps.every((val, idx) => val === seq[idx]);
  return {
    isCorrect,
    submittedSequence: botSteps
  };
}