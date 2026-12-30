/**
 * 明日方舟 (Arknights) 官方公告实时抓取器（无需登录/Cookie/VPN）。
 * - 国服 (cn): https://ak.hypergryph.com/api/news (page 从 1 开始!) + 详情页 https://ak.hypergryph.com/news/{cid}
 * - 国际服 (global): https://ark-us-static-online.yo-star.com/announce/Android/announcement.meta.json + 公告页 webUrl
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const USER_AGENT = 'GameEventCalendar/1.0';

export const ARKNIGHTS_ENDPOINTS = Object.freeze({
  cn: Object.freeze({
    apiBase: 'https://ak.hypergryph.com/api/news',
    detailBase: 'https://ak.hypergryph.com/news',
    activityPages: Object.freeze([1, 2, 3]),
    announcementPages: Object.freeze([1]),
  }),
  global: Object.freeze({
    metaUrl: 'https://ark-us-static-online.yo-star.com/announce/Android/announcement.meta.json',
    sourceUrl: 'https://ark-us-static-online.yo-star.com/announce/Android/announcement.meta.json',
  }),
});

const CN_NOISE_FETCH_RE = /未成年人.*游戏.*通知|防沉迷|公平运营|封禁|违规.*公示|处罚公告|外挂处理|标签强制刷新/;
const CN_FLASH_MAINT_RE = /闪断更新公告/;
const CN_FLASH_KEEP_RE = /补偿|版本更新|停机维护/;
const GL_NOISE_FETCH_RE = /official statement on fair play|official statement on reclamation|anti-?addiction|ban notice|suspended accounts|violation|fair play/i;
const GL_SYSTEM_KEEP_RE = /maintenance|version update|update notice|compensation/i;

export function buildArknightsAnnouncementUrls(region = 'cn') {
  const key = region === 'global' ? 'global' : 'cn';
  if (key === 'global') {
    const cfg = ARKNIGHTS_ENDPOINTS.global;
    return {
      region: key,
      metaUrl: cfg.metaUrl,
      listUrls: [cfg.metaUrl],
      sourceUrl: cfg.sourceUrl,
    };
  }
  const cfg = ARKNIGHTS_ENDPOINTS.cn;
  const listUrls = [
    ...cfg.activityPages.map((p) => `${cfg.apiBase}?page=${p}&category=ACTIVITY`),
    ...cfg.announcementPages.map((p) => `${cfg.apiBase}?page=${p}&category=ANNOUNCEMENT`),
  ];
  return {
    region: key,
    apiBase: cfg.apiBase,
    detailBase: cfg.detailBase,
    listUrls,
    sourceUrl: `${cfg.apiBase}?page=1&category=ACTIVITY`,
  };
}

/**
 * 依据国际服 announcement.meta.json 的 month/day 与当前时间推断最合理的 UTC+0 日期（毫秒时间戳）。
 */
export function inferGlobalDisplayTimeMs(month, day, nowMs = Date.now()) {
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(d) || d < 1 || d > 31) {
    return null;
  }
  const nowDate = new Date(nowMs);
  const nowYear = nowDate.getUTCFullYear();
  let year = nowYear;
  const candidate = Date.UTC(year, m - 1, d, 12, 0, 0);
  // 若按当前年份算出比 now 晚超过 60 天，说明是去年发布的条目（如 1 月时看到去年 12 月公告）
  if (candidate - nowMs > 60 * DAY_MS) {
    year -= 1;
  }
  return Date.UTC(year, m - 1, d, 12, 0, 0);
}

function shouldSkipCnDetail(rawItem) {
  const title = String(rawItem?.title || '');
  const brief = String(rawItem?.brief || '');
  if (!title.trim()) return true;
  if (CN_NOISE_FETCH_RE.test(title)) return true;
  if (CN_FLASH_MAINT_RE.test(title) && !CN_FLASH_KEEP_RE.test(`${title} ${brief}`)) return true;
  return false;
}

function shouldSkipGlobalDetail(rawItem) {
  const title = String(rawItem?.title || '').replace(/\s+/g, ' ');
  const group = String(rawItem?.group || '').toUpperCase();
  if (!title.trim()) return true;
  if (GL_NOISE_FETCH_RE.test(title)) return true;
  if (group === 'SYSTEM' && !GL_SYSTEM_KEEP_RE.test(title)) return true;
  return false;
}

