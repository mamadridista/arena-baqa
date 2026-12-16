// ==================== منطق بازی کوییز (بارگذاری part1..5.json + بانک داخلی گسترده در صورت عدم دسترسی به فایل‌ها) ====================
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
import { sfx } from '../audio.js';
import { haptic } from '../telegram.js';

let quizAnswerCallback = null;
let quizGuardUntil = 0;

// بانک داخلی گسترده کوییز (وقتی part1..5.json در دسترس باشد، آن‌ها در اولویت اول قرار می‌گیرند)
const BUILTIN_QUIZ_QUESTIONS = [
  { id: 'b1', category: '🌍 جغرافیا', difficulty: 'easy', question: 'طولانی‌ترین رودخانه ایران کدام است؟', options: ['کارون', 'سفیدرود', 'زاینده‌رود', 'اترک'], correctIndex: 0 },
  { id: 'b2', category: '🌍 جغرافیا', difficulty: 'easy', question: 'پایتخت کشور ژاپن کدام شهر است؟', options: ['توکیو', 'کیوتو', 'اوزاکا', 'سئول'], correctIndex: 0 },
  { id: 'b3', category: '🔭 نجوم', difficulty: 'easy', question: 'بزرگ‌ترین سیاره منظومه شمسی کدام است؟', options: ['مشتری', 'زحل', 'اورانوس', 'نپتون'], correctIndex: 0 },
  { id: 'b4', category: '🔭 نجوم', difficulty: 'easy', question: 'نزدیک‌ترین ستاره به زمین کدام است؟', options: ['خورشید', 'شباهنگ', 'قطبی', 'آلفا قنطورس'], correctIndex: 0 },
  { id: 'b5', category: '🧪 علوم', difficulty: 'easy', question: 'نماد شیمیایی طلا چیست؟', options: ['Au', 'Ag', 'Fe', 'Cu'], correctIndex: 0 },
  { id: 'b6', category: '🧪 علوم', difficulty: 'easy', question: 'فرمول شیمیایی آب چیست؟', options: ['H2O', 'CO2', 'O2', 'NaCl'], correctIndex: 0 },
  { id: 'b7', category: '📚 ادبیات', difficulty: 'easy', question: 'سراینده شاهنامه کیست؟', options: ['فردوسی', 'حافظ', 'سعدی', 'نظامی'], correctIndex: 0 },
  { id: 'b8', category: '📚 ادبیات', difficulty: 'easy', question: 'نویسنده گلستان و بوستان کیست؟', options: ['سعدی', 'مولانا', 'خیام', 'عطار'], correctIndex: 0 },
  { id: 'b9', category: '⚽ ورزش', difficulty: 'easy', question: 'هر تیم فوتبال در زمین چند بازیکن اصلی دارد؟', options: ['۱۱ نفر', '۱۰ نفر', '۹ نفر', '۱۲ نفر'], correctIndex: 0 },
  { id: 'b10', category: '⚽ ورزش', difficulty: 'easy', question: 'مسابقات المپیک هر چند سال یک‌بار برگزار می‌شود؟', options: ['۴ سال', '۲ سال', '۳ سال', '۵ سال'], correctIndex: 0 },
  { id: 'b11', category: '🏛️ تاریخ', difficulty: 'medium', question: 'پایتخت هخامنشیان در فصل بهار و تابستان کدام شهر بود؟', options: ['تخت جمشید', 'شوش', 'همدان', 'ری'], correctIndex: 0 },
  { id: 'b12', category: '🏛️ تاریخ', difficulty: 'medium', question: 'دیوار بزرگ چین در کدام کشور قرار دارد؟', options: ['چین', 'مغولستان', 'کره جنوبی', 'ویتنام'], correctIndex: 0 },
  { id: 'b13', category: '💻 فناوری', difficulty: 'medium', question: 'مخفف HTML چیست؟', options: ['HyperText Markup Language', 'High Transfer Main Link', 'Hyperlink Text Mode Language', 'Home Tool Markup Language'], correctIndex: 0 },
  { id: 'b14', category: '💻 فناوری', difficulty: 'medium', question: 'هر بایت معادل چند بیت است؟', options: ['۸ بیت', '۴ بیت', '۱۶ بیت', '۱۰ بیت'], correctIndex: 0 },
  { id: 'b15', category: '🌿 زیست‌شناسی', difficulty: 'medium', question: 'کدام اندام بدن انسان خون را پمپاژ می‌کند؟', options: ['قلب', 'شش', 'کبد', 'کلیه'], correctIndex: 0 },
  { id: 'b16', category: '🌿 زیست‌شناسی', difficulty: 'medium', question: 'گیاهان برای فتوسنتز کدام گاز را جذب می‌کنند؟', options: ['دی‌اکسید کربن', 'اکسیژن', 'نیتروژن', 'هیدروژن'], correctIndex: 0 },
  { id: 'b17', category: '🌍 جغرافیا', difficulty: 'medium', question: 'عمیق‌ترین اقیانوس جهان کدام است؟', options: ['آرام', 'اطلس', 'هند', 'منجمد شمالی'], correctIndex: 0 },
  { id: 'b18', category: '🌍 جغرافیا', difficulty: 'medium', question: 'بزرگ‌ترین کشور جهان از نظر مساحت کدام است؟', options: ['روسیه', 'کانادا', 'چین', 'آمریکا'], correctIndex: 0 },
  { id: 'b19', category: '🧪 علوم', difficulty: 'hard', question: 'سخت‌ترین کانی طبیعی شناخته شده چیست؟', options: ['الماس', 'کوارتز', 'توپاز', 'فلوریت'], correctIndex: 0 },
  { id: 'b20', category: '🧪 علوم', difficulty: 'hard', question: 'سرعت نور در خلأ تقریباً چقدر است؟', options: ['۳۰۰ هزار کیلومتر بر ثانیه', '۱۵۰ هزار کیلومتر بر ثانیه', '۳۰ هزار کیلومتر بر ثانیه', '۱ میلیون کیلومتر بر ثانیه'], correctIndex: 0 },
  { id: 'b21', category: '🔭 نجوم', difficulty: 'hard', question: 'کدام سیاره بیشترین تعداد قمر تاییدشده را دارد؟', options: ['زحل', 'عطارد', 'زهره', 'مریخ'], correctIndex: 0 },
  { id: 'b22', category: '📚 ادبیات', difficulty: 'hard', question: 'مثنوی معنوی اثر کیست؟', options: ['مولانا', 'حافظ', 'سعدی', 'خاقانی'], correctIndex: 0 },
  { id: 'b23', category: '🎬 هنر و سینما', difficulty: 'hard', question: 'فیلم «جدایی نادر از سیمین» ساخته کیست؟', options: ['اصغر فرهادی', 'عباس کیارستمی', 'مجید مجیدی', 'بهرام بیضایی'], correctIndex: 0 },
  { id: 'b24', category: '🧠 اطلاعات عمومی', difficulty: 'hard', question: 'چند ضلعی با هشت ضلع چه نام دارد؟', options: ['هشت‌ضلعی', 'هفت‌ضلعی', 'شش‌ضلعی', 'ده‌ضلعی'], correctIndex: 0 }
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

  if (Number.isInteger(rawItem?.correctIndex) && rawItem.correctIndex >= 0 && rawItem.correctIndex < opts.length) {
    return rawItem.correctIndex;
  }

  if (typeof rawItem?.correctIndex === 'string' && rawItem.correctIndex.trim() !== '') {
    const parsedNum = Number(rawItem.correctIndex);
    if (Number.isInteger(parsedNum) && parsedNum >= 0 && parsedNum < opts.length) {
      return parsedNum;
    }
    const matchedByStr = normOpts.findIndex((o) => o === normalizeText(rawItem.correctIndex));
    if (matchedByStr >= 0) return matchedByStr;
  }

  const textAnswer = rawItem?.correct ?? rawItem?.answer ?? rawItem?.correctAnswer ?? '';
  if (textAnswer !== '') {
    const normAns = normalizeText(textAnswer);
    const exactMatch = normOpts.findIndex((o) => o === normAns);
    if (exactMatch >= 0) return exactMatch;

    const letterMap = {
      'الف': 0, 'ا': 0, 'ب': 1, 'ج': 2, 'د': 3,
      '1': 0, '2': 1, '3': 2, '4': 3,
      '۱': 0, '۲': 1, '۳': 2, '۴': 3
    };
    if (Object.prototype.hasOwnProperty.call(letterMap, normAns) && letterMap[normAns] < opts.length) {
      return letterMap[normAns];
    }
  }

  return -1;
}

