/**
 * 共享数据结构、分类常量、默认值与校验工具
 * 预留多游戏扩展架构：后续增加原神/绝区零/鸣潮等只需新增 games/<id>/ 插件。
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

export const CATEGORY_KEYS = Object.freeze(Object.keys(CATEGORIES));

export const DEFAULT_SETTINGS = Object.freeze({
  autoRefreshMinutes: 30,
  region: 'cn',
  enabledGames: ['hsr', 'genshin', 'zzz', 'endfield', 'arknights', 'silverpalace', 'wuwa'],
  disabledGames: [],
  onboardingDone: false,
  theme: 'dark',
  remindBeforeStartHours: 24,
  remindBeforeEndHours: 24,
  browserNotify: false,
  hiddenCategories: [],
  showLongTerm: false,
  showEnded: false,
  timelineRangeDays: 45,
});

export const LONG_TERM_THRESHOLD_MS = 180 * 24 * 60 * 60 * 1000;

export function normalizeCategory(category) {
  if (typeof category === 'string' && category in CATEGORIES) {
    return category;
  }
  return 'other';
}

export function normalizeIsoTime(value) {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export function isLongTermEvent(startTime, endTime) {
  if (!endTime) return true;
  const endMs = Date.parse(endTime);
  if (Number.isNaN(endMs)) return true;
  const startMs = startTime ? Date.parse(startTime) : Date.now();
  if (Number.isNaN(startMs)) return false;
  return endMs - startMs > LONG_TERM_THRESHOLD_MS || new Date(endMs).getUTCFullYear() >= 2030;
}

export function validateManualEvent(input, existingId = null) {
  const errors = [];
  if (!input || typeof input !== 'object') {
    return { valid: false, errors: ['请求体无效'] };
  }
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) errors.push('活动标题不能为空');

  const gameId = typeof input.gameId === 'string' && input.gameId.trim() ? input.gameId.trim() : 'hsr';
  const region = input.region === 'global' ? 'global' : 'cn';
  const category = normalizeCategory(input.category || 'event');

  const startTime = input.startTime ? normalizeIsoTime(input.startTime) : null;
  const endTime = input.endTime ? normalizeIsoTime(input.endTime) : null;
  if (input.startTime && !startTime) errors.push('开始时间格式无效');
  if (input.endTime && !endTime) errors.push('结束时间格式无效');
  if (startTime && endTime && Date.parse(endTime) < Date.parse(startTime)) {
    errors.push('结束时间不能早于开始时间');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const tags = Array.isArray(input.tags)
    ? input.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 12)
    : typeof input.tags === 'string'
      ? input.tags.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean).slice(0, 12)
      : [];

  return {
    valid: true,
    errors: [],
    event: {
      id: existingId || `manual:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      gameId,
      region,
      title,
      category,
      startTime,
      endTime,
      isLongTerm: Boolean(input.isLongTerm ?? isLongTermEvent(startTime, endTime)),
      isManual: true,
      subtitle: typeof input.subtitle === 'string' ? input.subtitle.trim() : '',
      description: typeof input.description === 'string' ? input.description.trim() : '',
      bannerImage: typeof input.bannerImage === 'string' && input.bannerImage.trim() ? input.bannerImage.trim() : null,
      sourceUrl: typeof input.sourceUrl === 'string' && input.sourceUrl.trim() ? input.sourceUrl.trim() : null,
      sourceId: null,
      tags: tags.includes('手动添加') ? tags : [...tags, '手动添加'],
      timeNote: typeof input.timeNote === 'string' && input.timeNote.trim() ? input.timeNote.trim() : null,
      rewards: typeof input.rewards === 'string' && input.rewards.trim() ? input.rewards.trim() : null,
    },
  };
}

export function sanitizeSettingsPatch(patch) {
  const out = {};
  if (!patch || typeof patch !== 'object') return out;

  if (patch.autoRefreshMinutes !== undefined) {
    const n = Number(patch.autoRefreshMinutes);
    if (Number.isFinite(n) && n >= 0 && n <= 1440) {
      out.autoRefreshMinutes = Math.round(n);
    }
  }
  if (patch.region === 'cn' || patch.region === 'global') {
    out.region = patch.region;
  }
  if (Array.isArray(patch.enabledGames)) {
    const list = patch.enabledGames.map((g) => String(g).trim()).filter(Boolean);
    if (list.length > 0) out.enabledGames = [...new Set(list)];
  }
  if (Array.isArray(patch.disabledGames)) {
    out.disabledGames = [...new Set(patch.disabledGames.map((g) => String(g).trim()).filter(Boolean))];
  }
  if (typeof patch.onboardingDone === 'boolean') {
    out.onboardingDone = patch.onboardingDone;
  }
  if (patch.theme === 'dark' || patch.theme === 'light') {
    out.theme = patch.theme;
  }
  if (patch.remindBeforeStartHours !== undefined) {
    const n = Number(patch.remindBeforeStartHours);
    if (Number.isFinite(n) && n >= 0 && n <= 168) {
      out.remindBeforeStartHours = Math.round(n);
    }
  }
  if (patch.remindBeforeEndHours !== undefined) {
    const n = Number(patch.remindBeforeEndHours);
    if (Number.isFinite(n) && n >= 0 && n <= 168) {
      out.remindBeforeEndHours = Math.round(n);
    }
  }
  if (typeof patch.browserNotify === 'boolean') {
    out.browserNotify = patch.browserNotify;
  }
  if (Array.isArray(patch.hiddenCategories)) {
    out.hiddenCategories = [...new Set(patch.hiddenCategories.filter((c) => c in CATEGORIES))];
  }
  if (typeof patch.showLongTerm === 'boolean') {
    out.showLongTerm = patch.showLongTerm;
  }
  if (typeof patch.showEnded === 'boolean') {
    out.showEnded = patch.showEnded;
  }
  if (patch.timelineRangeDays !== undefined) {
    const n = Number(patch.timelineRangeDays);
    if (Number.isFinite(n) && n >= 7 && n <= 120) {
      out.timelineRangeDays = Math.round(n);
    }
  }
  return out;
}
