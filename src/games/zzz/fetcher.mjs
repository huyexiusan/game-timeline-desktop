/**
 * 绝区零 (Zenless Zone Zero) 官方公告 API 实时抓取器（无需登录/Cookie/DS）。
 * 支持国服 (cn) 与国际服 (global / prod_gf_jp，简体中文)。
 */

export const ZZZ_ENDPOINTS = Object.freeze({
  cn: Object.freeze({
    baseUrl: 'https://announcement-api.mihoyo.com/common/nap_cn/announcement/api',
    fallbackBaseUrls: Object.freeze([
      'https://api-takumi.mihoyo.com/common/nap_cn/announcement/api',
    ]),
    params: Object.freeze({
      game: 'nap',
      game_biz: 'nap_cn',
      lang: 'zh-cn',
      bundle_id: 'nap_cn',
      channel_id: '1',
      level: '60',
      platform: 'pc',
      region: 'prod_gf_cn',
      uid: '100000000',
    }),
  }),
  global: Object.freeze({
    baseUrl: 'https://sg-announcement-api.hoyoverse.com/common/nap_global/announcement/api',
    params: Object.freeze({
      game: 'nap',
      game_biz: 'nap_global',
      lang: 'zh-cn',
      bundle_id: 'nap_global',
      channel_id: '1',
      level: '60',
      platform: 'pc',
      region: 'prod_gf_jp',
      uid: '100000000',
    }),
  }),
});

export function buildZzzAnnouncementUrls(region = 'cn') {
  const key = region === 'global' ? 'global' : 'cn';
  const cfg = ZZZ_ENDPOINTS[key];
  const qs = new URLSearchParams(cfg.params).toString();
  const listUrl = `${cfg.baseUrl}/getAnnList?${qs}`;
  const contentUrl = `${cfg.baseUrl}/getAnnContent?${qs}`;
  return {
    region: key,
    listUrl,
    contentUrl,
    sourceUrl: listUrl,
  };
}

async function fetchJsonWithTimeout(url, { timeoutMs, fetchImpl, label }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'GameEventCalendar/1.0',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`绝区零公告接口 ${label} 返回 HTTP ${res.status}`);
    }
    const payload = await res.json();
    if (!payload || typeof payload !== 'object') {
      throw new Error(`绝区零公告接口 ${label} 返回格式异常`);
    }
    if (payload.retcode !== undefined && payload.retcode !== 0) {
      throw new Error(`绝区零公告接口 ${label} 业务错误：${payload.message || payload.retcode}`);
    }
    return payload;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error(`绝区零公告接口 ${label} 请求超时（>${timeoutMs}ms）`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 并行拉取绝区零官方公告列表与正文。
 * @param {'cn'|'global'} [region='cn']
 * @param {{ timeoutMs?: number, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<{ listData: object, contentData: object, fetchedAt: string, region: 'cn'|'global', sourceUrl: string }>}
 */
export async function fetchZzzAnnouncements(region = 'cn', { timeoutMs = 12000, fetchImpl = fetch } = {}) {
  const key = region === 'global' ? 'global' : 'cn';
  const cfg = ZZZ_ENDPOINTS[key];
  const qs = new URLSearchParams(cfg.params).toString();
  const baseCandidates = [cfg.baseUrl, ...(cfg.fallbackBaseUrls || [])];
  const perHostTimeout = baseCandidates.length > 1 ? Math.min(timeoutMs, 10000) : timeoutMs;

  let lastErr;
  for (const baseUrl of baseCandidates) {
    const listUrl = `${baseUrl}/getAnnList?${qs}`;
    const contentUrl = `${baseUrl}/getAnnContent?${qs}`;
    try {
      const [listData, contentData] = await Promise.all([
        fetchJsonWithTimeout(listUrl, { timeoutMs: perHostTimeout, fetchImpl, label: `getAnnList(${key})` }),
        fetchJsonWithTimeout(contentUrl, { timeoutMs: perHostTimeout, fetchImpl, label: `getAnnContent(${key})` }),
      ]);
      return {
        listData,
        contentData,
        fetchedAt: new Date().toISOString(),
        region: key,
        sourceUrl: listUrl,
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}
