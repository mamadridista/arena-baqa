// ==================== واکنش‌های ایموجی زنده تماشاگران و ثبت پیشنهاد کلمه جدید ====================
import { state, isMyOnlineTurn } from '../state.js';
import { haptic } from '../telegram.js';
import { sfx } from '../audio.js';
import {
  getRoomDocRef,
  getWordSuggestionsCollectionRef,
  updateDoc,
  setDoc,
  doc,
  serverTimestamp
} from './firebase.js';

const ALLOWED_REACTIONS = ['😱', '🔥', '😂', '💣'];
const REACTION_COOLDOWN_MS = 850;

let lastReactionSentAt = 0;
let lastSentReactionId = null;

// ==================== نمایش انیمیشن ایموجی شناور روی صفحه ====================
export function spawnFloatingReaction(emoji) {
  const layer = document.getElementById('reactions-float-layer');
  if (!layer || !emoji) return;

  const item = document.createElement('div');
  item.className = 'reaction-float-item';
  item.textContent = emoji;

  // موقعیت افقی تصادفی بین ۱۸٪ تا ۸۲٪ عرض صفحه
  const leftPercent = 18 + Math.floor(Math.random() * 64);
  item.style.left = `${leftPercent}%`;

  layer.appendChild(item);

  setTimeout(() => {
    if (item.parentNode) {
      item.parentNode.removeChild(item);
    }
  }, 1550);
}

// ==================== کنترل نمایش نوار واکنش‌ها (فقط برای تماشاگران) ====================
export function syncReactionsBarVisibility() {
  const bar = document.getElementById('reactions-bar');
  if (!bar) return;

  const shouldShow =
    state.screen === 'game' &&
    state.match.active &&
    state.match.isOnline &&
    state.match.phase === 'playing' &&
    !isMyOnlineTurn();

  bar.classList.toggle('hidden', !shouldShow);
}

// ==================== ارسال واکنش سریع تماشاگر به اتاق آنلاین ====================
export async function sendLiveReaction(emoji) {
  if (!ALLOWED_REACTIONS.includes(emoji)) return;
  if (!state.match.isOnline || !state.online.roomCode) return;
  if (state.match.phase !== 'playing' || isMyOnlineTurn()) return;

  const now = Date.now();
  if (now - lastReactionSentAt < REACTION_COOLDOWN_MS) return;
  lastReactionSentAt = now;

  const reactionId = `${state.myUid}_${now}_${Math.random().toString(36).slice(2, 5)}`;
  lastSentReactionId = reactionId;

  sfx.click();
  haptic('light');
  spawnFloatingReaction(emoji);

  if (!state.fb.ready || !state.fb.db) return;

  try {
    const roomRef = getRoomDocRef(state.online.roomCode);
    await updateDoc(roomRef, {
      reaction: {
        id: reactionId,
        emoji,
        senderUid: state.myUid,
        senderName: state.myName || 'تماشاگر',
        at: now
      }
    });
  } catch (e) {}
}

// ==================== دریافت و پخش واکنش‌های سایر اعضای اتاق ====================
export function handleIncomingRoomReaction(roomData) {
  const reaction = roomData?.reaction;
  if (!reaction || !reaction.id || !reaction.emoji) return;

  if (reaction.id === state.online.lastProcessedReactionId) return;
  state.online.lastProcessedReactionId = reaction.id;

  // جلوگیری از پخش مجدد واکنشی که همین کاربر فرستاده است
  if (reaction.id === lastSentReactionId || reaction.senderUid === state.myUid) {
    return;
  }

  // نادیده گرفتن واکنش‌های قدیمی‌تر از ۶ ثانیه
  if (Date.now() - Number(reaction.at || 0) > 6000) {
    return;
  }

  if (state.screen === 'game' && state.match.active) {
    spawnFloatingReaction(reaction.emoji);
  }
}

// ==================== ثبت پیشنهاد کلمه جدید در صورت رد شدن کلمه ====================
export async function submitWordSuggestion(rawWord, categoryId) {
  const word = String(rawWord || '').trim();
  if (!word || word.length < 2 || word.length > 24) return false;

  const cleanCategory = String(categoryId || 'general').trim();
  const docId = `${cleanCategory}_${word}`.replace(/[\/\s]+/g, '_').slice(0, 80);

  if (state.fb.ready && state.fb.db) {
    try {
      const ref = doc(getWordSuggestionsCollectionRef(), docId);
      await setDoc(
        ref,
        {
          word,
          category: cleanCategory,
          suggestedByUid: state.myUid,
          suggestedByName: state.myName || 'بازیکن',
          createdAt: serverTimestamp()
        },
        { merge: true }
      );
      return true;
    } catch (e) {}
  }

  // ذخیره پشتیبان در حافظه محلی اگر حالت آفلاین باشد
  try {
    const key = 'arena_baqa_word_suggestions_v1';
    const prev = JSON.parse(localStorage.getItem(key) || '[]');
    if (!prev.some((item) => item.word === word && item.category === cleanCategory)) {
      prev.push({ word, category: cleanCategory, at: Date.now() });
      localStorage.setItem(key, JSON.stringify(prev.slice(-100)));
    }
    return true;
  } catch (e) {
    return false;
  }
}