async function fetchWithTimeout(url, { timeoutMs, fetchImpl, accept, asText = false, label }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: accept,
        'User-Agent': USER_AGENT,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`明日方舟接口 ${label} 返回 HTTP ${res.status}`);
    }
    if (asText) {
      return await res.text();
    }
    const payload = await res.json();
    if (!payload || typeof payload !== 'object') {
      throw new Error(`明日方舟接口 ${label} 返回格式异常`);
    }
    return payload;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error(`明日方舟接口 ${label} 请求超时（>${timeoutMs}ms）`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function mapWithConcurrency(list, concurrency, worker) {
  const limit = Math.max(1, Math.min(concurrency, list.length || 1));
  const results = new Array(list.length);
  let cursor = 0;

  async function run() {
    while (true) {
      const idx = cursor++;
      if (idx >= list.length) break;
      results[idx] = await worker(list[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => run()));
  return results;
}

async function fetchCnAnnouncements({
  timeoutMs,
  fetchImpl,
  detailMaxAgeDays,
  maxDetailItems,
  detailConcurrency,
  now,
}) {
  const cfg = ARKNIGHTS_ENDPOINTS.cn;
  const warnings = [];
  const tasks = [
    ...cfg.activityPages.map((page) => ({ category: 'ACTIVITY', page })),
    ...cfg.announcementPages.map((page) => ({ category: 'ANNOUNCEMENT', page })),
  ];

  const listResponses = await Promise.allSettled(
    tasks.map(({ category, page }) => {
      const url = `${cfg.apiBase}?page=${page}&category=${category}`;
      return fetchWithTimeout(url, {
        timeoutMs,
        fetchImpl,
        accept: 'application/json',
        label: `${category}#${page}`,
      }).then((payload) => {
        if (payload.code !== undefined && payload.code !== 0) {
          throw new Error(`明日方舟接口 ${category}#${page} 业务错误：code=${payload.code}`);
        }
        return { category, page, list: Array.isArray(payload?.data?.list) ? payload.data.list : [] };
      });
    }),
  );

  const byCid = new Map();
  let successCount = 0;
  for (let i = 0; i < listResponses.length; i++) {
    const r = listResponses[i];
    if (r.status === 'fulfilled') {
      successCount += 1;
      for (const entry of r.value.list) {
        const cid = entry?.cid != null ? String(entry.cid).trim() : '';
        if (!cid || byCid.has(cid)) continue;
        const displayTimeSec = Number(entry.displayTime);
        const displayTimeMs = Number.isFinite(displayTimeSec) && displayTimeSec > 0
          ? displayTimeSec * 1000
          : null;
        byCid.set(cid, {
          id: cid,
          title: String(entry.title || '').trim(),
          group: r.value.category,
          displayTimeMs,
          displayTime: displayTimeMs ? new Date(displayTimeMs).toISOString() : null,
          cover: entry.cover || entry.extraCover || null,
          brief: String(entry.brief || '').trim(),
          author: String(entry.author || '').trim(),
          url: `${cfg.detailBase}/${encodeURIComponent(cid)}`,
          html: null,
        });
      }
    } else {
      const t = tasks[i];
      warnings.push(`国服列表 ${t.category}#${t.page} 拉取失败：${r.reason?.message || String(r.reason)}`);
    }
  }

  if (successCount === 0) {
    throw new Error(warnings[0] || '明日方舟国服公告列表全部拉取失败');
  }

  const allItems = [...byCid.values()].sort((a, b) => (b.displayTimeMs || 0) - (a.displayTimeMs || 0));
  const cutoffMs = now - detailMaxAgeDays * DAY_MS;

  const detailTargets = allItems
    .filter((item) => {
      if (shouldSkipCnDetail(item)) return false;
      if (item.displayTimeMs != null && item.displayTimeMs < cutoffMs) return false;
      return true;
    })
    .slice(0, maxDetailItems);

  await mapWithConcurrency(detailTargets, detailConcurrency, async (item) => {
    try {
      item.html = await fetchWithTimeout(item.url, {
        timeoutMs,
        fetchImpl,
        accept: 'text/html,application/xhtml+xml',
        asText: true,
        label: `news/${item.id}`,
      });
    } catch (err) {
      warnings.push(`国服详情 news/${item.id} 拉取失败：${err?.message || String(err)}`);
    }
  });

  return {
    items: allItems,
    fetchedAt: new Date(now).toISOString(),
    region: 'cn',
    sourceUrl: `${cfg.apiBase}?page=1&category=ACTIVITY`,
    warnings,
  };
}

async function fetchGlobalAnnouncements({
  timeoutMs,
  fetchImpl,
  detailMaxAgeDays,
  maxDetailItems,
  detailConcurrency,
  now,
}) {
  const cfg = ARKNIGHTS_ENDPOINTS.global;
  const warnings = [];
  const meta = await fetchWithTimeout(cfg.metaUrl, {
    timeoutMs,
    fetchImpl,
    accept: 'application/json',
    label: 'global announcement.meta.json',
  });

  const rawList = Array.isArray(meta?.announceList) ? meta.announceList : [];
  const byId = new Map();
  for (const entry of rawList) {
    const id = entry?.announceId != null ? String(entry.announceId).trim() : '';
    if (!id || byId.has(id)) continue;
    const displayTimeMs = inferGlobalDisplayTimeMs(entry.month, entry.day, now);
    const webUrl = typeof entry.webUrl === 'string' && /^https?:\/\//i.test(entry.webUrl.trim())
      ? entry.webUrl.trim()
      : null;
    byId.set(id, {
      id,
      title: String(entry.title || '').trim(),
      group: String(entry.group || 'ACTIVITY').toUpperCase(),
      day: entry.day ?? null,
      month: entry.month ?? null,
      displayTimeMs,
      displayTime: displayTimeMs ? new Date(displayTimeMs).toISOString() : null,
      cover: null,
      brief: '',
      url: webUrl,
      html: null,
      isFocus: meta?.focusAnnounceId != null && String(meta.focusAnnounceId) === id,
    });
  }

  const allItems = [...byId.values()].sort((a, b) => (b.displayTimeMs || 0) - (a.displayTimeMs || 0));
  const cutoffMs = now - detailMaxAgeDays * DAY_MS;

  const detailTargets = allItems
    .filter((item) => {
      if (!item.url) return false;
      if (shouldSkipGlobalDetail(item)) return false;
      if (item.displayTimeMs != null && item.displayTimeMs < cutoffMs) return false;
      return true;
    })
    .slice(0, maxDetailItems);

  await mapWithConcurrency(detailTargets, detailConcurrency, async (item) => {
    try {
      item.html = await fetchWithTimeout(item.url, {
        timeoutMs,
        fetchImpl,
        accept: 'text/html,application/xhtml+xml',
        asText: true,
        label: `global/${item.id}`,
      });
    } catch (err) {
      warnings.push(`国际服详情 global/${item.id} 拉取失败：${err?.message || String(err)}`);
    }
  });

  return {
    items: allItems,
    fetchedAt: new Date(now).toISOString(),
    region: 'global',
    sourceUrl: cfg.sourceUrl,
    warnings,
  };
}

/**
 * 拉取明日方舟国服或国际服官方公告列表与近期详情页 HTML。
 * @param {'cn'|'global'} [region='cn']
 * @param {{
 *   timeoutMs?: number,
 *   fetchImpl?: typeof fetch,
 *   detailMaxAgeDays?: number,
 *   maxDetailItems?: number,
 *   detailConcurrency?: number,
 *   now?: number,
 * }} [options]
 */
export async function fetchArknightsAnnouncements(
  region = 'cn',
  {
    timeoutMs = 8000,
    fetchImpl = fetch,
    detailMaxAgeDays = 45,
    maxDetailItems = 18,
    detailConcurrency = 5,
    now = Date.now(),
  } = {},
) {
  const normalizedRegion = region === 'global' ? 'global' : 'cn';
  if (normalizedRegion === 'global') {
    return fetchGlobalAnnouncements({
      timeoutMs,
      fetchImpl,
      detailMaxAgeDays,
      maxDetailItems,
      detailConcurrency,
      now,
    });
  }
  return fetchCnAnnouncements({
    timeoutMs,
    fetchImpl,
    detailMaxAgeDays,
    maxDetailItems,
    detailConcurrency,
    now,
  });
}