function validateAndNormalizeQuizItem(rawItem, stableId) {
  if (!rawItem || typeof rawItem !== 'object') return null;

  const qStr = String(rawItem.question ?? rawItem.q ?? rawItem.text ?? '').trim();
  if (!qStr) return null;

  const rawOptions = Array.isArray(rawItem.options)
    ? rawItem.options
    : Array.isArray(rawItem.choices)
    ? rawItem.choices
    : null;

  if (!rawOptions || rawOptions.length < 2) return null;

  const opts = rawOptions.slice(0, 4).map((o) => String(o ?? '').trim());
  const normalizedOpts = opts.map(normalizeText);
  if (normalizedOpts.some((o) => !o)) return null;
  if (new Set(normalizedOpts).size < opts.length) return null;

  const resolvedIdx = resolveCorrectOptionIndex(rawItem, opts);
  if (resolvedIdx < 0 || resolvedIdx >= opts.length) return null;

  const validDiffs = ['easy', 'medium', 'hard'];
  const difficulty = validDiffs.includes(rawItem.difficulty)
    ? rawItem.difficulty
    : stableId.startsWith('p1_') || stableId.startsWith('p2_')
    ? 'easy'
    : stableId.startsWith('p3_') || stableId.startsWith('p4_')
    ? 'medium'
    : 'hard';

  return {
    stableId,
    category: String(rawItem.category || rawItem.topic || '🧠 عمومی').trim(),
    difficulty,
    question: qStr,
    options: opts,
    correctIndex: resolvedIdx
  };
}

