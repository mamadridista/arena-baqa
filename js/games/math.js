// ==================== منطق بازی ریاضی انفجاری (منحنی سختی پیوسته ۸ سطحی، جداسازی کلید جواب و کیبورد ایمن) ====================
import {
  INPUT_GUARD_MS,
  BOT_DIFFICULTY,
  DEFAULT_BOT_DIFFICULTY,
  generateUniqueId
} from '../config.js';
import { state, isMyOnlineTurn } from '../state.js';
import { sfx } from '../audio.js';
import { haptic } from '../telegram.js';

let mathAnswerCallback = null;
let mathLocked = false;
let mathGuardUntil = 0;

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function normalizeDigitsToEnglish(str) {
  return String(str ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[^\d]/g, '');
}

// محاسبه سطح دشواری پیوسته (۱ تا ۸) مستقل از تعداد بازیکنان
export function computeContinuousMathLevel(round = 1, step = 0) {
  const r = Math.max(1, Number(round || 1));
  const s = Math.max(0, Number(step || 0));
  const rawLevel = r + Math.floor(s / 4);
  return Math.max(1, Math.min(8, rawLevel));
}

// ==================== تولید معادله ریاضی در ۸ سطح پیوسته (بدون جواب منفی یا کسری) ====================
export function createMathChallenge(level = 1) {
  const lv = Math.max(1, Math.min(8, Number(level || 1)));
  let expression = '';
  let answer = 0;

  if (lv === 1) {
    // سطح ۱: جمع و تفریق تک‌رقمی ساده
    if (Math.random() < 0.6) {
      const a = randInt(2, 14);
      const b = randInt(2, 12);
      answer = a + b;
      expression = `${a} + ${b} = ?`;
    } else {
      const b = randInt(2, 11);
      const res = randInt(1, 14);
      answer = res;
      expression = `${b + res} - ${b} = ?`;
    }
  } else if (lv === 2) {
    // سطح ۲: جمع و تفریق دورقمی سبک
    if (Math.random() < 0.52) {
      const a = randInt(11, 35);
      const b = randInt(8, 29);
      answer = a + b;
      expression = `${a} + ${b} = ?`;
    } else {
      const b = randInt(9, 28);
      const res = randInt(7, 34);
      answer = res;
      expression = `${b + res} - ${b} = ?`;
    }
  } else if (lv === 3) {
    // سطح ۳: ضرب پایه جدول ضرب
    const a = randInt(3, 9);
    const b = randInt(3, 9);
    answer = a * b;
    expression = `${a} × ${b} = ?`;
  } else if (lv === 4) {
    // سطح ۴: تقسیم دقیق (مقسوم‌علیه × خارج‌قسمت) و ضرب متوسط
    if (Math.random() < 0.55) {
      const divisor = randInt(3, 9);
      const quotient = randInt(4, 12);
      answer = quotient;
      expression = `${divisor * quotient} ÷ ${divisor} = ?`;
    } else {
      const a = randInt(6, 12);
      const b = randInt(4, 11);
      answer = a * b;
      expression = `${a} × ${b} = ?`;
    }
  } else if (lv === 5) {
    // سطح ۵: ترکیب ضرب و جمع
    const a = randInt(3, 9);
    const b = randInt(3, 8);
    const c = randInt(4, 22);
    answer = a * b + c;
    expression = `(${a} × ${b}) + ${c} = ?`;
  } else if (lv === 6) {
    // سطح ۶: ترکیب ضرب و تفریق (تضمین غیرمنفی بودن جواب)
    const a = randInt(4, 11);
    const b = randInt(4, 9);
    const prod = a * b;
    const c = randInt(3, Math.max(4, prod - 2));
    answer = prod - c;
    expression = `(${a} × ${b}) - ${c} = ?`;
  } else if (lv === 7) {
    // سطح ۷: تقسیم دقیق بزرگ‌تر یا جمع سه‌عددی
    if (Math.random() < 0.55) {
      const divisor = randInt(6, 12);
      const quotient = randInt(7, 15);
      answer = quotient;
      expression = `${divisor * quotient} ÷ ${divisor} = ?`;
    } else {
      const a = randInt(25, 65);
      const b = randInt(18, 49);
      const c = randInt(12, 35);
      answer = a + b + c;
      expression = `${a} + ${b} + ${c} = ?`;
    }
  } else {
    // سطح ۸ (سقف): ترکیب ضرب دورقمی در تک‌رقمی و جمع/تفریق
    const a = randInt(11, 16);
    const b = randInt(4, 8);
    const c = randInt(5, 25);
    if (Math.random() < 0.5) {
      answer = a * b + c;
      expression = `(${a} × ${b}) + ${c} = ?`;
    } else {
      answer = a * b - c;
      expression = `(${a} × ${b}) - ${c} = ?`;
    }
  }

  const safeAnswer = Math.max(0, Math.round(Number(answer)));
  const maxDigits = Math.max(3, String(safeAnswer).length + 1);
  const challengeId = generateUniqueId('math');

  const publicChallenge = {
    challengeId,
    type: 'math',
    expression,
    level: lv,
    maxDigits
  };

  const answerKey = {
    challengeId,
    type: 'math',
    answer: safeAnswer,
    correctAnswer: String(safeAnswer)
  };

  return {
    publicChallenge,
    answerKey
  };
}

