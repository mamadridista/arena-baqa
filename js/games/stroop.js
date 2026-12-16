// ==================== منطق بازی تله رنگ‌ها (جلوگیری از تکرار ترکیب، تله‌متری تعادل، Canvas شفاف و کلید مخفی) ====================
import {
  STROOP_COLORS,
  STROOP_CHALLENGE_TYPES,
  INPUT_GUARD_MS,
  BOT_DIFFICULTY,
  DEFAULT_BOT_DIFFICULTY,
  generateUniqueId
} from '../config.js';
import { state } from '../state.js';
import { shuffleArray } from '../core/RoundManager.js';
import { sfx } from '../audio.js';
import { haptic } from '../telegram.js';

let stroopAnswerCallback = null;
let stroopLocked = false;
let stroopGuardUntil = 0;
let stroopShownAtMs = 0;

export function cleanupStroopGame() {
  stroopLocked = true;
  stroopShownAtMs = 0;
}

function pickRandomColor(excludeIds = []) {
  const excluded = new Set(Array.isArray(excludeIds) ? excludeIds : [excludeIds]);
  const pool = STROOP_COLORS.filter((c) => !excluded.has(c.id));
  const source = pool.length > 0 ? pool : STROOP_COLORS;
  return source[Math.floor(Math.random() * source.length)];
}

// ==================== تولید چالش تله رنگ‌ها بدون تکرار ترکیب قبلی ====================
export function createStroopChallenge(lastSignature = '') {
  const challengeKeys = Object.keys(STROOP_CHALLENGE_TYPES);
  let mode = 'ink';
  let wordColor = STROOP_COLORS[0];
  let inkColor = STROOP_COLORS[1];
  let dotsColor = STROOP_COLORS[2];
  let signature = '';

  for (let attempt = 0; attempt < 8; attempt++) {
    mode = challengeKeys[Math.floor(Math.random() * challengeKeys.length)];
    wordColor = pickRandomColor();
    inkColor = pickRandomColor([wordColor.id]);
    dotsColor = pickRandomColor([inkColor.id]);

    signature = `${mode}:${wordColor.id}:${inkColor.id}:${dotsColor.id}`;
    if (signature !== lastSignature) break;
  }

  let correctColor = inkColor;
  if (mode === 'meaning') {
    correctColor = wordColor;
  } else if (mode === 'dots') {
    correctColor = dotsColor;
  }

  const options = shuffleArray(STROOP_COLORS).map((c) => ({
    id: c.id,
    name: c.name,
    hex: c.hex,
    btnBg: c.btnBg,
    btnBorder: c.btnBorder,
    textCls: c.textCls
  }));

  const challengeId = generateUniqueId('strp');

  const publicChallenge = {
    challengeId,
    type: 'stroop',
    mode,
    instructionLabel: STROOP_CHALLENGE_TYPES[mode].label,
    badgeCls: STROOP_CHALLENGE_TYPES[mode].badgeCls,
    wordText: wordColor.name,
    inkHex: inkColor.hex,
    dotsHex: dotsColor.hex,
    options
  };

  const answerKey = {
    challengeId,
    type: 'stroop',
    mode,
    correctColorId: correctColor.id,
    correctAnswer: correctColor.name
  };

  return {
    publicChallenge,
    answerKey,
    signature
  };
}

// ==================== اعتبارسنجی پاسخ رنگ‌ها ====================
export function evaluateStroopAnswer(answerKey, chosenColorId) {
  if (!answerKey || answerKey.type !== 'stroop') return null;
  const isCorrect = String(chosenColorId) === String(answerKey.correctColorId);
  return {
    isCorrect,
    correctColorId: answerKey.correctColorId,
    correctAnswer: answerKey.correctAnswer || ''
  };
}

// ثبت آمار تعادل دشواری (زمان پاسخ و دقت هر حالت)
export function recordStroopTelemetry(mode, isCorrect) {
  const bucket = state.telemetry?.stroopStats?.[mode];
  if (!bucket || !stroopShownAtMs) return;
  const elapsed = Math.max(50, Math.min(30000, Date.now() - stroopShownAtMs));
  bucket.attempts += 1;
  if (isCorrect) bucket.correct += 1;
  bucket.totalTimeMs += elapsed;
}

// ==================== رسم کلمه و ۴ نقطه هم‌رنگ با مقیاس Retina/WebView ====================
function drawStroopCanvas(challenge) {
  const canvas = document.getElementById('stroop-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const logicalW = 360;
  const logicalH = 140;

  if (canvas.width !== logicalW * dpr || canvas.height !== logicalH * dpr) {
    canvas.width = logicalW * dpr;
    canvas.height = logicalH * dpr;
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, logicalW, logicalH);

  // ۱. رسم ۴ نقطه هم‌رنگ در بالای کلمه
  const dotRadius = 9;
  const dotSpacing = 34;
  const dotsStartX = logicalW / 2 - ((4 - 1) * dotSpacing) / 2;
  const dotsY = 26;

  for (let i = 0; i < 4; i++) {
    const cx = dotsStartX + i * dotSpacing;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, dotsY, dotRadius, 0, Math.PI * 2);
    ctx.fillStyle = challenge.dotsHex || '#38bdf8';
    ctx.shadowColor = challenge.dotsHex || '#38bdf8';
    ctx.shadowBlur = 10;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.stroke();
    ctx.restore();
  }

  // ۲. رسم کلمه رنگی با حاشیه تیره برای وضوح بالا روی نمایشگر موبایل
  ctx.save();
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 54px Vazirmatn, Tahoma, sans-serif';

  ctx.lineWidth = 5;
  ctx.strokeStyle = 'rgba(2, 6, 23, 0.85)';
  ctx.strokeText(challenge.wordText || 'قرمز', logicalW / 2, 92);

  ctx.fillStyle = challenge.inkHex || '#ef4444';
  ctx.shadowColor = challenge.inkHex || '#ef4444';
  ctx.shadowBlur = 16;
  ctx.fillText(challenge.wordText || 'قرمز', logicalW / 2, 92);
  ctx.restore();

  ctx.restore();
}

