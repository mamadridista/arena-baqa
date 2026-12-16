// ==================== منطق بازی کوییز (بارگذاری ۵۰۰ سؤال از data/quiz/part1..5.json) ====================
import {
  GAME_MODES,
  INPUT_GUARD_MS,
  BOT_DIFFICULTY,
  DEFAULT_BOT_DIFFICULTY,
  escapeHtml,
  generateUniqueId
} from '../config.js';
import { state } from '../state.js';
import { shuffleArray } from '../core/RoundManager.js';

let quizAnswerCallback = null;
let quizGuardUntil = 0;

const BUILTIN_QUIZ_QUESTIONS = [
  { id: 'b1', category: '🌍 جغرافیا', difficulty: 'easy', question: 'طولانی‌ترین رودخانه ایران کدام است؟', options: ['کارون', 'سفیدرود', 'زاینده‌رود', 'اترک'], correctIndex: 0 },
  { id: 'b2', category: '🔭 نجوم', difficulty: 'easy', question: 'بزرگ‌ترین سیاره منظومه شمسی کدام است؟', options: ['مشتری', 'زحل', 'اورانوس', 'نپتون'], correctIndex: 0 }
];

function normalizeText(text) {
  return String(text ?? '')
    .trim()
    .replace(/[\u200c\s]+/g, ' ')
    .replace(/[ي]/g, 'ی')
    .replace(/[ك]/g, 'ک')
    .replace(/[أإآ]/g, 'ا');
}

function resolveCorrectOptionIndex(rawItem, opts) {
  const normOpts = opts.map(normalizeText);

  // بررسی تمام کلیدهای رایج عددی (0 تا 3) برای اندیس پاسخ صحیح
  const numericCandidates = [
    rawItem?.correctIndex,
    rawItem?.correct_index,
    rawItem?.answerIndex,
    rawItem?.answer_index,
    rawItem?.ans,
    rawItem?.a,
    rawItem?.answer,
    rawItem?.correct,
    rawItem?.correctOption,
    rawItem?.idx,
    rawItem?.index
  ];

  for (const val of numericCandidates) {
    if (val === undefined || val === null || val === '') continue;
    if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val < opts.length) {
      return val;
    }
    if (typeof val === 'string' && /^\s*\d+\s*$/.test(val)) {
      const n = Number(val.trim());
      if (Number.isInteger(n) && n >= 0 && n < opts.length) {
        return n;
      }
    }
  }

  // بررسی تطابق متنی پاسخ با گزینه‌ها یا حروف الف/ب/ج/د
  const textCandidates = [
    rawItem?.correct,
    rawItem?.answer,
    rawItem?.correctAnswer,
    rawItem?.ans,
    rawItem?.a,
    rawItem?.correctIndex
  ];

  const letterMap = {
    'الف': 0, 'ا': 0, 'ب': 1, 'ج': 2, 'د': 3,
    'a': 0, 'b': 1, 'c': 2, 'd': 3,
    '۱': 0, '۲': 1, '۳': 2, '۴': 3
  };

  for (const rawAns of textCandidates) {
    if (rawAns === undefined || rawAns === null || rawAns === '') continue;
    const normAns = normalizeText(rawAns);
    const exactMatch = normOpts.findIndex((o) => o === normAns);
    if (exactMatch >= 0) return exactMatch;

    const lower = normAns.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(letterMap, lower) && letterMap[lower] < opts.length) {
      return letterMap[lower];
    }
  }

  return -1;
}

