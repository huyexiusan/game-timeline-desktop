/**
 * 鸣潮 (Wuthering Waves) 官方公告与活动实时抓取器（无需登录/Cookie）。
 * - 国服 (cn):
 *   1. 官网公告 JSON (media-cdn-mingchao.kurogame.com/akiwebsite/website2.0/json/G152/zh/)
 *   2. 库洛官方 Wiki 首页接口 (api.kurobbs.com/wiki/core/homepage/getPage, wiki_type=9) — 含结构化唤取/活动倒计时与官图
 * - 国际服 (global):
 *   1. 国际服官网繁体中文 JSON (hw-media-cdn-mingchao.kurogame.com/akiwebsite/website2.0/json/G152/zh-tw/)
 */

const USER_AGENT = 'GameEventCalendar/1.0';

export const WUWA_ENDPOINTS = Object.freeze({
  cn: Object.freeze({
    menuUrl: 'https://media-cdn-mingchao.kurogame.com/akiwebsite/website2.0/json/G152/zh/ArticleMenu.json',
    articleBaseUrl: 'https://media-cdn-mingchao.kurogame.com/akiwebsite/website2.0/json/G152/zh/article',
    detailPageBase: 'https://mc.kurogames.com/main/news/detail',
    wikiPageUrl: 'https://api.kurobbs.com/wiki/core/homepage/getPage',
  }),
  global: Object.freeze({
    menuUrl: 'https://hw-media-cdn-mingchao.kurogame.com/akiwebsite/website2.0/json/G152/zh-tw/ArticleMenu.json',
    articleBaseUrl: 'https://hw-media-cdn-mingchao.kurogame.com/akiwebsite/website2.0/json/G152/zh-tw/article',
    detailPageBase: 'https://wutheringwaves.kurogames.com/zh-tw/main/news/detail',
    wikiPageUrl: null,
  }),
});

export function buildWuwaAnnouncementUrls(region = 'cn') {
  const key = region === 'global' ? 'global' : 'cn';
  const cfg = WUWA_ENDPOINTS[key];
  return {
    region: key,
    listUrl: cfg.menuUrl,
    wikiUrl: cfg.wikiPageUrl,
    sourceUrl: cfg.menuUrl,
  };
}

async function fetchJsonWithTimeout(url, { method = 'GET', headers = {}, body, timeoutMs, fetchImpl, label }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method,
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
        ...headers,
      },
      body,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`鸣潮接口 ${label} 返回 HTTP ${res.status}`);
    }
    const payload = await res.json();
    if (!payload || typeof payload !== 'object') {
      throw new Error(`鸣潮接口 ${label} 返回格式异常`);
    }
    return payload;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error(`鸣潮接口 ${label} 请求超时（>${timeoutMs}ms）`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const NOISE_TITLE_RE = /(PV|戰鬥演示|战斗演示|檔案公開|档案公开|檔案回顧|档案回顾|群星交錯|群星交错|威脅集錄|威胁集录|壁紙|壁纸|獲獎名單|获奖名单|Mycard|最低支[持援]系統版本|最低支持系统版本|資源分級|资源分级|鴻蒙版|鸿蒙版|全新運具|全新运具|新地區預告|新地区预告|FAQ|PlayStation|創作者|創作徵集|创作征集)/i;

const RELEVANT_TITLE_RE = /(版本[內内]容[說说]明|活動喚取|活动唤取|活動預告|活动预告|終焉矩陣|终焉矩阵|更新維護|更新维护|全平台活動|全平台活动|限時活動|限时活动|簽到|签到|探索委託|探索委托|深塔|冥歌海墟|全息戰略|全息战略)/i;

function sortByDateDesc(list) {
  return [...list].sort((a, b) =>
    String(b?.startTime || b?.createTime || '').localeCompare(String(a?.startTime || a?.createTime || '')),
  );
}

export function selectArticlesToFetch(menuList, region = 'cn', { maxArticles = 8 } = {}) {
  if (!Array.isArray(menuList)) return [];
  const sorted = sortByDateDesc(menuList);
  const picked = [];
  const seen = new Set();

  // 1) 确保最新一条版本内容说明排在首位
  const patchNote = sorted.find((a) => /版本[內内]容[說说]明/.test(String(a?.articleTitle || '')));
  if (patchNote && patchNote.articleId != null) {
    picked.push(patchNote);
    seen.add(String(patchNote.articleId));
  }

  // 2) 仅取最新 45 天内或前 24 条相关公告，避免拉取历史旧版本
  const cutoffMs = patchNote
    ? (Date.parse(String(patchNote.startTime || patchNote.createTime || '').replace(' ', 'T') + '+08:00') || Date.now()) - 12 * 86400000
    : Date.now() - 45 * 86400000;

  for (const a of sorted) {
    if (picked.length >= maxArticles) break;
    if (!a || a.articleId == null || seen.has(String(a.articleId))) continue;
    const title = String(a.articleTitle || '');
    if (!title || NOISE_TITLE_RE.test(title)) continue;
    if (!RELEVANT_TITLE_RE.test(title)) continue;
    const ts = Date.parse(String(a.startTime || a.createTime || '').replace(' ', 'T') + '+08:00');
    if (Number.isFinite(ts) && ts < cutoffMs) continue;
    // 国服额外避免拉取旧版本内容说明
    if (/版本[內内]容[說说]明/.test(title) && patchNote && a.articleId !== patchNote.articleId) continue;
    picked.push(a);
    seen.add(String(a.articleId));
  }

  return picked;
}

async function fetchWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  const n = Math.min(concurrency, Math.max(1, items.length));
  await Promise.all(Array.from({ length: n }, () => worker()));
  return results;
}

