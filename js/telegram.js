// ==================== اتصال به Telegram WebApp SDK، لینک دعوت مستقیم، لرزش و دکمه Back ====================
import { getBotConfig } from './config.js';
import { state, saveProfileToStorage } from './state.js';

let backButtonCallback = null;

// ==================== مقداردهی اولیه مینی‌اپ تلگرام ====================
export function initTelegram() {
  const tg = window.Telegram?.WebApp || null;
  state.tg.instance = tg;
  state.tg.isTelegram = Boolean(tg);

  if (!tg) return;

  try {
    tg.ready();
    tg.expand();
    if (typeof tg.disableVerticalSwipes === 'function') {
      tg.disableVerticalSwipes();
    }
    if (typeof tg.setHeaderColor === 'function') {
      tg.setHeaderColor('#050811');
    }
    if (typeof tg.setBackgroundColor === 'function') {
      tg.setBackgroundColor('#050811');
    }
  } catch (e) {}

  const user = tg.initDataUnsafe?.user;
  if (user) {
    state.tg.user = user;
    const fullName = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
    if (fullName && (!state.myName || state.myName === 'بازیکن')) {
      state.myName = fullName.slice(0, 16);
      if (state.localSetupPlayers[0]) {
        state.localSetupPlayers[0].name = state.myName;
      }
      saveProfileToStorage();
    }
  }
}

// ==================== بازخورد لرزشی بومی تلگرام (Haptic Feedback) ====================
export function haptic(type = 'light') {
  const hf = state.tg.instance?.HapticFeedback;
  if (!hf) return;

  try {
    if (type === 'success' || type === 'warning' || type === 'error') {
      hf.notificationOccurred(type);
    } else if (type === 'heavy' || type === 'medium' || type === 'light') {
      hf.impactOccurred(type);
    } else {
      hf.selectionChanged();
    }
  } catch (e) {}
}

// ==================== مدیریت دکمه بازگشت بومی تلگرام (BackButton) ====================
export function setupTelegramBackButton(onBack) {
  backButtonCallback = typeof onBack === 'function' ? onBack : null;
  const bb = state.tg.instance?.BackButton;
  if (!bb) return;

  try {
    bb.offClick(handleNativeBackClick);
    bb.onClick(handleNativeBackClick);
  } catch (e) {}
}

function handleNativeBackClick() {
  if (backButtonCallback) {
    backButtonCallback();
  }
}

export function updateTelegramBackButtonVisibility(shouldShow) {
  const bb = state.tg.instance?.BackButton;
  if (!bb) return;
  try {
    if (shouldShow) bb.show();
    else bb.hide();
  } catch (e) {}
}

// ==================== ساخت لینک مستقیم مینی‌اپ تلگرام (ورود به اتاق یا دعوت دوستان) ====================
function buildTelegramStartUrl(startParam = '') {
  const cfg = getBotConfig();
  const bot = encodeURIComponent(cfg.botUsername || 'SurvivalArenaGameBot');
  const shortName = String(cfg.appShortName || '').trim();
  const paramPart = startParam ? `?startapp=${encodeURIComponent(startParam)}` : '';

  if (shortName) {
    return `https://t.me/${bot}/${encodeURIComponent(shortName)}${paramPart}`;
  }
  return `https://t.me/${bot}${paramPart}`;
}

export function getInviteLink() {
  const inviterName = encodeURIComponent(state.myName || 'دوست');
  return buildTelegramStartUrl(`inv_${state.myUid}_${inviterName}`);
}

export function getRoomInviteLink(roomCode) {
  const cleanCode = String(roomCode || '').trim().toUpperCase();
  return buildTelegramStartUrl(`room_${cleanCode}`);
}

// ==================== استخراج پارامتر ورود مستقیم (startapp) ====================
export function parseStartPayload() {
  let rawParam = '';

  try {
    rawParam = String(state.tg.instance?.initDataUnsafe?.start_param || '').trim();
  } catch (e) {}

  if (!rawParam) {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      rawParam = String(urlParams.get('tgWebAppStartParam') || urlParams.get('startapp') || '').trim();
    } catch (e) {}
  }

  if (!rawParam) return null;

  if (rawParam.startsWith('room_')) {
    const code = rawParam.slice(5).trim().toUpperCase();
    if (code.length >= 4) {
      return { type: 'room', roomCode: code };
    }
  }

  if (rawParam.startsWith('inv_')) {
    const parts = rawParam.slice(4).split('_');
    const inviterUid = parts[0] || '';
    let inviterName = 'دوست';
    try {
      inviterName = decodeURIComponent(parts.slice(1).join('_')) || 'دوست';
    } catch (e) {}
    if (inviterUid && inviterUid !== state.myUid) {
      return { type: 'invite', inviterUid, inviterName };
    }
  }

  return null;
}

// ==================== اشتراک‌گذاری لینک در تلگرام و کپی کلیپ‌بورد ====================
function openTelegramShareUrl(link, text) {
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
  const tg = state.tg.instance;

  if (tg && typeof tg.openTelegramLink === 'function') {
    tg.openTelegramLink(shareUrl);
  } else {
    window.open(shareUrl, '_blank', 'noopener,noreferrer');
  }
}

export function shareRoomToTelegram(roomCode, gameName = 'آرنا بقا') {
  const link = getRoomInviteLink(roomCode);
  const text = `💣 بیا داخل اتاق «${gameName}» در آرنا بقا!\n🔑 کد اتاق: ${roomCode}\nروی لینک زیر بزن تا مستقیم وارد اتاق بشی:`;
  openTelegramShareUrl(link, text);
}

export function shareInviteToTelegram() {
  const link = getInviteLink();
  const text = '💣 بیا تو بازی گروهی «آرنا بقا» با هم رقابت کنیم!';
  openTelegramShareUrl(link, text);
}

export function shareResultToTelegram(summaryText) {
  const link = getInviteLink();
  openTelegramShareUrl(link, summaryText);
}

export async function copyTextToClipboard(text) {
  const str = String(text ?? '');
  if (!str) return false;

  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(str);
      return true;
    }
  } catch (e) {}

  try {
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (e) {
    return false;
  }
}