function validateAndNormalizeQuizItem(rawItem, stableId) {
  if (!rawItem || typeof rawItem !== 'object') return null;

  // پشتیبانی کامل از ساختار آرایه‌ای فشرده (آرایه ۶تایی، ۵تایی یا تودرتو)
  if (Array.isArray(rawItem)) {
    const nestedOptIdx = rawItem.findIndex((el) => Array.isArray(el) && el.length >= 2);
    if (nestedOptIdx >= 0) {
      const optsArr = rawItem[nestedOptIdx];
      const remaining = rawItem.filter((_, i) => i !== nestedOptIdx);
      const numVal = remaining.find(
        (v) =>
          (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < optsArr.length) ||
          (typeof v === 'string' && /^\s*[0-3]\s*$/.test(v))
      );
      const strVals = remaining
        .filter((v) => typeof v === 'string' && !/^\s*[0-3]\s*$/.test(v))
        .map((v) => v.trim())
        .filter(Boolean);
      const qVal = strVals.find((s) => s.includes('؟') || s.includes('?')) || strVals[0] || '';
      const catVal = strVals.find((s) => s !== qVal) || '🧠 عمومی';
      rawItem = {
        question: qVal,
        options: optsArr,
        correctIndex: numVal !== undefined ? Number(numVal) : 0,
        category: catVal
      };
    } else if (rawItem.length >= 6) {
      const el0 = String(rawItem[0] ?? '').trim();
      const el1 = String(rawItem[1] ?? '').trim();
      const el5 = rawItem[5];
      const lastIsIndex =
        (typeof el5 === 'number' && Number.isInteger(el5) && el5 >= 0 && el5 <= 3) ||
        (typeof el5 === 'string' && /^\s*[0-3]\s*$/.test(el5));

      if (lastIsIndex) {
        // فرمت: [سؤال، گزینه۰، گزینه۱، گزینه۲، گزینه۳، شماره_جواب]
        rawItem = {
          category: '🧠 عمومی',
          question: el0,
          options: [rawItem[1], rawItem[2], rawItem[3], rawItem[4]],
          correctIndex: Number(el5)
        };
      } else if (el0.includes('؟') || el0.includes('?')) {
        // فرمت: [سؤال، گزینه_صحیح، غلط۱، غلط۲، غلط۳، دسته‌بندی]
        rawItem = {
          category: String(el5 || '🧠 عمومی').trim(),
          question: el0,
          options: [rawItem[1], rawItem[2], rawItem[3], rawItem[4]],
          correctIndex: 0
        };
      } else {
        // فرمت: [دسته‌بندی، سؤال، گزینه_صحیح، غلط۱، غلط۲، غلط۳]
        rawItem = {
          category: el0 || '🧠 عمومی',
          question: el1,
          options: [rawItem[2], rawItem[3], rawItem[4], rawItem[5]],
          correctIndex: 0
        };
      }
    } else if (rawItem.length === 5) {
      // فرمت: [سؤال، گزینه_صحیح، غلط۱، غلط۲، غلط۳]
      rawItem = {
        category: '🧠 عمومی',
        question: String(rawItem[0] ?? '').trim(),
        options: [rawItem[1], rawItem[2], rawItem[3], rawItem[4]],
        correctIndex: 0
      };
    } else {
      return null;
    }
  }

  const qStr = String(
    rawItem.question ?? rawItem.q ?? rawItem.text ?? rawItem.title ?? rawItem.prompt ?? ''
  ).trim();

  const rawOptions =
    rawItem.options ?? rawItem.o ?? rawItem.opts ?? rawItem.choices ?? rawItem.answers;

  if (!qStr || !Array.isArray(rawOptions) || rawOptions.length < 2) return null;

  const opts = rawOptions.slice(0, 4).map((o) => String(o ?? '').trim());
  if (opts.some((o) => !o)) return null;

  const resolvedIdx = resolveCorrectOptionIndex(rawItem, opts);
  if (resolvedIdx < 0 || resolvedIdx >= opts.length) return null;

  const validDiffs = ['easy', 'medium', 'hard'];
  const rawDiff = rawItem.difficulty ?? rawItem.diff ?? rawItem.d ?? rawItem.level;
  const difficulty = validDiffs.includes(rawDiff) ? rawDiff : 'medium';

  return {
    stableId,
    category: String(
      rawItem.category ?? rawItem.cat ?? rawItem.c ?? rawItem.topic ?? rawItem.subject ?? '🧠 عمومی'
    ).trim(),
    difficulty,
    question: qStr,
    options: opts,
    correctIndex: resolvedIdx
  };
}

function extractQuizArrayFromJson(parsedJson) {
  if (Array.isArray(parsedJson)) return parsedJson;
  if (!parsedJson || typeof parsedJson !== 'object') return null;
  if (Array.isArray(parsedJson.questions)) return parsedJson.questions;
  if (Array.isArray(parsedJson.items)) return parsedJson.items;
  if (Array.isArray(parsedJson.data)) return parsedJson.data;
  // اگر کلید دلخواه دیگری مثل part1 آرایه داشت
  for (const val of Object.values(parsedJson)) {
    if (Array.isArray(val) && val.length > 0) return val;
  }
  return null;
}

async function fetchQuizJsonWithFallback(partKey) {
  const candidateUrls = [
    new URL(`../../data/quiz/${partKey}.json`, import.meta.url).href,
    `./data/quiz/${partKey}.json`,
    `/arena-baqa/data/quiz/${partKey}.json`,
    `data/quiz/${partKey}.json`
  ];

  const errors = [];
  for (const url of candidateUrls) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) {
        errors.push(`${res.status}`);
        continue;
      }
      const parsedJson = await res.json();
      const list = extractQuizArrayFromJson(parsedJson);
      if (list && list.length > 0) {
        return list;
      }
      errors.push('empty');
    } catch (e) {
      errors.push('err');
    }
  }
  state.dataCache.quizDebugError = errors.join('/');
  return null;
}

