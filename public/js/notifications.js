/**
 * 提醒评估引擎、浏览器系统通知、页面内 Toast 与提醒列表面板。
 */
import {
  escapeHtml,
  formatDateShort,
  formatDuration,
  getCategoryMeta,
  parseDate,
} from './utils.js';

const HOUR_MS = 3_600_000;
const DEFAULT_SNOOZE_HOURS = 2;

function toTimestamp(now) {
  if (now instanceof Date) return now.getTime();
  if (typeof now === 'number' && Number.isFinite(now)) return now;
  const d = parseDate(now);
  return d ? d.getTime() : Date.now();
}

function isReminderSuppressed(dismissedReminders, key, nowMs) {
  if (!dismissedReminders || typeof dismissedReminders !== 'object') return false;
  const entry = dismissedReminders[key];
  if (!entry) return false;
  if (entry === 'dismissed') return true;
  if (typeof entry === 'number') return Number.isFinite(entry) && entry > nowMs;
  if (typeof entry === 'string') {
    const snoozeMs = Date.parse(entry);
    if (!Number.isNaN(snoozeMs) && snoozeMs > nowMs) return true;
  }
  return false;
}

function normalizeHours(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function evaluateReminders(
  events,
  eventStates = {},
  settings = {},
  dismissedReminders = {},
  now = Date.now(),
) {
  if (!Array.isArray(events) || events.length === 0) return [];

  const nowMs = toTimestamp(now);
  const startHours = normalizeHours(settings?.remindBeforeStartHours, 24);
  const endHours = normalizeHours(settings?.remindBeforeEndHours, 24);
  const startWindowMs = startHours * HOUR_MS;
  const endWindowMs = endHours * HOUR_MS;

  const reminders = [];

  for (const event of events) {
    if (!event || !event.id || event.isLongTerm) continue;

    const state = eventStates && typeof eventStates === 'object' ? eventStates[event.id] || {} : {};
    if (state.muted) continue;

    const startDate = parseDate(event.startTime);
    const endDate = parseDate(event.endTime);
    const startMs = startDate ? startDate.getTime() : null;
    const endMs = endDate ? endDate.getTime() : null;

    if (endMs !== null && endMs <= nowMs && state.claimed) continue;

    if (startMs !== null && startWindowMs > 0) {
      const remainingMs = startMs - nowMs;
      if (remainingMs > 0 && remainingMs <= startWindowMs) {
        const startKeyPart = typeof event.startTime === 'string' && event.startTime.trim()
          ? event.startTime.trim()
          : startDate.toISOString();
        const key = `${event.id}:start:${startKeyPart}`;
        if (!isReminderSuppressed(dismissedReminders, key, nowMs)) {
          reminders.push({
            key,
            eventId: event.id,
            event,
            type: 'starting_soon',
            title: `即将开始：${event.title}`,
            body: `将在 ${formatDuration(remainingMs)} 后开始（${formatDateShort(event.startTime)}）`,
            remainingMs,
            targetTime: event.startTime,
            urgency: remainingMs <= 6 * HOUR_MS ? 'high' : 'medium',
          });
        }
      }
    }

    if (endMs !== null && endWindowMs > 0 && !state.claimed) {
      const remainingMs = endMs - nowMs;
      if (remainingMs > 0 && remainingMs <= endWindowMs) {
        const endKeyPart = typeof event.endTime === 'string' && event.endTime.trim()
          ? event.endTime.trim()
          : endDate.toISOString();
        const key = `${event.id}:end:${endKeyPart}`;
        if (!isReminderSuppressed(dismissedReminders, key, nowMs)) {
          const rewardText = event.rewards ? ` · 奖励：${event.rewards}` : '';
          reminders.push({
            key,
            eventId: event.id,
            event,
            type: 'ending_soon',
            title: `即将结束：${event.title}`,
            body: `剩余 ${formatDuration(remainingMs)}（${formatDateShort(event.endTime)} 结束）${rewardText}`,
            remainingMs,
            targetTime: event.endTime,
            urgency: remainingMs <= 12 * HOUR_MS ? 'high' : 'medium',
          });
        }
      }
    }
  }

  reminders.sort((a, b) => {
    if (a.remainingMs !== b.remainingMs) return a.remainingMs - b.remainingMs;
    if (a.type === b.type) return 0;
    return a.type === 'ending_soon' ? -1 : 1;
  });

  return reminders;
}

export async function requestNotificationPermission() {
  if (typeof globalThis.Notification === 'undefined') {
    return 'unsupported';
  }
  const current = globalThis.Notification.permission;
  if (current === 'granted' || current === 'denied') {
    return current;
  }
  try {
    const result = await globalThis.Notification.requestPermission();
    if (result === 'granted' || result === 'denied' || result === 'default') {
      return result;
    }
    return 'default';
  } catch {
    return 'unsupported';
  }
}

export function sendBrowserNotification(title, body, onClick) {
  if (typeof globalThis.Notification === 'undefined') return false;
  if (globalThis.Notification.permission !== 'granted') return false;

  try {
    const notice = new globalThis.Notification(String(title || '活动提醒'), {
      body: String(body || ''),
      tag: String(title || 'game-event-reminder'),
    });
    if (typeof onClick === 'function') {
      notice.onclick = () => {
        try {
          if (typeof globalThis.focus === 'function') globalThis.focus();
        } catch {
          // ignore window focus errors
        }
        onClick();
        if (typeof notice.close === 'function') notice.close();
      };
    }
    return true;
  } catch {
    return false;
  }
}

function makeSnoozeIso(hours = DEFAULT_SNOOZE_HOURS) {
  return new Date(Date.now() + hours * HOUR_MS).toISOString();
}

export function renderToast(container, reminder, { onDismiss, onSnooze, onOpen } = {}) {
  if (!container || !reminder || typeof document === 'undefined') return null;

  const meta = getCategoryMeta(reminder.event?.category);
  const typeLabel = reminder.type === 'ending_soon' ? '即将结束' : '即将开始';
  const toast = document.createElement('div');
  toast.className = `toast-item toast--${escapeHtml(reminder.urgency || 'medium')} toast--${escapeHtml(reminder.type || 'ending_soon')}`;
  toast.setAttribute('role', 'alert');
  toast.dataset.reminderKey = reminder.key || '';

  toast.innerHTML = `
    <div class="toast-header">
      <span class="toast-badge" style="--cat-color: ${escapeHtml(meta.color)}"><span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${escapeHtml(meta.color)};vertical-align:middle;margin-right:4px;"></span>${escapeHtml(typeLabel)}</span>
      <button type="button" class="toast-close" data-action="close" aria-label="关闭提醒">×</button>
    </div>
    <div class="toast-title">${escapeHtml(reminder.title || reminder.event?.title || '')}</div>
    <div class="toast-body">${escapeHtml(reminder.body || '')}</div>
    <div class="toast-actions">
      <button type="button" class="toast-btn toast-btn--primary" data-action="open">查看详情</button>
      <button type="button" class="toast-btn" data-action="snooze">稍后 2 小时提醒</button>
      <button type="button" class="toast-btn toast-btn--ghost" data-action="dismiss">不再提醒</button>
    </div>
  `;

  let timerId = null;
  let removed = false;

  const removeToast = () => {
    if (removed) return;
    removed = true;
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    toast.classList.add('toast--leaving');
    if (toast.parentNode) {
      toast.parentNode.removeChild(toast);
    }
  };

  const scheduleHide = () => {
    if (timerId !== null) clearTimeout(timerId);
    timerId = setTimeout(removeToast, 12_000);
  };

  toast.addEventListener('mouseenter', () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  });
  toast.addEventListener('mouseleave', scheduleHide);

  toast.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'close') {
      removeToast();
    } else if (action === 'open') {
      onOpen?.(reminder);
      removeToast();
    } else if (action === 'snooze') {
      onSnooze?.(reminder, makeSnoozeIso(DEFAULT_SNOOZE_HOURS));
      removeToast();
    } else if (action === 'dismiss') {
      onDismiss?.(reminder);
      removeToast();
    }
  });

  container.appendChild(toast);
  scheduleHide();
  return toast;
}

