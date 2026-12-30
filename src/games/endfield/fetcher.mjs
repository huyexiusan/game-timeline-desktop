/**
 * 明日方舟：终末地 (Arknights: Endfield) 官方公告 API 实时抓取器（无需登录/Cookie）。
 * 支持国服 (cn / Hypergryph) 与国际服 (global / Gryphline，简体中文)。
 */

export const ENDFIELD_USER_AGENT =
  'Mozilla/5.0 (Windows NT 6.2; Win64; x64) AppleWebKit/537.36 Chrome/87.0.4280.144 Safari/537.36 PC/WIN/HGSDK HGWebPC/1.30.1';

export const ENDFIELD_ENDPOINTS = Object.freeze({
  cn: Object.freeze({
    baseUrl: 'https://game-hub.hypergryph.com/bulletin/v2/aggregate',
    params: Object.freeze({
      lang: 'zh-cn',
      platform: 'Windows',
      channel: '1',
      type: '0',
      code: 'endfield_5SD9TN',
      hideDetail: '0',
    }),
  }),
  global: Object.freeze({
    baseUrl: 'https://game-hub.gryphline.com/bulletin/v2/aggregate',
    params: Object.freeze({
      lang: 'zh-cn',
      platform: 'Windows',
      channel: '6',
      type: '0',
      code: 'endfield_U35PW8',
      hideDetail: '0',
      server: '3',
    }),
  }),
});

export function buildEndfieldAnnouncementUrls(region = 'cn') {
  const key = region === 'global' ? 'global' : 'cn';
  const cfg = ENDFIELD_ENDPOINTS[key];
  const qs = new URLSearchParams(cfg.params).toString();
  const listUrl = `${cfg.baseUrl}?${qs}`;
  return {
    region: key,
    listUrl,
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
        'User-Agent': ENDFIELD_USER_AGENT,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`终末地公告接口 ${label} 返回 HTTP ${res.status}`);
    }
    const payload = await res.json();
    if (!payload || typeof payload !== 'object') {
      throw new Error(`终末地公告接口 ${label} 返回格式异常`);
    }
    if (payload.code !== undefined && payload.code !== 0) {
      throw new Error(`终末地公告接口 ${label} 业务错误：${payload.msg || payload.code}`);
    }
    return payload;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error(`终末地公告接口 ${label} 请求超时（>${timeoutMs}ms）`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 拉取终末地官方聚合公告列表（type=0 已包含全部活动/更新/新闻详情）。
 * @param {'cn'|'global'} [region='cn']
 * @param {{ timeoutMs?: number, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<{ listData: object, fetchedAt: string, region: 'cn'|'global', sourceUrl: string }>}
 */
export async function fetchEndfieldAnnouncements(region = 'cn', { timeoutMs = 12000, fetchImpl = fetch } = {}) {
  const urls = buildEndfieldAnnouncementUrls(region);
  const listData = await fetchJsonWithTimeout(urls.listUrl, {
    timeoutMs,
    fetchImpl,
    label: `aggregate(${urls.region})`,
  });

  return {
    listData,
    fetchedAt: new Date().toISOString(),
    region: urls.region,
    sourceUrl: urls.sourceUrl,
  };
}