// ==================== اعتبارسنجی پاسخ ریاضی ====================
export function evaluateMathAnswer(answerKey, rawUserAnswer) {
  if (!answerKey || answerKey.type !== 'math') return null;
  const clean = normalizeDigitsToEnglish(rawUserAnswer);
  if (!clean) {
    return {
      isCorrect: false,
      correctAnswer: String(answerKey.answer)
    };
  }
  const userNum = Number(clean);
  const expected = Number(answerKey.answer);
  return {
    isCorrect: Number.isFinite(userNum) && userNum === expected,
    correctAnswer: String(expected)
  };
}

// ==================== رندر معادله، نمایشگر عدد و کیبورد عددی ====================
export function renderMathChallenge(challenge, { locked = false } = {}) {
  if (!challenge) return;
  mathLocked = Boolean(locked);

  if (!locked) {
    mathGuardUntil = Date.now() + INPUT_GUARD_MS;
  }

  const exprEl = document.getElementById('math-expression');
  const displayEl = document.getElementById('math-input-display');
  const numpadEl = document.getElementById('math-numpad');

  if (exprEl) {
    exprEl.textContent = challenge.expression || '';
  }

  if (displayEl) {
    const val = normalizeDigitsToEnglish(state.match.mathInput || '');
    state.match.mathInput = val;
    if (val.length > 0) {
      displayEl.innerHTML = `<span class="text-3xl font-black text-cyan-300 tracking-widest">${val}</span>`;
    } else {
      displayEl.innerHTML = `<span class="text-slate-600 text-sm font-bold">${locked ? '...' : 'پاسخ'}</span>`;
    }
  }

  if (numpadEl) {
    numpadEl.classList.toggle('spectator-locked', locked);
    numpadEl.querySelectorAll('button[data-key]').forEach((btn) => {
      btn.disabled = locked;
    });
  }
}

function pulseDisplayError() {
  const displayEl = document.getElementById('math-input-display');
  if (!displayEl) return;
  displayEl.classList.remove('animate-shake', 'border-rose-500');
  void displayEl.offsetWidth;
  displayEl.classList.add('animate-shake', 'border-rose-500');
  setTimeout(() => {
    displayEl.classList.remove('border-rose-500');
  }, 450);
}

