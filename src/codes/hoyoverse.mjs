/**
 * 米哈游三款游戏（崩坏：星穹铁道 / 原神 / 绝区零）兑换码抓取与解析模块。
 * - 国服：走米游社官方公开接口（home/new + user_instant/list 发现 act_id -> miyolive/index -> refreshCode），无需登录。
 * - 国际服：合并 api.ennead.cc（主）与 hoyo-codes.seria.moe（备/补），均无需登录。
 * - 诚实原则：接口无码或已过期时返回空列表与说明，绝不编造兑换码。
 * - 零 emoji 原则：输出内容统一去除 emoji，仅保留文字与常规排版符号。
 */

export const HOYO_GAME_CONFIGS = Object.freeze({
  hsr: Object.freeze({
    id: 'hsr',
    name: '崩坏：星穹铁道',
    shortName: '星铁',
    color: '#7c6cf0',
    gid: 6,
    officialUid: '80823548',
    enneadSlug: 'starrail',
    seriaSlug: 'hkrpg',
    cnRedeemHint: '游戏内「手机 - 右上角菜单 - 兑换码」兑换',
    globalRedeemUrl: (code) => `https://hsr.hoyoverse.com/gift?code=${encodeURIComponent(code)}`,
  }),
  genshin: Object.freeze({
    id: 'genshin',
    name: '原神',
    shortName: '原神',
    color: '#2ea7d6',
    gid: 2,
    officialUid: '75276539',
    enneadSlug: 'genshin',
    seriaSlug: 'genshin',
    cnRedeemHint: '游戏内「派蒙菜单 - 设置 - 账户 - 兑换码」兑换',
    globalRedeemUrl: (code) => `https://genshin.hoyoverse.com/en/gift?code=${encodeURIComponent(code)}`,
  }),
  zzz: Object.freeze({
    id: 'zzz',
    name: '绝区零',
    shortName: '绝区零',
    color: '#e69b27',
    gid: 8,
    officialUid: '152039148',
    enneadSlug: 'zenless',
    seriaSlug: 'nap',
    cnRedeemHint: '游戏内「更多 - 兑换码」兑换',
    globalRedeemUrl: (code) => `https://zenless.hoyoverse.com/redemption/gift?code=${encodeURIComponent(code)}`,
  }),
});

export const HOYO_CODE_GAME_IDS = Object.freeze(Object.keys(HOYO_GAME_CONFIGS));

const EMOJI_RE = /[\p{Extended_Pictographic}\uFE0F\u200D]/gu;
const ACT_ID_RE = /^ea?\d{8,24}$/i;

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