async function loadQuizPart(partNumber) {
  const partKey = `part${partNumber}`;
  if (state.dataCache.quizLoadedParts[partKey]) return;

  const list = await fetchQuizJsonWithFallback(partKey);
  if (!list) return;

  const seenQuestions = new Set(state.dataCache.quizBank.map((q) => normalizeText(q.question)));
  let addedCount = 0;

  list.forEach((item, idx) => {
    const stableId = `p${partNumber}_${idx}`;
    const validated = validateAndNormalizeQuizItem(item, stableId);
    if (!validated) return;

    const qNorm = normalizeText(validated.question);
    if (seenQuestions.has(qNorm)) return;
    seenQuestions.add(qNorm);

    state.dataCache.quizBank.push(validated);
    addedCount++;
  });

  if (addedCount === 0 && list.length > 0) {
    const sampleKeys =
      list[0] && typeof list[0] === 'object' ? Object.keys(list[0]).join(',') : typeof list[0];
    state.dataCache.quizDebugError = `schema:${sampleKeys}`;
    console.warn(`Quiz ${partKey} loaded ${list.length} items but 0 matched schema. Sample:`, list[0]);
    return;
  }

  state.dataCache.quizDebugError = '';
  state.dataCache.quizBank.sort((a, b) => a.stableId.localeCompare(b.stableId));
  state.dataCache.quizLoadedParts[partKey] = true;
}

export async function ensureQuizDataLoaded() {
  const totalParts = GAME_MODES.quiz.totalParts || 5;
  await Promise.all(Array.from({ length: totalParts }, (_, i) => loadQuizPart(i + 1)));

  if (state.dataCache.quizBank.length === 0) {
    BUILTIN_QUIZ_QUESTIONS.forEach((q) => {
      const item = validateAndNormalizeQuizItem(q, q.id);
      if (item) state.dataCache.quizBank.push(item);
    });
  }

  return { bankSize: state.dataCache.quizBank.length };
}

export async function createQuizChallenge(usedIds = [], { round = 1, lastCategory = '' } = {}) {
  await ensureQuizDataLoaded();

  const bank = state.dataCache.quizBank;
  const usedSet = new Set((usedIds || []).map(String));
  let candidates = bank.filter((q) => !usedSet.has(String(q.stableId)));

  if (candidates.length === 0) {
    usedIds.length = 0;
    candidates = [...bank];
  }

  if (lastCategory) {
    const differentCatPool = candidates.filter((q) => q.category !== lastCategory);
    if (differentCatPool.length > 0) candidates = differentCatPool;
  }

  const chosen = candidates[Math.floor(Math.random() * candidates.length)] || bank[0];
  usedIds.push(chosen.stableId);

  const taggedOptions = chosen.options.map((text, idx) => ({
    text,
    isCorrect: idx === chosen.correctIndex
  }));
  const shuffled = shuffleArray(taggedOptions);
  const newCorrectIndex = shuffled.findIndex((o) => o.isCorrect);
  const safeCorrectIndex = newCorrectIndex >= 0 ? newCorrectIndex : 0;
  const challengeId = generateUniqueId('quiz');

  return {
    publicChallenge: {
      challengeId,
      type: 'quiz',
      questionId: chosen.stableId,
      category: chosen.category,
      difficulty: chosen.difficulty,
      question: chosen.question,
      options: shuffled.map((o) => o.text)
    },
    answerKey: {
      challengeId,
      type: 'quiz',
      correctIndex: safeCorrectIndex,
      correctAnswer: shuffled[safeCorrectIndex]?.text || chosen.options[0]
    },
    category: chosen.category
  };
}

export function evaluateQuizAnswer(answerKey, chosenIndex) {
  if (!answerKey || answerKey.type !== 'quiz') return null;
  const idx = Number(chosenIndex);
  const isCorrect = Number.isInteger(idx) && idx === Number(answerKey.correctIndex);
  return {
    isCorrect,
    correctIndex: Number(answerKey.correctIndex),
    correctAnswer: answerKey.correctAnswer || ''
  };
}

