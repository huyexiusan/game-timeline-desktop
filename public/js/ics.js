/**
 * RFC 5545 兼容的 .ics 日历文件导出工具（适配 Google/Apple/Outlook/飞书日历）。
 */
import { getCategoryMeta, parseDate } from './utils.js';

const CRLF = '\r\n';
const MAX_LINE_OCTETS = 75;
const encoder = new TextEncoder();

function escapeIcsText(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .replaceAll('\\', '\\\\')
    .replaceAll(';', '\\;')
    .replaceAll(',', '\\,')
    .replaceAll('\n', '\\n');
}

function foldLine(line) {
  const str = String(line ?? '');
  if (encoder.encode(str).length <= MAX_LINE_OCTETS) {
    return str;
  }

  const lines = [];
  let current = '';
  let currentBytes = 0;
  let limit = MAX_LINE_OCTETS;

  for (const ch of str) {
    const bytes = encoder.encode(ch).length;
    if (currentBytes + bytes > limit && current.length > 0) {
      lines.push(current);
      current = ` ${ch}`;
      currentBytes = 1 + bytes;
      limit = MAX_LINE_OCTETS;
    } else {
      current += ch;
      currentBytes += bytes;
    }
  }
  if (current.length > 0) {
    lines.push(current);
  }
  return lines.join(CRLF);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatIcsDateUtc(dateOrIso) {
  const d = parseDate(dateOrIso);
  if (!d) return '';
  return (
    `${d.getUTCFullYear()}` +
    `${pad2(d.getUTCMonth() + 1)}` +
    `${pad2(d.getUTCDate())}T` +
    `${pad2(d.getUTCHours())}` +
    `${pad2(d.getUTCMinutes())}` +
    `${pad2(d.getUTCSeconds())}Z`
  );
}

function sanitizeUidPart(raw) {
  return String(raw || 'event')
    .replace(/[\s<>:"/\\|?*,;]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'event';
}

function buildGameMap(games) {
  const map = new Map();
  if (!Array.isArray(games)) return map;
  for (const g of games) {
    if (g && g.id) {
      map.set(g.id, g.shortName || g.name || g.id);
    }
  }
  return map;
}

function buildDescription(event) {
  const parts = [];
  if (event.subtitle) parts.push(event.subtitle);
  if (event.rewards) parts.push(`奖励：${event.rewards}`);
  if (event.timeNote) parts.push(`时间说明：${event.timeNote}`);
  if (event.description) parts.push(event.description);
  if (event.sourceUrl) parts.push(`来源：${event.sourceUrl}`);
  return parts.join('\n');
}

function isSafeHttpUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  return /^https?:\/\/\S+$/i.test(trimmed);
}

export function generateICS(events, games = [], opts = {}) {
  const gameMap = buildGameMap(games);
  const prodId = opts.prodId || '-//GameEventCalendar//CN';
  const calName = opts.calName || (
    games.length === 1 && (games[0]?.name || games[0]?.shortName)
      ? `${games[0].name || games[0].shortName} 活动日历`
      : '游戏活动日历'
  );
  const dtstamp = formatIcsDateUtc(opts.dtstamp || new Date());
  const skipLongTerm = Boolean(opts.skipLongTerm);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${escapeIcsText(prodId)}`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calName)}`,
    'X-WR-TIMEZONE:Asia/Shanghai',
  ];

  const list = Array.isArray(events) ? events : [];
  for (const event of list) {
    if (!event || typeof event !== 'object') continue;
    if (skipLongTerm && event.isLongTerm) continue;

    let start = parseDate(event.startTime);
    let end = parseDate(event.endTime);
    if (!start && !end) continue;

    if (start && !end) {
      end = new Date(start.getTime() + 3_600_000);
    } else if (!start && end) {
      start = new Date(end.getTime() - 3_600_000);
    } else if (end.getTime() < start.getTime()) {
      end = new Date(start.getTime() + 3_600_000);
    }

    const meta = getCategoryMeta(event.category);
    const gameName = gameMap.get(event.gameId) || '';
    const summaryRaw = gameName ? `[${gameName}] ${event.title || '未命名活动'}` : (event.title || '未命名活动');
    const descriptionRaw = buildDescription(event);
    const categories = gameName ? [gameName, meta.label] : [meta.label];
    const uid = `${sanitizeUidPart(event.id)}@game-event-calendar.local`;

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`DTSTART:${formatIcsDateUtc(start)}`);
    lines.push(`DTEND:${formatIcsDateUtc(end)}`);
    lines.push(`SUMMARY:${escapeIcsText(summaryRaw)}`);
    if (descriptionRaw) {
      lines.push(`DESCRIPTION:${escapeIcsText(descriptionRaw)}`);
    }
    lines.push(`CATEGORIES:${categories.map(escapeIcsText).join(',')}`);
    lines.push('STATUS:CONFIRMED');
    if (isSafeHttpUrl(event.sourceUrl)) {
      lines.push(`URL:${event.sourceUrl.trim()}`);
    }
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join(CRLF) + CRLF;
}

export function downloadICS(events, games = [], filename = 'game-calendar.ics', opts = {}) {
  const icsContent = generateICS(events, games, opts);
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return icsContent;
  }

  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename || 'game-calendar.ics';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return icsContent;
}