export function stripCodeHtml(input) {
  const cleaned = decodeHtmlEntities(
    String(input || '')
      .replace(/<\s*br\s*\/?\s*>/gi, '\n')
      .replace(/<\/\s*(p|div|li)\s*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(EMOJI_RE, '')
    .replace(/\r/g, '');
  return cleaned
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/**
 * 从米游社首页导航/公告/官方动态 JSON 中按优先级提取候选直播 act_id。
 * 优先匹配 live/index.html 链接中的 act_id，其次匹配标题含「前瞻/特别节目/直播」的动态中的 act_id。
 */
export function extractActIds(homeJson, instantJson, newsJson = null) {
  const liveHits = [];
  const postHits = [];
  const pushUnique = (target, raw) => {
    const id = String(raw || '').trim();
    if (!ACT_ID_RE.test(id)) return;
    if (!target.includes(id) && !liveHits.includes(id) && !postHits.includes(id)) {
      target.push(id);
    }
  };

  const scanTextForLive = (text) => {
    if (!text) return;
    const normalized = String(text).replace(/\\\//g, '/').replace(/\\u0026/gi, '&');
    for (const m of normalized.matchAll(/live\/index\.html[^"'\\\s]*?[?&]act_id=([a-zA-Z0-9]+)/gi)) {
      pushUnique(liveHits, m[1]);
    }
  };

  const scanNavigators = (data) => {
    for (const nav of data?.navigator || []) {
      const combined = `${nav?.name || ''} ${nav?.app_path || ''}`;
      scanTextForLive(combined);
      if (/前瞻|特别节目|直播/.test(combined)) {
        for (const m of combined.matchAll(/act_id=([a-zA-Z0-9]+)/gi)) {
          pushUnique(liveHits, m[1]);
        }
      }
    }
  };

  const scanItems = (items) => {
    for (const item of items || []) {
      const serialized = JSON.stringify(item || {});
      scanTextForLive(serialized);
      const subject = item?.post?.post?.subject || item?.post?.subject || '';
      if (/前瞻|特别节目|直播/.test(subject) && !/已开奖/.test(subject)) {
        for (const m of serialized.matchAll(/act_id=([a-zA-Z0-9]+)/gi)) {
          pushUnique(postHits, m[1]);
        }
      }
    }
  };

  const homeData = homeJson?.data || {};
  scanNavigators(homeData);
  scanTextForLive(JSON.stringify(homeData.lives || []));
  scanTextForLive(JSON.stringify(homeData.carousels || {}));
  scanTextForLive(JSON.stringify(homeData.posts || []));

  scanItems(instantJson?.data?.list);
  scanItems(newsJson?.data?.list);

  // 兜底：homeData 内其它未带 live/index.html 的前瞻讨论帖（避免误抓签到页 act_id）
  if (liveHits.length === 0 && postHits.length === 0) {
    for (const item of instantJson?.data?.list || []) {
      const subject = item?.post?.post?.subject || '';
      if (/前瞻|特别节目/.test(subject)) {
        for (const m of JSON.stringify(item).matchAll(/act_id=([a-zA-Z0-9]+)/gi)) {
          pushUnique(postHits, m[1]);
        }
      }
    }
  }

  return [...liveHits, ...postHits].slice(0, 5);
}

/**
 * 解析米游社 miyolive/index 与 miyolive/refreshCode 响应。
 */
export function parseMiyoliveCodes(indexJson, refreshJson, actId) {
  if (!indexJson || indexJson.retcode !== 0 || !indexJson.data?.live) {
    return { active: false, liveTitle: null, isEnd: true, codes: [] };
  }
  const live = indexJson.data.live;
  const liveTitle = stripCodeHtml(live.title || '')[0] || null;
  const isEnd = Boolean(live.is_end);
  if (!refreshJson || refreshJson.retcode !== 0 || !Array.isArray(refreshJson.data?.code_list)) {
    return { active: true, liveTitle, isEnd, codes: [] };
  }

  const seen = new Set();
  const codes = [];
  for (const item of refreshJson.data.code_list) {
    const rawCode = String(item?.code || '').trim();
    if (!rawCode) continue;
    const key = rawCode.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const rewards = stripCodeHtml(item?.title || '');
    const tsSec = Number(item?.to_get_time);
    const issuedAt = Number.isFinite(tsSec) && tsSec > 0 ? new Date(tsSec * 1000).toISOString() : null;

    codes.push({
      code: rawCode,
      rewards,
      source: 'miyolive',
      sourceLabel: liveTitle || '米游社前瞻直播',
      actId: actId || null,
      issuedAt,
      isEnd,
      redeemUrl: null,
    });
  }

  return { active: true, liveTitle, isEnd, codes };
}

function parseRewardString(raw) {
  const text = stripCodeHtml(raw).join(' ');
  if (!text) return [];
  if (text.includes(';')) {
    return text.split(';').map((s) => s.trim()).filter(Boolean);
  }
  return [text];
}

/**
 * 合并国际服 api.ennead.cc（主）与 hoyo-codes.seria.moe（补）活跃兑换码。
 */
export function mergeGlobalCodes(enneadJson, seriaJson, gameConfig) {
  const map = new Map();

  for (const item of enneadJson?.active || []) {
    const rawCode = String(item?.code || '').trim();
    if (!rawCode) continue;
    const key = rawCode.toUpperCase();
    const rewards = Array.isArray(item?.rewards)
      ? item.rewards.map((r) => stripCodeHtml(r).join(' ')).filter(Boolean)
      : parseRewardString(item?.rewards);
    const variants = Array.isArray(item?.variants)
      ? item.variants.map((v) => String(v || '').trim()).filter(Boolean)
      : [];
    map.set(key, {
      code: rawCode,
      rewards,
      variants,
      source: 'ennead',
      sourceLabel: '国际服活跃码',
      issuedAt: null,
      redeemUrl: gameConfig?.globalRedeemUrl ? gameConfig.globalRedeemUrl(rawCode) : null,
    });
  }

  for (const item of seriaJson?.codes || []) {
    if (item?.status && String(item.status).toUpperCase() !== 'OK') continue;
    const rawCode = String(item?.code || '').trim();
    if (!rawCode) continue;
    const key = rawCode.toUpperCase();
    const rewards = parseRewardString(item?.rewards);
    if (map.has(key)) {
      const existing = map.get(key);
      if ((!existing.rewards || existing.rewards.length === 0) && rewards.length > 0) {
        existing.rewards = rewards;
      }
      continue;
    }
    map.set(key, {
      code: rawCode,
      rewards,
      variants: [],
      source: 'seria',
      sourceLabel: '国际服活跃码',
      issuedAt: null,
      redeemUrl: gameConfig?.globalRedeemUrl ? gameConfig.globalRedeemUrl(rawCode) : null,
    });
  }

  return [...map.values()];
}

async function defaultDirectJson(url, { headers = {}, timeoutMs = 8000 } = {}) {
  const resp = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0', ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.json();
}

async function fetchCnGameCodes(cfg, fetchCnJson, nowSec) {
  const homeUrl = `https://bbs-api.miyoushe.com/apihub/api/home/new?gids=${cfg.gid}&parts=1,2,3,4`;
  const instantUrl = `https://bbs-api.miyoushe.com/painter/api/user_instant/list?offset=0&size=20&uid=${cfg.officialUid}`;
  const newsUrl = `https://bbs-api.miyoushe.com/painter/wapi/getNewsList?gids=${cfg.gid}&page_size=20&type=1`;

  const [homeRes, instRes, newsRes] = await Promise.allSettled([
    fetchCnJson(homeUrl, { timeoutMs: 15000 }),
    fetchCnJson(instantUrl, { timeoutMs: 15000 }),
    fetchCnJson(newsUrl, { timeoutMs: 15000 }),
  ]);

  if (homeRes.status === 'rejected' && instRes.status === 'rejected' && newsRes.status === 'rejected') {
    throw new Error(homeRes.reason?.message || '米游社接口请求失败');
  }

  const candidateIds = extractActIds(
    homeRes.status === 'fulfilled' ? homeRes.value : null,
    instRes.status === 'fulfilled' ? instRes.value : null,
    newsRes.status === 'fulfilled' ? newsRes.value : null
  );

  if (candidateIds.length === 0) {
    return {
      gameId: cfg.id,
      name: cfg.name,
      shortName: cfg.shortName,
      color: cfg.color,
      region: 'cn',
      codes: [],
      liveTitle: null,
      redeemHint: cfg.cnRedeemHint,
      note: '当前未发现开放中的米游社前瞻直播页',
      source: 'miyolive',
      error: null,
    };
  }

  let matchedLive = null;
  for (const actId of candidateIds) {
    try {
      const idxJson = await fetchCnJson('https://api-takumi.mihoyo.com/event/miyolive/index', {
        headers: { 'x-rpc-act_id': actId },
        timeoutMs: 15000,
      });
      if (!idxJson || idxJson.retcode !== 0 || !idxJson.data?.live) continue;
      const ver = idxJson.data.live.code_ver || '';
      if (!ver) continue;
      const refreshUrl = `https://api-takumi-static.mihoyo.com/event/miyolive/refreshCode?version=${encodeURIComponent(ver)}&time=${nowSec}`;
      const refreshJson = await fetchCnJson(refreshUrl, {
        headers: { 'x-rpc-act_id': actId },
        timeoutMs: 15000,
      });
      const parsed = parseMiyoliveCodes(idxJson, refreshJson, actId);
      if (parsed.codes.length > 0) {
        matchedLive = parsed;
        break;
      }
      if (!matchedLive && parsed.active) {
        matchedLive = parsed;
      }
    } catch {
      // 尝试下一个候选 act_id
    }
  }

  if (!matchedLive || matchedLive.codes.length === 0) {
    return {
      gameId: cfg.id,
      name: cfg.name,
      shortName: cfg.shortName,
      color: cfg.color,
      region: 'cn',
      codes: [],
      liveTitle: matchedLive?.liveTitle || null,
      redeemHint: cfg.cnRedeemHint,
      note: matchedLive?.liveTitle
        ? `已发现「${matchedLive.liveTitle}」，当前暂无可领取兑换码`
        : '当前暂无进行中或保留期内的前瞻直播兑换码',
      source: 'miyolive',
      error: null,
    };
  }

  return {
    gameId: cfg.id,
    name: cfg.name,
    shortName: cfg.shortName,
    color: cfg.color,
    region: 'cn',
    codes: matchedLive.codes,
    liveTitle: matchedLive.liveTitle,
    redeemHint: cfg.cnRedeemHint,
    note: null,
    source: 'miyolive',
    error: null,
  };
}

async function fetchGlobalGameCodes(cfg, fetchGlobalJson) {
  const enneadUrl = `https://api.ennead.cc/mihoyo/${cfg.enneadSlug}/codes`;
  const seriaUrl = `https://hoyo-codes.seria.moe/codes?game=${cfg.seriaSlug}`;

  const [ennRes, serRes] = await Promise.allSettled([
    fetchGlobalJson(enneadUrl, { timeoutMs: 10000 }),
    fetchGlobalJson(seriaUrl, { timeoutMs: 10000 }),
  ]);

  if (ennRes.status === 'rejected' && serRes.status === 'rejected') {
    throw new Error(ennRes.reason?.message || serRes.reason?.message || '国际服兑换码接口请求失败');
  }

  const codes = mergeGlobalCodes(
    ennRes.status === 'fulfilled' ? ennRes.value : null,
    serRes.status === 'fulfilled' ? serRes.value : null,
    cfg
  );

  const sources = [];
  if (ennRes.status === 'fulfilled') sources.push('ennead');
  if (serRes.status === 'fulfilled') sources.push('seria');

  return {
    gameId: cfg.id,
    name: cfg.name,
    shortName: cfg.shortName,
    color: cfg.color,
    region: 'global',
    codes,
    liveTitle: null,
    redeemHint: '国际服码（国服不可用），点击「直达兑换」可跳转官方页面',
    note: codes.length === 0 ? '当前暂无活跃的国际服兑换码' : null,
    source: sources.join('+') || 'global',
    error: null,
  };
}

/**
 * 批量拉取米家三款游戏的兑换码（国服或国际服）。
 */
export async function fetchHoyoCodes({
  region = 'cn',
  gameIds = HOYO_CODE_GAME_IDS,
  fetchCnJson = defaultDirectJson,
  fetchGlobalJson = defaultDirectJson,
  nowMs = Date.now(),
} = {}) {
  const resolvedRegion = region === 'global' ? 'global' : 'cn';
  const targets = (Array.isArray(gameIds) ? gameIds : HOYO_CODE_GAME_IDS)
    .map((id) => HOYO_GAME_CONFIGS[String(id || '').trim()])
    .filter(Boolean);
  const nowSec = Math.floor(nowMs / 1000);

  const results = await Promise.all(
    targets.map(async (cfg) => {
      try {
        return resolvedRegion === 'global'
          ? await fetchGlobalGameCodes(cfg, fetchGlobalJson)
          : await fetchCnGameCodes(cfg, fetchCnJson, nowSec);
      } catch (err) {
        return {
          gameId: cfg.id,
          name: cfg.name,
          shortName: cfg.shortName,
          color: cfg.color,
          region: resolvedRegion,
          codes: [],
          liveTitle: null,
          redeemHint: resolvedRegion === 'global' ? '国际服码（国服不可用）' : cfg.cnRedeemHint,
          note: null,
          source: resolvedRegion === 'global' ? 'global' : 'miyolive',
          error: err?.message || '兑换码拉取失败',
        };
      }
    })
  );

  return {
    region: resolvedRegion,
    games: results,
    fetchedAt: new Date(nowMs).toISOString(),
    totalCodes: results.reduce((sum, g) => sum + g.codes.length, 0),
    source: resolvedRegion === 'global' ? 'ennead.cc / hoyo-codes.seria.moe' : '米游社前瞻直播接口',
  };
}
