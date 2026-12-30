/**
 * 前端公共日期、状态与分类工具（纯 ESM，前后端与 node:test 均可直接导入）。
 * 分类定义与 src/schema.mjs 保持一致，避免浏览器静态根目录无法引用 src/。
 */

export const CATEGORIES = Object.freeze({
  version: { label: '版本/维护', color: '#6366f1', icon: 'rocket' },
  banner: { label: '跃迁卡池', color: '#ec4899', icon: 'sparkles' },
  event: { label: '限时活动', color: '#f59e0b', icon: 'calendar' },
  endgame: { label: '逐光捡金/高难', color: '#ef4444', icon: 'swords' },
  login: { label: '签到/福利', color: '#10b981', icon: 'gift' },
  bp: { label: '无名勋礼/商店', color: '#06b6d4', icon: 'bag' },
  community: { label: '社区/网页', color: '#8b5cf6', icon: 'globe' },
  other: { label: '其他/常驻', color: '#64748b', icon: 'pin' },
});

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toTimestamp(now) {
  if (now instanceof Date) return now.getTime();
  if (typeof now === 'number' && Number.isFinite(now)) return now;
  const parsed = parseDate(now);
  return parsed ? parsed.getTime() : Date.now();
}

export function getCategoryMeta(category) {
  if (typeof category === 'string' && Object.prototype.hasOwnProperty.call(CATEGORIES, category)) {
    return CATEGORIES[category];
  }
  return CATEGORIES.other;
}

export function parseDate(iso) {
  if (iso === null || iso === undefined || iso === '') return null;
  if (iso instanceof Date) {
    return Number.isNaN(iso.getTime()) ? null : new Date(iso.getTime());
  }
  if (typeof iso === 'number') {
    if (!Number.isFinite(iso)) return null;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof iso !== 'string') return null;
  const trimmed = iso.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function getEventStatus(event, now = Date.now(), endingSoonHours = 72) {
  if (!event || typeof event !== 'object') return 'permanent';
  if (event.isLongTerm) return 'permanent';

  const start = parseDate(event.startTime);
  const end = parseDate(event.endTime);
  if (!end) return 'permanent';

  const nowMs = toTimestamp(now);
  const endMs = end.getTime();
  if (endMs <= nowMs) return 'ended';

  if (start && start.getTime() > nowMs) return 'upcoming';

  const thresholdMs = Math.max(0, Number(endingSoonHours) || 0) * HOUR_MS;
  if (thresholdMs > 0 && endMs - nowMs <= thresholdMs) return 'ending_soon';

  return 'active';
}

export function formatDuration(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value)) return '';
  if (value <= 0) return '已结束';

  const totalMinutes = Math.floor(value / MINUTE_MS);
  if (totalMinutes < 1) return '<1分钟';

  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    return hours > 0 ? `${days}天 ${hours}小时` : `${days}天`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}小时 ${minutes}分钟` : `${hours}小时`;
  }
  return `${minutes}分钟`;
}

export function formatDateShort(iso) {
  const d = parseDate(iso);
  if (!d) return '';
  return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatDateDay(dateOrIso) {
  const d = parseDate(dateOrIso);
  if (!d) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function formatDateTimeFull(iso) {
  const d = parseDate(iso);
  if (!d) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function startOfDay(date) {
  const d = parseDate(date);
  if (!d) return new Date(NaN);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

export function addDays(date, n) {
  const d = parseDate(date);
  if (!d) return new Date(NaN);
  const next = new Date(d.getTime());
  next.setDate(next.getDate() + Number(n || 0));
  return next;
}

export function diffDays(a, b) {
  const da = startOfDay(a);
  const db = startOfDay(b);
  if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return NaN;
  const utcA = Date.UTC(da.getFullYear(), da.getMonth(), da.getDate());
  const utcB = Date.UTC(db.getFullYear(), db.getMonth(), db.getDate());
  return Math.round((utcA - utcB) / DAY_MS);
}

export function isSameDay(a, b) {
  const da = parseDate(a);
  const db = parseDate(b);
  if (!da || !db) return false;
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function getEventProgress(event, now = Date.now()) {
  if (!event || typeof event !== 'object') return null;
  const start = parseDate(event.startTime);
  const end = parseDate(event.endTime);
  if (!start || !end) return null;

  const startMs = start.getTime();
  const endMs = end.getTime();
  const nowMs = toTimestamp(now);

  if (endMs <= startMs) {
    return nowMs >= endMs ? 100 : 0;
  }
  if (nowMs <= startMs) return 0;
  if (nowMs >= endMs) return 100;

  const pct = ((nowMs - startMs) / (endMs - startMs)) * 100;
  return Math.max(0, Math.min(100, Math.round(pct * 10) / 10));
}