async function handleMathKeyInput(rawKey) {
  if (mathLocked) return;
  if (!state.match.active || state.match.phase !== 'playing' || state.match.game !== 'math') return;
  if (state.match.isOnline && !isMyOnlineTurn()) return;

  const challenge = state.match.currentChallenge;
  if (!challenge || challenge.type !== 'math') return;

  const maxDigits = Math.max(3, Number(challenge.maxDigits || 4));
  const key = rawKey.length === 1 ? normalizeDigitsToEnglish(rawKey) || rawKey : rawKey;
  let currentInput = normalizeDigitsToEnglish(state.match.mathInput || '');

  if (/^[0-9]$/.test(key)) {
    if (currentInput.length >= maxDigits) return;
    currentInput = currentInput === '0' ? key : currentInput + key;

    state.match.mathInput = currentInput;
    sfx.click();
    haptic('light');
    renderMathChallenge(challenge, { locked: false });
    return;
  }

  if (key === 'clear') {
    if (!currentInput) return;
    state.match.mathInput = '';
    sfx.click();
    renderMathChallenge(challenge, { locked: false });
    return;
  }

  if (key === 'back') {
    if (!currentInput) return;
    state.match.mathInput = currentInput.slice(0, -1);
    sfx.click();
    renderMathChallenge(challenge, { locked: false });
    return;
  }

  if (key === 'submit') {
    if (Date.now() < mathGuardUntil) return;

    if (!currentInput) {
      pulseDisplayError();
      return;
    }

    mathLocked = true;
    renderMathChallenge(challenge, { locked: true });

    if (mathAnswerCallback) {
      await mathAnswerCallback({
        matchId: state.match.matchId,
        challengeId: challenge.challengeId,
        userAnswer: currentInput
      });
    }
  }
}

export function bindMathEvents(onAnswerSubmit) {
  mathAnswerCallback = typeof onAnswerSubmit === 'function' ? onAnswerSubmit : null;

  const numpadEl = document.getElementById('math-numpad');
  if (numpadEl) {
    numpadEl.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-key]');
      if (!btn || btn.disabled) return;
      handleMathKeyInput(btn.dataset.key);
    });
  }

  document.addEventListener('keydown', (e) => {
    // جلوگیری از گرفتن کلیدهای کیبورد وقتی تمرکز روی فیلدهای متنی یا دکمه‌هاست
    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') {
      return;
    }

    if (
      state.screen !== 'game' ||
      !state.match.active ||
      state.match.phase !== 'playing' ||
      state.match.game !== 'math' ||
      mathLocked
    ) {
      return;
    }

    const digit = normalizeDigitsToEnglish(e.key);
    if (/^[0-9]$/.test(digit)) {
      e.preventDefault();
      handleMathKeyInput(digit);
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      handleMathKeyInput('back');
    } else if (e.key === 'Escape' || e.key === 'Delete') {
      e.preventDefault();
      handleMathKeyInput('clear');
    } else if (e.key === 'Enter') {
      e.preventDefault();
      handleMathKeyInput('submit');
    }
  });
}

// ==================== تصمیم‌گیری ربات هوشمند در بازی ریاضی (وابسته به سطح مسئله) ====================
export function pickMathBotAnswer(challenge, answerKey, difficulty = DEFAULT_BOT_DIFFICULTY) {
  const exact = Number(answerKey?.answer ?? 0);
  const diffCfg = BOT_DIFFICULTY[difficulty] || BOT_DIFFICULTY.normal;
  const lv = Number(challenge?.level || 1);
  const levelPenalty = Math.max(0, (lv - 2) * 0.045);
  const hitProb = Math.max(0.25, Math.min(0.96, diffCfg.baseAccuracy - levelPenalty));

  if (Math.random() < hitProb) {
    return { isCorrect: true, answer: String(exact) };
  }

  const delta = (Math.random() < 0.5 ? 1 : -1) * randInt(1, 5);
  const wrongVal = Math.max(0, exact + delta === exact ? exact + 2 : exact + delta);
  return { isCorrect: false, answer: String(wrongVal) };
}