export function renderQuizChallenge(
  challenge,
  { locked = false, selectedIndex = null, revealCorrectIndex = null } = {}
) {
  if (!challenge) return;

  const catBadge = document.getElementById('quiz-category-badge');
  const qText = document.getElementById('quiz-question-text');
  const grid = document.getElementById('quiz-options-grid');
  if (!grid) return;

  if (!locked && revealCorrectIndex === null) {
    quizGuardUntil = Date.now() + INPUT_GUARD_MS;
  }

  if (catBadge) {
    const dbg = state.dataCache.quizDebugError ? ` (${state.dataCache.quizDebugError})` : '';
    catBadge.textContent = `${challenge.category || '🧠 عمومی'}${dbg}`;
  }
  if (qText) qText.textContent = challenge.question || '';

  const letters = ['۱', '۲', '۳', '۴'];
  const options = Array.isArray(challenge.options) ? challenge.options.slice(0, 4) : [];

  grid.innerHTML = options
    .map((optText, idx) => {
      const isSelected = selectedIndex === idx;
      const isRevealedCorrect = revealCorrectIndex !== null && idx === Number(revealCorrectIndex);

      let btnStyle =
        'border-slate-700/90 bg-slate-900/90 hover:border-cyan-400/70 hover:bg-slate-800/90 text-white';
      let badgeStyle = 'bg-slate-800 text-cyan-300 border-slate-700';

      if (revealCorrectIndex !== null) {
        if (isRevealedCorrect) {
          btnStyle = 'border-emerald-400 bg-emerald-500/20 text-emerald-100';
          badgeStyle = 'bg-emerald-500 text-slate-950 border-emerald-300';
        } else if (isSelected && !isRevealedCorrect) {
          btnStyle = 'border-rose-500 bg-rose-500/20 text-rose-100 animate-shake';
          badgeStyle = 'bg-rose-500 text-white border-rose-300';
        } else {
          btnStyle = 'border-slate-800/70 bg-slate-950/60 text-slate-500';
          badgeStyle = 'bg-slate-900 text-slate-600 border-slate-800';
        }
      } else if (isSelected) {
        btnStyle = 'border-cyan-400 bg-cyan-500/20 text-white';
      }

      const disabledAttr = locked || revealCorrectIndex !== null || isSelected ? 'disabled' : '';
      const lockCls = locked && !revealCorrectIndex ? 'spectator-locked' : '';

      return `
        <button
          type="button"
          data-opt-idx="${idx}"
          ${disabledAttr}
          class="option-btn ${lockCls} w-full text-right p-3.5 rounded-2xl border ${btnStyle} flex items-center gap-3 shadow-sm"
        >
          <span class="w-8 h-8 rounded-xl border ${badgeStyle} text-xs font-black flex items-center justify-center shrink-0">
            ${letters[idx] || idx + 1}
          </span>
          <span class="text-sm sm:text-base font-bold leading-snug flex-1">${escapeHtml(optText)}</span>
        </button>
      `;
    })
    .join('');
}

export function bindQuizEvents(onAnswerSubmit) {
  quizAnswerCallback = typeof onAnswerSubmit === 'function' ? onAnswerSubmit : null;

  const grid = document.getElementById('quiz-options-grid');
  if (!grid) return;

  grid.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-opt-idx]');
    if (!btn || btn.disabled) return;
    if (Date.now() < quizGuardUntil) return;

    const chosenIdx = Number(btn.dataset.optIdx);
    const challenge = state.match.currentChallenge;
    if (!challenge || challenge.type !== 'quiz') return;

    renderQuizChallenge(challenge, {
      locked: true,
      selectedIndex: chosenIdx,
      revealCorrectIndex: null
    });

    if (quizAnswerCallback) {
      await quizAnswerCallback({
        matchId: state.match.matchId,
        challengeId: challenge.challengeId,
        chosenIndex: chosenIdx
      });
    }
  });
}

export function pickQuizBotAnswer(challenge, answerKey, difficulty = DEFAULT_BOT_DIFFICULTY) {
  if (!challenge || !Array.isArray(challenge.options) || !answerKey) return 0;

  const diffCfg = BOT_DIFFICULTY[difficulty] || BOT_DIFFICULTY.normal;
  const qPenalty =
    challenge.difficulty === 'hard' ? -0.14 : challenge.difficulty === 'medium' ? -0.05 : 0.06;
  const finalProb = Math.max(0.25, Math.min(0.95, diffCfg.baseAccuracy + qPenalty));

  if (Math.random() < finalProb) {
    return Number(answerKey.correctIndex);
  }

  const wrongIndices = [0, 1, 2, 3].filter((i) => i !== Number(answerKey.correctIndex));
  return wrongIndices[Math.floor(Math.random() * wrongIndices.length)] ?? 0;
}
