/**
 * 白银之城 (Silver Palace) 官方新闻/公告 API 实时抓取器（无需登录/Cookie/VPN）。
 * 支持国服 (cn / leyuansu) 与国际服 (global / elementagames，简体中文)。
 */

export const SILVERPALACE_ENDPOINTS = Object.freeze({
  cn: Object.freeze({
    siteUrl: 'https://silverpalace.leyuansu.com',
    apiBaseUrl: 'https://silverpalace.leyuansu.com/server/index.php/home',
    lang: 'zh-cn',
  }),
  global: Object.freeze({
    siteUrl: 'https://silverpalace.elementagames.com',
    apiBaseUrl: 'https://silverpalace.elementagames.com/server/index.php/home',
    lang: 'zh-cn',
  }),
});

const DETAIL_SKIP_PATTERNS = [
  /违规账号处罚公示/,
  /防沉迷系统说明/,
  /公平运营声明/,
  /BIOS说明指引/,
  /招募FAQ/,
];

/**
 * 判断公告标题是否属于无需拉取详情的纯噪音条目。
 */
export function shouldSkipDetailFetch(title) {
  const t = String(title || '').trim();
  if (!t) return true;
  return DETAIL_SKIP_PATTERNS.some((re) => re.test(t));
}

export function buildSilverPalaceListUrl(region = 'cn', page = 1, size = 20) {
  const key = region === 'global' ? 'global' : 'cn';
  const cfg = SILVERPALACE_ENDPOINTS[key];
  const qs = new URLSearchParams({
    lang: cfg.lang,
    page: String(page),
    size: String(size),
  }).toString();
  return `${cfg.apiBaseUrl}/news_list?${qs}`;
}

export function buildSilverPalaceDetailUrl(id, region = 'cn') {
  const key = region === 'global' ? 'global' : 'cn';
  const cfg = SILVERPALACE_ENDPOINTS[key];
  const qs = new URLSearchParams({ id: String(id) }).toString();
  return `${cfg.apiBaseUrl}/news_detail?${qs}`;
}

export function buildSilverPalaceDetailPageUrl(id, region = 'cn') {
  const key = region === 'global' ? 'global' : 'cn';
  const cfg = SILVERPALACE_ENDPOINTS[key];
  return `${cfg.siteUrl}/${cfg.lang}/newsDetail?id=${encodeURIComponent(String(id))}`;
}

export function buildSilverPalaceAnnouncementUrls(region = 'cn') {
  const key = region === 'global' ? 'global' : 'cn';
  const cfg = SILVERPALACE_ENDPOINTS[key];
  const listUrl = buildSilverPalaceListUrl(key, 1, 20);
  return {
    region: key,
    listUrl,
    contentUrl: `${cfg.apiBaseUrl}/news_detail?id={id}`,
    detailUrlTemplate: `${cfg.apiBaseUrl}/news_detail?id={id}`,
    detailPageTemplate: `${cfg.siteUrl}/${cfg.lang}/newsDetail?id={id}`,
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
      throw new Error(`白银之城公告接口 ${label} 返回 HTTP ${res.status}`);
    }
    const payload = await res.json();
    if (!payload || typeof payload !== 'object') {
      throw new Error(`白银之城公告接口 ${label} 返回格式异常`);
    }
    if (payload.code !== undefined && Number(payload.code) !== 0) {
      throw new Error(`白银之城公告接口 ${label} 业务错误：${payload.msg || payload.message || payload.code}`);
    }
    return payload;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error(`白银之城公告接口 ${label} 请求超时（>${timeoutMs}ms）`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function mapWithConcurrency(items, concurrency, worker) {
  const limit = Math.max(1, Math.floor(concurrency) || 1);
  const results = new Array(items.length);
  let cursor = 0;

  async function runWorker() {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = [];
  for (let i = 0; i < Math.min(limit, items.length); i++) {
    workers.push(runWorker());
  }
  await Promise.all(workers);
  return results;
}

/**
 * 分页拉取白银之城官方公告列表，并并发拉取非噪音公告详情。
 * @param {'cn'|'global'} [region='cn']
 * @param {{ timeoutMs?: number, maxPages?: number, concurrency?: number, pageSize?: number, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<{ listData: object, contentData: object, warnings: string[], fetchedAt: string, region: 'cn'|'global', sourceUrl: string }>}
 */
export async function fetchSilverPalaceAnnouncements(
  region = 'cn',
  { timeoutMs = 16000, maxPages = 3, concurrency = 5, pageSize = 20, fetchImpl = fetch } = {},
) {
  const urls = buildSilverPalaceAnnouncementUrls(region);
  const warnings = [];
  const capPages = Math.max(1, Math.floor(maxPages) || 3);

  const firstPage = await fetchJsonWithTimeout(buildSilverPalaceListUrl(urls.region, 1, pageSize), {
    timeoutMs,
    fetchImpl,
    label: `news_list(${urls.region},p1)`,
  });

  const totalPage = Math.max(1, Number(firstPage?.data?.total_page) || 1);
  const pagesToFetch = Math.min(totalPage, capPages);
  const extraPageResults =
    pagesToFetch > 1
      ? await Promise.all(
          Array.from({ length: pagesToFetch - 1 }, (_, i) => {
            const p = i + 2;
            return fetchJsonWithTimeout(buildSilverPalaceListUrl(urls.region, p, pageSize), {
              timeoutMs,
              fetchImpl,
              label: `news_list(${urls.region},p${p})`,
            }).catch((err) => {
              warnings.push(`第 ${p} 页公告列表抓取失败：${err.message}`);
              return null;
            });
          }),
        )
      : [];

  const seenIds = new Set();
  const listItems = [];
  for (const pagePayload of [firstPage, ...extraPageResults]) {
    for (const item of pagePayload?.data?.list || []) {
      if (!item || item.id == null) continue;
      const key = String(item.id);
      if (seenIds.has(key)) continue;
      seenIds.add(key);
      listItems.push(item);
    }
  }

  const detailTargets = listItems.filter((item) => !shouldSkipDetailFetch(item.title));
  const detailResults = await mapWithConcurrency(detailTargets, concurrency, async (item) => {
    const id = String(item.id);
    try {
      const payload = await fetchJsonWithTimeout(buildSilverPalaceDetailUrl(id, urls.region), {
        timeoutMs,
        fetchImpl,
        label: `news_detail(${urls.region},${id})`,
      });
      return payload?.data || null;
    } catch (err) {
      warnings.push(`公告详情 id=${id}（${item.title}）抓取失败，已回退列表摘要：${err.message}`);
      return null;
    }
  });

  const details = detailResults.filter(Boolean);

  return {
    listData: {
      code: 0,
      data: {
        list: listItems,
        server_time: firstPage?.data?.server_time ?? null,
        total_page: totalPage,
        current_page: 1,
      },
    },
    contentData: {
      code: 0,
      data: {
        list: details,
      },
    },
    warnings,
    fetchedAt: new Date().toISOString(),
    region: urls.region,
    sourceUrl: urls.sourceUrl,
  };
}