/**
 * 抓取鸣潮官方公告与（国服）库洛 Wiki 结构化活动数据。
 * @param {'cn'|'global'} [region='cn']
 * @param {{ timeoutMs?: number, concurrency?: number, maxArticles?: number, fetchImpl?: typeof fetch }} [options]
 */
export async function fetchWuwaAnnouncements(
  region = 'cn',
  { timeoutMs = 15000, concurrency = 4, maxArticles, fetchImpl = fetch } = {},
) {
  const key = region === 'global' ? 'global' : 'cn';
  const cfg = WUWA_ENDPOINTS[key];
  const limit = maxArticles ?? (key === 'global' ? 8 : 4);
  const warnings = [];

  const tasks = [
    fetchJsonWithTimeout(cfg.menuUrl, { timeoutMs, fetchImpl, label: `ArticleMenu(${key})` }),
  ];
  if (cfg.wikiPageUrl) {
    tasks.push(
      fetchJsonWithTimeout(cfg.wikiPageUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          wiki_type: '9',
          source: 'h5',
        },
        body: 'wiki_type=9',
        timeoutMs,
        fetchImpl,
        label: 'kurobbsWiki(cn)',
      }),
    );
  }

  const settled = await Promise.allSettled(tasks);
  let menuList = [];
  if (settled[0].status === 'fulfilled' && Array.isArray(settled[0].value)) {
    menuList = settled[0].value;
  } else {
    const msg = settled[0].status === 'rejected' ? settled[0].reason?.message : 'ArticleMenu 格式异常';
    warnings.push(`鸣潮官网菜单拉取失败：${msg}`);
  }

  let wikiData = null;
  if (cfg.wikiPageUrl && settled[1]) {
    if (settled[1].status === 'fulfilled' && settled[1].value?.code === 200) {
      wikiData = settled[1].value.data || null;
    } else {
      const msg = settled[1].status === 'rejected'
        ? settled[1].reason?.message
        : `code=${settled[1].value?.code} ${settled[1].value?.msg || ''}`;
      warnings.push(`库洛 Wiki 活动看板拉取失败：${msg}`);
    }
  }

  if (menuList.length === 0 && !wikiData) {
    throw new Error(warnings.join('；') || `鸣潮（${key}）公告接口全部不可用`);
  }

  const targets = selectArticlesToFetch(menuList, key, { maxArticles: limit });
  const detailResults = await fetchWithConcurrency(targets, concurrency, async (meta) => {
    const id = String(meta.articleId);
    const url = `${cfg.articleBaseUrl}/${encodeURIComponent(id)}.json`;
    try {
      const detail = await fetchJsonWithTimeout(url, { timeoutMs, fetchImpl, label: `article/${id}(${key})` });
      return {
        ...meta,
        ...detail,
        articleUrl: `${cfg.detailPageBase}/${encodeURIComponent(id)}`,
      };
    } catch (err) {
      warnings.push(`鸣潮公告详情 ${id} 拉取失败：${err?.message || err}`);
      return null;
    }
  });

  return {
    articles: detailResults.filter(Boolean),
    menuList,
    wikiData,
    warnings,
    fetchedAt: new Date().toISOString(),
    region: key,
    sourceUrl: cfg.menuUrl,
  };
}