// ==================== رندر چالش تله رنگ‌ها و ۴ دکمه بزرگ ====================
export function renderStroopChallenge(
  challenge,
  { locked = false, selectedColorId = null, revealCorrectColorId = null } = {}
) {
  if (!challenge) return;
  stroopLocked = Boolean(locked);

  if (!locked && !revealCorrectColorId) {
    stroopGuardUntil = Date.now() + INPUT_GUARD_MS;
    stroopShownAtMs = Date.now();
  }

  const instrEl = document.getElementById('stroop-instruction');
  const btnsGrid = document.getElementById('stroop-buttons');

  if (instrEl) {
    instrEl.textContent = challenge.instructionLabel || '🖌️ رنگ خودِ کلمه';
    instrEl.className = `inline-block px-5 py-2 rounded-full text-sm sm:text-base font-black border ${
      challenge.badgeCls || 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40'
    }`;
  }

  drawStroopCanvas(challenge);

  if (!btnsGrid) return;
  const options = Array.isArray(challenge.options) ? challenge.options : STROOP_COLORS;

  btnsGrid.innerHTML = options
    .map((opt) => {
      const isSelected = selectedColorId === opt.id;
      const isRevealedCorrect = revealCorrectColorId && opt.id === revealCorrectColorId;

      let stateStyle = `${opt.btnBg} ${opt.btnBorder} ${opt.textCls} hover:brightness-110`;
      if (revealCorrectColorId) {
        if (isRevealedCorrect) {
          stateStyle = 'border-emerald-400 bg-emerald-500/25 text-emerald-100';
        } else if (isSelected && !isRevealedCorrect) {
          stateStyle = 'border-rose-500 bg-rose-500/25 text-rose-100 animate-shake';
        } else {
          stateStyle = 'border-slate-800 bg-slate-950/60 text-slate-500';
        }
      } else if (isSelected) {
        stateStyle = 'border-cyan-400 bg-cyan-500/25 text-white';
      }

      const disabledAttr = locked || revealCorrectColorId || isSelected ? 'disabled' : '';
      const lockCls = locked && !revealCorrectColorId ? 'spectator-locked' : '';

      return `
        <button
          type="button"
          data-color-id="${opt.id}"
          ${disabledAttr}
          class="option-btn ${lockCls} py-4 px-3 rounded-2xl border-2 ${stateStyle} flex items-center justify-center gap-2.5 text-lg font-black shadow-sm"
        >
          <span class="w-4 h-4 rounded-full shrink-0 border border-white/30" style="background-color: ${opt.hex};"></span>
          <span>${opt.name}</span>
        </button>
      `;
    })
    .join('');
}

export function bindStroopEvents(onAnswerSubmit) {
  stroopAnswerCallback = typeof onAnswerSubmit === 'function' ? onAnswerSubmit : null;

  const btnsGrid = document.getElementById('stroop-buttons');
  if (!btnsGrid) return;

  btnsGrid.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-color-id]');
    if (!btn || btn.disabled || stroopLocked) return;
    if (Date.now() < stroopGuardUntil) return;

    const chosenColorId = btn.dataset.colorId;
    const challenge = state.match.currentChallenge;
    if (!challenge || challenge.type !== 'stroop') return;

    stroopLocked = true;
    renderStroopChallenge(challenge, {
      locked: true,
      selectedColorId: chosenColorId,
      revealCorrectColorId: null
    });

    if (stroopAnswerCallback) {
      await stroopAnswerCallback({
        matchId: state.match.matchId,
        challengeId: challenge.challengeId,
        chosenColorId
      });
    }
  });
}

// ==================== تصمیم‌گیری ربات هوشمند در تله رنگ‌ها (متناسب با پیچیدگی حالت) ====================
export function pickStroopBotAnswer(challenge, answerKey, difficulty = DEFAULT_BOT_DIFFICULTY) {
  if (!challenge || !answerKey) return 'red';
  const diffCfg = BOT_DIFFICULTY[difficulty] || BOT_DIFFICULTY.normal;
  // حالت معنی کلمه و رنگ نقطه‌ها تداخل ذهنی بیشتری دارند
  const modePenalty = challenge.mode === 'meaning' ? -0.07 : challenge.mode === 'dots' ? -0.05 : 0.04;
  const hitProb = Math.max(0.3, Math.min(0.95, diffCfg.baseAccuracy + modePenalty));

  if (Math.random() < hitProb) {
    return answerKey.correctColorId;
  }

  const wrongPool = STROOP_COLORS.filter((c) => c.id !== answerKey.correctColorId);
  return wrongPool[Math.floor(Math.random() * wrongPool.length)]?.id || 'red';
}
