// ==================== منطق بازی پنجم: جاسوس کلمات (بانک گسترده معماها در ۳ سطح دشواری + ضدتکرار) ====================
import {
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

// بانک گسترده معماهای بازبینی‌شده در ۳ سطح دشواری (easy | medium | hard)
export const SPY_PUZZLES = [
  // ===== سطح آسان (Easy — روابط عمومی و شفاف) =====
  { id: 0, difficulty: 'easy', relation: 'فصل‌های سال', trio: ['بهار', 'پاییز', 'زمستان'], spy: 'مهر' },
  { id: 1, difficulty: 'easy', relation: 'مرکبات', trio: ['پرتقال', 'نارنگی', 'لیمو'], spy: 'سیب' },
  { id: 2, difficulty: 'easy', relation: 'رنگ‌های اصلی', trio: ['قرمز', 'آبی', 'زرد'], spy: 'سبز' },
  { id: 3, difficulty: 'easy', relation: 'قاره‌های جهان', trio: ['آسیا', 'اروپا', 'آفریقا'], spy: 'گرینلند' },
  { id: 4, difficulty: 'easy', relation: 'ورزش‌های توپی', trio: ['فوتبال', 'بسکتبال', 'والیبال'], spy: 'کشتی' },
  { id: 5, difficulty: 'easy', relation: 'واحدهای اندازه‌گیری طول', trio: ['متر', 'کیلومتر', 'سانتی‌متر'], spy: 'کیلوگرم' },
  { id: 6, difficulty: 'easy', relation: 'ماه‌های فصل بهار', trio: ['فروردین', 'اردیبهشت', 'خرداد'], spy: 'تیر' },
  { id: 7, difficulty: 'easy', relation: 'انواع نان سنتی ایرانی', trio: ['سنگک', 'بربری', 'لواش'], spy: 'باقلوا' },
  { id: 8, difficulty: 'easy', relation: 'حس‌های پنج‌گانه انسان', trio: ['بینایی', 'شنوایی', 'بویایی'], spy: 'تخیل' },
  { id: 9, difficulty: 'easy', relation: 'وسیله‌های نقلیه ریلی', trio: ['قطار', 'مترو', 'تراموا'], spy: 'اتوبوس' },
  { id: 10, difficulty: 'easy', relation: 'غذاهای سنتی ایران', trio: ['قرمه‌سبزی', 'فسنجان', 'دیزی'], spy: 'پیتزا' },
  { id: 11, difficulty: 'easy', relation: 'ادویه‌جات', trio: ['زعفران', 'دارچین', 'زردچوبه'], spy: 'کرفس' },
  { id: 12, difficulty: 'easy', relation: 'واحدهای پول', trio: ['یورو', 'دلار', 'ین'], spy: 'وات' },
  { id: 13, difficulty: 'easy', relation: 'مهره‌های شطرنج', trio: ['وزیر', 'رخ', 'فیل'], spy: 'تاس' },
  { id: 14, difficulty: 'easy', relation: 'ابزارهای نجاری', trio: ['اره', 'چکش', 'رنده'], spy: 'ملاقه' },
  { id: 15, difficulty: 'easy', relation: 'اشکال هندسی مسطح', trio: ['مربع', 'مثلث', 'دایره'], spy: 'مکعب' },
  { id: 16, difficulty: 'easy', relation: 'کشورهای آسیای شرقی', trio: ['ژاپن', 'کره جنوبی', 'چین'], spy: 'نروژ' },
  { id: 17, difficulty: 'easy', relation: 'میوه‌های تابستانی', trio: ['هندوانه', 'خربزه', 'هلو'], spy: 'شلغم' },
  { id: 18, difficulty: 'easy', relation: 'لوازم نوشت‌افزار', trio: ['مداد', 'خودکار', 'پاک‌کن'], spy: 'ماهیتابه' },
  { id: 19, difficulty: 'easy', relation: 'نوشیدنی‌های داغ', trio: ['چای', 'قهوه', 'دمنوش'], spy: 'دوغ' },
  { id: 20, difficulty: 'easy', relation: 'روزهای هفته', trio: ['شنبه', 'دوشنبه', 'چهارشنبه'], spy: 'مرداد' },
  { id: 21, difficulty: 'easy', relation: 'لباس‌های زمستانی', trio: ['کاپشن', 'شال‌گردن', 'دستکش'], spy: 'مایو' },
  { id: 22, difficulty: 'easy', relation: 'سازهای کوبه‌ای', trio: ['دف', 'تمبک', 'دایره'], spy: 'ویولن' },
  { id: 23, difficulty: 'easy', relation: 'عضوهای صورت', trio: ['چشم', 'بینی', 'لب'], spy: 'زانو' },

  // ===== سطح متوسط (Medium — روابط مفهومی و دانش عمومی) =====
  { id: 24, difficulty: 'medium', relation: 'سیاره‌های منظومه شمسی', trio: ['مریخ', 'زحل', 'مشتری'], spy: 'ماه' },
  { id: 25, difficulty: 'medium', relation: 'شاعران کلاسیک ایران', trio: ['حافظ', 'سعدی', 'فردوسی'], spy: 'ابن‌سینا' },
  { id: 26, difficulty: 'medium', relation: 'پایتخت‌های اروپایی', trio: ['پاریس', 'رم', 'برلین'], spy: 'استانبول' },
  { id: 27, difficulty: 'medium', relation: 'پستانداران دریایی', trio: ['دلفین', 'نهنگ', 'فک'], spy: 'کوسه' },
  { id: 28, difficulty: 'medium', relation: 'سازهای زهی ایرانی', trio: ['تار', 'سه‌تار', 'کمانچه'], spy: 'نی' },
  { id: 29, difficulty: 'medium', relation: 'نرم‌افزارهای مرورگر وب', trio: ['کروم', 'فایرفاکس', 'سافاری'], spy: 'تلگرام' },
  { id: 30, difficulty: 'medium', relation: 'آثار معماری اصفهان', trio: ['سی‌وسه‌پل', 'عالی‌قاپو', 'چهل‌ستون'], spy: 'تخت جمشید' },
  { id: 31, difficulty: 'medium', relation: 'زبان‌های برنامه‌نویسی', trio: ['پایتون', 'جاوااسکریپت', 'کاتلین'], spy: 'فتوشاپ' },
  { id: 32, difficulty: 'medium', relation: 'جانوران شب‌زی', trio: ['جغد', 'خفاش', 'جوجه‌تیغی'], spy: 'عقاب' },
  { id: 33, difficulty: 'medium', relation: 'نویسندگان کلاسیک جهان', trio: ['داستایوفسکی', 'ویکتور هوگو', 'تولستوی'], spy: 'بتهوون' },
  { id: 34, difficulty: 'medium', relation: 'اعضای دستگاه گوارش', trio: ['معده', 'مری', 'روده'], spy: 'ریه' },
  { id: 35, difficulty: 'medium', relation: 'دانشمندان فیزیک', trio: ['اینشتین', 'نیوتن', 'تسلا'], spy: 'پیکاسو' },
  { id: 36, difficulty: 'medium', relation: 'پرندگان بدون پرواز', trio: ['پنگوئن', 'شترمرغ', 'کیوی'], spy: 'فلامینگو' },
  { id: 37, difficulty: 'medium', relation: 'سیستم‌عامل‌ها', trio: ['اندروید', 'ویندوز', 'لینوکس'], spy: 'اینستاگرام' },
  { id: 38, difficulty: 'medium', relation: 'رودخانه‌های ایران', trio: ['کارون', 'زاینده‌رود', 'سفیدرود'], spy: 'نیل' },
  { id: 39, difficulty: 'medium', relation: 'قهرمانان جام جهانی فوتبال', trio: ['برزیل', 'آرژانتین', 'فرانسه'], spy: 'هلند' },
  { id: 40, difficulty: 'medium', relation: 'فیلم‌های اصغر فرهادی', trio: ['جدایی نادر از سیمین', 'فروشنده', 'درباره الی'], spy: 'بچه‌های آسمان' },
  { id: 41, difficulty: 'medium', relation: 'مراکز استان‌های کویری ایران', trio: ['یزد', 'کرمان', 'سمنان'], spy: 'رشت' },
  { id: 42, difficulty: 'medium', relation: 'دریاچه‌های ایران', trio: ['ارومیه', 'هامون', 'مهارلو'], spy: 'خزر' },
  { id: 43, difficulty: 'medium', relation: 'مخترعان و نوآوران بزرگ', trio: ['ادیسون', 'گراهام بل', 'مارکونی'], spy: 'رامبراند' },
  { id: 44, difficulty: 'medium', relation: 'تنگه‌های مهم جهان', trio: ['هرمز', 'جبل‌الطارق', 'مالاکا'], spy: 'گالاپاگوس' },
  { id: 45, difficulty: 'medium', relation: 'سازهای بادی چوبی/برنجی', trio: ['فلوت', 'ترومپت', 'ساکسیفون'], spy: 'پیانو' },
  { id: 46, difficulty: 'medium', relation: 'کتاب‌های مشهور فارسی', trio: ['شاهنامه', 'گلستان', 'بوستان'], spy: 'بینوایان' },
  { id: 47, difficulty: 'medium', relation: 'مرکزهای تاریخی استان فارس', trio: ['شیراز', 'فسا', 'کازرون'], spy: 'زنجان' },

  // ===== سطح سخت (Hard — نیازمند دقت علمی، تاریخی یا مفهومی) =====
  { id: 48, difficulty: 'hard', relation: 'عناصر فلزی جدول تناوبی', trio: ['طلا', 'نقره', 'مس'], spy: 'الماس' },
  { id: 49, difficulty: 'hard', relation: 'اعداد اول', trio: ['۷', '۱۱', '۱۳'], spy: '۹' },
  { id: 50, difficulty: 'hard', relation: 'خزندگان و دوزیستان بی‌دست‌وپا', trio: ['مار', 'کرم خاکی', 'مارماهی'], spy: 'مارمولک' },
  { id: 51, difficulty: 'hard', relation: 'عناصر گازی در دمای اتاق', trio: ['اکسیژن', 'نیتروژن', 'هلیوم'], spy: 'جیوه' },
  { id: 52, difficulty: 'hard', relation: 'مراکز استان‌های شمالی ایران', trio: ['رشت', 'ساری', 'گرگان'], spy: 'انزلی' },
  { id: 53, difficulty: 'hard', relation: 'سلسله‌های ایرانی پیش از اسلام', trio: ['هخامنشیان', 'اشکانیان', 'ساسانیان'], spy: 'صفویه' },
  { id: 54, difficulty: 'hard', relation: 'اجرام دارای نور یا بازتاب در جو/فضا', trio: ['ستاره', 'شهاب', 'دنباله‌دار'], spy: 'سیاه‌چاله' },
  { id: 55, difficulty: 'hard', relation: 'ویتامین‌های محلول در چربی', trio: ['ویتامین A', 'ویتامین D', 'ویتامین E'], spy: 'ویتامین C' },
  { id: 56, difficulty: 'hard', relation: 'حشرات (شش‌پایان)', trio: ['زنبور', 'مورچه', 'پروانه'], spy: 'عنکبوت' },
  { id: 57, difficulty: 'hard', relation: 'پهنه‌های آبی هم‌مرز با ایران', trio: ['خلیج فارس', 'دریای عمان', 'دریای خزر'], spy: 'دریای سرخ' },
  { id: 58, difficulty: 'hard', relation: 'قمرهای منظومه شمسی', trio: ['تیتان', 'گانیمد', 'اروپا'], spy: 'عطارد' },
  { id: 59, difficulty: 'hard', relation: 'کانی‌های قیمتی', trio: ['یاقوت', 'زمرد', 'فیروزه'], spy: 'گرانیت' },
  { id: 60, difficulty: 'hard', relation: 'داستان‌نویسان معاصر ایران', trio: ['سیمین دانشور', 'محمود دولت‌آبادی', 'صادق هدایت'], spy: 'سهراب سپهری' },
  { id: 61, difficulty: 'hard', relation: 'میانبرهای کلیپ‌بورد و بازگشت', trio: ['Ctrl+C', 'Ctrl+V', 'Ctrl+Z'], spy: 'Alt+F4' },
  { id: 62, difficulty: 'hard', relation: 'مواد رسانای الکتریکی', trio: ['مس', 'آلومینیوم', 'نقره'], spy: 'شیشه' },
  { id: 63, difficulty: 'hard', relation: 'کارگردانان برنده اسکار', trio: ['کریستوفر نولان', 'استیون اسپیلبرگ', 'مارتین اسکورسیزی'], spy: 'جانی دپ' },
  { id: 64, difficulty: 'hard', relation: 'مربع‌های کامل عددی', trio: ['۱۶', '۴۹', '۸۱'], spy: '۴۵' },
  { id: 65, difficulty: 'hard', relation: 'گازهای نجیب', trio: ['نئون', 'آرگون', 'کریپتون'], spy: 'کلر' },
  { id: 66, difficulty: 'hard', relation: 'فیلسوفان یونان باستان', trio: ['سقراط', 'افلاطون', 'ارسطو'], spy: 'دکارت' },
  { id: 67, difficulty: 'hard', relation: 'شبهه‌های معروف فلسفی/منطقی', trio: ['پارادوکس دروغگو', 'کشتی تسئوس', 'معمای ارابه‌بر'], spy: 'قانون اهم' },
  { id: 68, difficulty: 'hard', relation: 'مجموع‌کننده‌های مشهور شیمی/فیزیک', trio: ['عدد آووگادرو', 'ثابت پلانک', 'سرعت نور'], spy: 'عدد فیبوناچی' },
  { id: 69, difficulty: 'hard', relation: 'مجموعه‌های اعداد طبیعی/اول با الگوی خاص', trio: ['۳', '۵', '۷'], spy: '۱' },
  { id: 70, difficulty: 'hard', relation: 'واحدهای فرکانس و توان', trio: ['هرتز', 'وات', 'ژول'], spy: 'کلوین' },
  { id: 71, difficulty: 'hard', relation: 'آثار نمایشی ویلیام شکسپیر', trio: ['هملت', 'مکبث', 'اتللو'], spy: 'فاوست' }
];

let spyAnswerCallback = null;
let spyGuardUntil = 0;

export function cleanupSpyGame() {
  spyGuardUntil = 0;
}

// ==================== ساخت چالش جدید جاسوس کلمات (بر اساس سطح راند و بدون تکرار در Match State) ====================
export function createSpyChallenge(usedIds = [], round = 1) {
  const usedSet = new Set((usedIds || []).map(Number));
  let candidates = SPY_PUZZLES.filter((p) => !usedSet.has(p.id));

  if (candidates.length === 0) {
    usedIds.length = 0;
    candidates = [...SPY_PUZZLES];
  }

  const targetDiff = round <= 1 ? 'easy' : round === 2 ? 'medium' : 'hard';
  const diffPool = candidates.filter((p) => p.difficulty === targetDiff);
  if (diffPool.length > 0) {
    candidates = diffPool;
  }

  const chosen = candidates[Math.floor(Math.random() * candidates.length)] || SPY_PUZZLES[0];
  usedIds.push(chosen.id);

  const options = shuffleArray([...chosen.trio, chosen.spy]);
  const spyIndex = options.indexOf(chosen.spy);
  const safeSpyIndex = spyIndex >= 0 ? spyIndex : 0;
  const challengeId = generateUniqueId('spy');

  const publicChallenge = {
    challengeId,
    type: 'spy',
    puzzleId: chosen.id,
    difficulty: chosen.difficulty,
    options
  };

  const answerKey = {
    challengeId,
    type: 'spy',
    spyIndex: safeSpyIndex,
    relation: chosen.relation,
    correctAnswer: `${chosen.spy} (بقیه: ${chosen.relation})`
  };

  return {
    publicChallenge,
    answerKey
  };
}

// ==================== اعتبارسنجی پاسخ جاسوس کلمات ====================
export function evaluateSpyAnswer(answerKey, chosenIndex) {
  if (!answerKey || answerKey.type !== 'spy') return null;
  const idx = Number(chosenIndex);
  const isCorrect = Number.isInteger(idx) && idx === Number(answerKey.spyIndex);
  return {
    isCorrect,
    spyIndex: Number(answerKey.spyIndex),
    relation: answerKey.relation || '',
    correctAnswer: answerKey.correctAnswer || ''
  };
}

// ==================== رندر ۴ کارت کلمه در صفحه بازی ====================
export function renderSpyChallenge(
  challenge,
  { locked = false, selectedIndex = null, revealData = null } = {}
) {
  if (!challenge) return;

  const hintEl = document.getElementById('spy-hint-badge');
  const gridEl = document.getElementById('spy-options-grid');
  if (!gridEl) return;

  if (!locked && !revealData) {
    spyGuardUntil = Date.now() + INPUT_GUARD_MS;
  }

  if (hintEl) {
    hintEl.textContent = revealData?.relation
      ? `وجه اشتراک: ${revealData.relation}`
      : 'کدام کلمه با ۳ تای دیگر هم‌خانواده نیست؟';
  }

  const options = Array.isArray(challenge.options) ? challenge.options.slice(0, 4) : [];

  gridEl.innerHTML = options
    .map((word, idx) => {
      const isSelected = selectedIndex === idx;
      const isSpy = revealData && idx === Number(revealData.spyIndex);

      let cardStyle =
        'border-slate-700/90 bg-slate-900/90 hover:border-cyan-400/70 hover:bg-slate-800/90 text-white';
      let tagHtml = '';

      if (revealData) {
        if (isSpy) {
          cardStyle = 'border-emerald-400 bg-emerald-500/20 text-emerald-100';
          tagHtml = '<span class="text-[10px] font-black px-2 py-0.5 rounded-md bg-emerald-500 text-slate-950">🕵️ جاسوس</span>';
        } else if (isSelected && !isSpy) {
          cardStyle = 'border-rose-500 bg-rose-500/20 text-rose-100 animate-shake';
          tagHtml = '<span class="text-[10px] font-black px-2 py-0.5 rounded-md bg-rose-500 text-white">هم‌خانواده</span>';
        } else {
          cardStyle = 'border-slate-800/70 bg-slate-950/60 text-slate-500';
        }
      } else if (isSelected) {
        cardStyle = 'border-cyan-400 bg-cyan-500/20 text-white';
      }

      const disabledAttr = locked || revealData || isSelected ? 'disabled' : '';
      const lockCls = locked && !revealData ? 'spectator-locked' : '';

      return `
        <button
          type="button"
          data-spy-idx="${idx}"
          ${disabledAttr}
          class="option-btn ${lockCls} p-4 rounded-2xl border-2 ${cardStyle} flex flex-col items-center justify-center gap-1.5 min-h-[78px] text-center shadow-sm"
        >
          <span class="text-base sm:text-lg font-black leading-snug">${escapeHtml(word)}</span>
          ${tagHtml}
        </button>
      `;
    })
    .join('');
}

export function bindSpyEvents(onAnswerSubmit) {
  spyAnswerCallback = typeof onAnswerSubmit === 'function' ? onAnswerSubmit : null;

  const gridEl = document.getElementById('spy-options-grid');
  if (!gridEl) return;

  gridEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-spy-idx]');
    if (!btn || btn.disabled) return;
    if (Date.now() < spyGuardUntil) return;

    const chosenIdx = Number(btn.dataset.spyIdx);
    const challenge = state.match.currentChallenge;
    if (!challenge || challenge.type !== 'spy') return;

    renderSpyChallenge(challenge, {
      locked: true,
      selectedIndex: chosenIdx,
      revealData: null
    });

    if (spyAnswerCallback) {
      await spyAnswerCallback({
        matchId: state.match.matchId,
        challengeId: challenge.challengeId,
        chosenIndex: chosenIdx
      });
    }
  });
}

// ==================== تصمیم‌گیری ربات هوشمند در جاسوس کلمات (متناسب با دشواری معما) ====================
export function pickSpyBotAnswer(challenge, answerKey, difficulty = DEFAULT_BOT_DIFFICULTY) {
  if (!challenge || !Array.isArray(challenge.options) || !answerKey) return 0;

  const diffCfg = BOT_DIFFICULTY[difficulty] || BOT_DIFFICULTY.normal;
  const pPenalty =
    challenge.difficulty === 'hard' ? -0.14 : challenge.difficulty === 'medium' ? -0.04 : 0.06;
  const hitProb = Math.max(0.28, Math.min(0.96, diffCfg.baseAccuracy + pPenalty));

  if (Math.random() < hitProb) {
    return Number(answerKey.spyIndex);
  }

  const wrongIndices = [0, 1, 2, 3].filter((i) => i !== Number(answerKey.spyIndex));
  return wrongIndices[Math.floor(Math.random() * wrongIndices.length)] ?? 0;
}