export function renderReminderPanel(container, reminders, { onDismiss, onSnooze, onOpen } = {}) {
  if (!container) return;

  const list = Array.isArray(reminders) ? reminders : [];
  if (list.length === 0) {
    container.innerHTML = `
      <div class="reminder-empty">
        <div class="reminder-empty-icon">(・ω・)ノ</div>
        <div class="reminder-empty-title">暂无待提醒活动</div>
        <div class="reminder-empty-desc">所有近期活动都在掌控之中，临近开始或结束时会在这里提示你。</div>
      </div>
    `;
    return;
  }

  const itemsHtml = list
    .map((reminder, idx) => {
      const meta = getCategoryMeta(reminder.event?.category);
      const typeLabel = reminder.type === 'ending_soon' ? '即将结束' : '即将开始';
      const urgencyLabel = reminder.urgency === 'high' ? '紧急' : '提醒';
      const countdown = formatDuration(reminder.remainingMs);
      const targetStr = formatDateShort(reminder.targetTime);
      return `
        <div class="reminder-item reminder-item--${escapeHtml(reminder.urgency || 'medium')} reminder-item--${escapeHtml(reminder.type || 'ending_soon')}" data-index="${idx}">
          <div class="reminder-item-top">
            <span class="reminder-cat" style="--cat-color: ${escapeHtml(meta.color)}"><span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${escapeHtml(meta.color)};vertical-align:middle;margin-right:4px;"></span>${escapeHtml(meta.label)}</span>
            <span class="reminder-urgency reminder-urgency--${escapeHtml(reminder.urgency || 'medium')}">${escapeHtml(urgencyLabel)} · ${escapeHtml(typeLabel)}</span>
          </div>
          <div class="reminder-item-title">${escapeHtml(reminder.event?.title || reminder.title || '')}</div>
          <div class="reminder-item-meta">
            <span class="reminder-countdown">${escapeHtml(countdown)}</span>
            ${targetStr ? `<span class="reminder-time">${escapeHtml(targetStr)}</span>` : ''}
          </div>
          ${reminder.event?.rewards ? `<div class="reminder-rewards">奖励：${escapeHtml(reminder.event.rewards)}</div>` : ''}
          <div class="reminder-item-actions">
            <button type="button" class="reminder-btn reminder-btn--primary" data-action="open" data-index="${idx}">查看详情</button>
            <button type="button" class="reminder-btn" data-action="snooze" data-index="${idx}">稍后 2 小时提醒</button>
            <button type="button" class="reminder-btn reminder-btn--ghost" data-action="dismiss" data-index="${idx}">不再提醒</button>
          </div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `<div class="reminder-list">${itemsHtml}</div>`;

  container.onclick = (e) => {
    const btn = e.target.closest?.('[data-action][data-index]');
    if (!btn) return;
    const idx = Number(btn.dataset.index);
    const reminder = list[idx];
    if (!reminder) return;
    const action = btn.dataset.action;
    if (action === 'open') {
      onOpen?.(reminder);
    } else if (action === 'snooze') {
      onSnooze?.(reminder, makeSnoozeIso(DEFAULT_SNOOZE_HOURS));
    } else if (action === 'dismiss') {
      onDismiss?.(reminder);
    }
  };
}