// ... existing code ...
async function fetchQuizJsonWithFallback(partKey) {
  const candidateUrls = [
    new URL(`../../data/quiz/${partKey}.json`, import.meta.url).href,
    `./data/quiz/${partKey}.json`,
    `data/quiz/${partKey}.json`,
    `./survival-arena/data/quiz/${partKey}.json`
  ];

  for (const url of candidateUrls) {
    try {
      const res = await fetch(url, { cache: 'default' });
      if (!res.ok) continue;
      const parsedJson = await res.json();
      const list = Array.isArray(parsedJson)
        ? parsedJson
        : Array.isArray(parsedJson?.questions)
        ? parsedJson.questions
        : null;
      if (list && list.length > 0) {
        return list;
      }
    } catch (e) {}
  }
  return null;
}

async function loadQuizPart(partNumber) {
  const partKey = `part${partNumber}`;
  if (state.dataCache.quizLoadedParts[partKey]) {
    return;
  }

  const list = await fetchQuizJsonWithFallback(partKey);
  if (!list) return;

  const seenQuestions = new Set(
    state.dataCache.quizBank.map((q) => normalizeText(q.question))
  );

  list.forEach((item, idx) => {
    const stableId = `p${partNumber}_${idx}`;
    const validated = validateAndNormalizeQuizItem(item, stableId);
    if (!validated) return;

    const qNorm = normalizeText(validated.question);
    if (seenQuestions.has(qNorm)) return;
    seenQuestions.add(qNorm);

    state.dataCache.quizBank.push(validated);
  });

  state.dataCache.quizBank.sort((a, b) => a.stableId.localeCompare(b.stableId));
  state.dataCache.quizLoadedParts[partKey] = true;
}

export async function ensureQuizDataLoaded() {
  const totalParts = GAME_MODES.quiz.totalParts || 5;
  const tasks = [];
  for (let p = 1; p <= totalParts; p++) {
    tasks.push(loadQuizPart(p));
  }
  await Promise.all(tasks);

  if (state.dataCache.quizBank.length === 0) {
    BUILTIN_QUIZ_QUESTIONS.forEach((q) => {
      const item = validateAndNormalizeQuizItem(q, q.id);
      if (item) state.dataCache.quizBank.push(item);
    });
  }

  return {
    bankSize: state.dataCache.quizBank.length
  };
}

export async function createQuizChallenge(
  usedIds = [],
  { round = 1, lastCategory = '' } = {}
) {
  await ensureQuizDataLoaded();

  const bank = state.dataCache.quizBank;
  const usedSet = new Set((usedIds || []).map(String));
  let candidates = bank.filter((q) => !usedSet.has(String(q.stableId)));

  if (candidates.length === 0) {
    usedIds.length = 0;
    candidates = [...bank];
  }

  const targetDiff = round <= 1 ? 'easy' : round === 2 ? 'medium' : 'hard';
  const diffPool = candidates.filter((q) => q.difficulty === targetDiff);
  if (diffPool.length >= 3) {
    candidates = diffPool;
  }

  if (lastCategory) {
    const differentCatPool = candidates.filter((q) => q.category !== lastCategory);
    if (differentCatPool.length > 0) {
      candidates = differentCatPool;
    }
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

  const publicChallenge = {
    challengeId,
    type: 'quiz',
    questionId: chosen.stableId,
    category: chosen.category,
    difficulty: chosen.difficulty,
    question: chosen.question,
    options: shuffled.map((o) => o.text)
  };

  const answerKey = {
    challengeId,
    type: 'quiz',
    correctIndex: safeCorrectIndex,
    correctAnswer: shuffled[safeCorrectIndex]?.text || chosen.options[0]
  };

  return {
    publicChallenge,
    answerKey,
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

  if (catBadge) catBadge.textContent = challenge.category || '🧠 عمومی';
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
