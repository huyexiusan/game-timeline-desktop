/**
 * 崩坏：星穹铁道 官方公告智能解析器。
 * 合并 getAnnList 与 getAnnContent，提取版本周期、停服补偿、跃迁卡池、
 * 版本新活动、逐光捡金轮换、无名勋礼/商店上新、社区网页活动等结构化 GameEvent。
 */
import { isLongTermEvent, normalizeCategory } from '../../schema.mjs';

const TIMEZONE_OFFSET = '+08:00';
const DEFAULT_MAINTENANCE_HOURS = 5;

const NOISE_TITLE_PATTERNS = [
  /防沉迷系统公告/,
  /公平运营声明/,
  /社媒聚合页/,
  /游戏优化及已知问题说明/,
  /跃迁记录统计上线/,
  /银河跃迁计划/,
  /已修复问题/,
];

const NAMED_ENTITIES = Object.freeze({
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  middot: '·',
  bull: '•',
  ndash: '–',
  mdash: '—',
  hellip: '…',
});

/**
 * 解码常见 HTML 实体（含数字实体与双重转义的 &lt;t class="t_gl"&gt;）。
 */
export function decodeHtmlEntities(input) {
  if (!input || typeof input !== 'string') return '';
  let out = input;
  for (let pass = 0; pass < 2; pass++) {
    const next = out.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity) => {
      if (entity[0] === '#') {
        const code = entity[1] === 'x' || entity[1] === 'X'
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
        if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
          return String.fromCodePoint(code);
        }
        return match;
      }
      const lower = entity.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower) ? NAMED_ENTITIES[lower] : match;
    });
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * 将公告 HTML 转为保留段落换行且去除全部标签的纯文本。
 */
export function htmlToText(html) {
  if (!html || typeof html !== 'string') return '';
  const decoded = decodeHtmlEntities(html);
  return decoded
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h[1-6]|div|tr|summary|details|section)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<t\s+class="t_(?:gl|lc)"[^>]*>([\s\S]*?)<\/t>/gi, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function htmlToLines(html) {
  return htmlToText(html)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toOffsetIso(year, month, day, hour = 0, minute = 0, second = 0) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const h = Number(hour);
  const mi = Number(minute);
  const s = Number(second);
  if (!Number.isFinite(y) || m < 1 || m > 12 || d < 1 || d > 31) return null;
  if (h < 0 || h > 23 || mi < 0 || mi > 59 || s < 0 || s > 59) return null;
  return `${y}-${pad2(m)}-${pad2(d)}T${pad2(h)}:${pad2(mi)}:${pad2(s)}${TIMEZONE_OFFSET}`;
}

function addHoursOffsetIso(iso, hours) {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const shifted = new Date(ms + hours * 3600 * 1000 + 8 * 3600 * 1000);
  return toOffsetIso(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
    shifted.getUTCHours(),
    shifted.getUTCMinutes(),
    shifted.getUTCSeconds(),
  );
}

/**
 * 解析单点时间字符串为 ISO +08:00。
 */
export function parseDateTime(raw, { isEnd = false } = {}) {
  if (!raw || typeof raw !== 'string') return null;
  const text = decodeHtmlEntities(raw)
    .replace(/<[^>]+>/g, '')
    .trim();
  if (!text) return null;

  // YYYY/MM/DD HH:mm:ss 或 YYYY-MM-DD HH:mm:ss 或 YYYY年MM月DD日 HH:mm(:ss)
  let m = text.match(/(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?(?:[ T]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (m) {
    const [, y, mo, d, h, mi, s] = m;
    if (h === undefined) {
      return isEnd ? toOffsetIso(y, mo, d, 23, 59, 59) : toOffsetIso(y, mo, d, 0, 0, 0);
    }
    return toOffsetIso(y, mo, d, h, mi, s ?? 0);
  }
  return null;
}

/**
 * 解析时间表达式（支持“X.X版本更新后”、“X.X版本结束前”、“永久开放”和绝对区间）。
 */
function parseTimeRange(raw, versionCtx = null, fallback = null) {
  const cleaned = decodeHtmlEntities(raw || '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return {
      startTime: fallback?.startTime || null,
      endTime: fallback?.endTime || null,
      timeNote: null,
      isPermanent: false,
    };
  }

  if (/永久开放|长期有效|常驻开放/.test(cleaned)) {
    const startAfter = resolveVersionAnchor(cleaned, versionCtx, 'start');
    return {
      startTime: startAfter || fallback?.startTime || null,
      endTime: null,
      timeNote: cleaned,
      isPermanent: true,
    };
  }

  // 切分起止时间（注意不要切断 YYYY-MM-DD 中的连字符）
  const parts = cleaned.split(/\s*(?:[-–—~～]|至)\s+/);
  if (parts.length >= 2) {
    const leftRaw = parts[0].trim();
    const rightRaw = parts.slice(1).join(' - ').trim();
    const startTime =
      parseDateTime(leftRaw, { isEnd: false }) ||
      resolveVersionAnchor(leftRaw, versionCtx, 'start') ||
      fallback?.startTime ||
      null;
    const endTime =
      parseDateTime(rightRaw, { isEnd: true }) ||
      resolveVersionAnchor(rightRaw, versionCtx, 'end') ||
      null;

    // 若结束时间是未知未来版本（例如 “5.0版本结束前”），保留原文 timeNote，不错误填 fallback.endTime
    const hasFutureVersionEnd = /(\d+\.\d+)\s*版本结束前/.test(rightRaw) && !endTime;
    return {
      startTime,
      endTime: hasFutureVersionEnd ? null : (endTime ?? fallback?.endTime ?? null),
      timeNote: cleaned,
      isPermanent: hasFutureVersionEnd,
    };
  }

  // 单点截止：“2027/01/22 23:59:00前” 或 “4.8版本结束前”
  if (/前(?:上线|领取|完成|分享|截止|生效)?/.test(cleaned) || /截至/.test(cleaned)) {
    const endTime =
      parseDateTime(cleaned, { isEnd: true }) ||
      resolveVersionAnchor(cleaned, versionCtx, 'end');
    return {
      startTime: fallback?.startTime || versionCtx?.updateEndTime || null,
      endTime: endTime || null,
      timeNote: cleaned,
      isPermanent: !endTime && /\d+\.\d+\s*版本结束前/.test(cleaned),
    };
  }

  // 单点开始：“4.8版本更新后”
  const startOnly =
    parseDateTime(cleaned, { isEnd: false }) ||
    resolveVersionAnchor(cleaned, versionCtx, 'start');
  if (startOnly) {
    return {
      startTime: startOnly,
      endTime: fallback?.endTime || null,
      timeNote: cleaned,
      isPermanent: !fallback?.endTime,
    };
  }

  return {
    startTime: fallback?.startTime || null,
    endTime: fallback?.endTime || null,
    timeNote: cleaned,
    isPermanent: false,
  };
}

function resolveVersionAnchor(text, versionCtx, edge) {
  if (!text || !versionCtx) return null;
  if (edge === 'start') {
    const m = text.match(/(\d+\.\d+)\s*版本更新后/);
    if (m) {
      if (!versionCtx.number || m[1] === versionCtx.number) {
        return versionCtx.updateEndTime || versionCtx.startTime || null;
      }
      return null;
    }
    if (/版本上线起|版本更新后/.test(text)) {
      return versionCtx.updateEndTime || versionCtx.startTime || null;
    }
  } else {
    const m = text.match(/(\d+\.\d+)\s*版本结束前/);
    if (m) {
      if (versionCtx.number && m[1] === versionCtx.number) {
        return versionCtx.endTime || null;
      }
      return null;
    }
    if (/版本结束前/.test(text)) {
      return versionCtx.endTime || null;
    }
  }
  return null;
}

function extractFirstImage(html) {
  if (!html || typeof html !== 'string') return null;
  const decoded = decodeHtmlEntities(html);
  const m = decoded.match(/<img[^>]+src=["']([^"']+)["']/i);
  return m ? m[1].trim() : null;
}

function isValidExternalLink(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  if (/sdk-webstatic|upload\/ann/i.test(trimmed)) return false;
  if (/\.(?:png|jpe?g|webp|gif|svg)(?:\?|$)/i.test(trimmed)) return false;
  return true;
}

function inferLinkLabel(url, anchorText = '') {
  const cleanText = String(anchorText || '').replace(/\s+/g, ' ').trim();
  const isGeneric =
    !cleanText ||
    /^(?:点击前往|点击查看|点击填写|立即获取|加入创作中心|前往|查看详情|详情|链接)/.test(cleanText);

  let host = '';
  let pathAndQuery = '';
  try {
    const parsed = new URL(url);
    host = parsed.hostname.toLowerCase();
    pathAndQuery = `${parsed.pathname}${parsed.search}`.toLowerCase();
  } catch {
    return cleanText.slice(0, 16) || '相关链接';
  }

  // 若锚文本已经足够清晰且简短（如 “QQ音乐”、“酷狗音乐”、“酷我音乐”），直接保留
  if (!isGeneric && cleanText.length <= 12) return cleanText;

  if (host.includes('y.qq.com')) return 'QQ音乐';
  if (host.includes('kugou.com')) return '酷狗音乐';
  if (host.includes('kuwo.cn')) return '酷我音乐';
  if (host.includes('bfan.link')) return '收听 OST';
  if (host.includes('bilibili.com')) return 'B站';
  if (host.includes('amemv.com') || host.includes('douyin.com')) return '抖音';
  if (host.includes('viviv.com') || host.includes('kuaishou.com')) return '快手';
  if (host.includes('xiaohongshu.com')) return '小红书';
  if (pathAndQuery.includes('survey-user')) return '有奖问卷';
  if (pathAndQuery.includes('version_page') || /e\d{8}version_/.test(pathAndQuery)) return '专题页';
  if (pathAndQuery.includes('community-creator') || host.includes('miyoushe.com')) return '米游社';
  if (host.includes('hoyolab.com')) return 'HoYoLAB';
  if (host.includes('act.hoyoverse.com') || host.includes('act.mihoyo.com')) {
    return cleanText.includes('投稿') ? '投稿入口' : '活动页';
  }
  return cleanText ? cleanText.slice(0, 16) : host.replace(/^www\./, '');
}

/**
 * 从公告 HTML 提取所有安全直达链接（支持普通 <a href>、openInBrowser/openInWebview 与正文直链），去重后返回 { label, url }[]。
 */
export function extractLinks(html) {
  if (!html || typeof html !== 'string') return [];
  const decoded = decodeHtmlEntities(html);
  const seen = new Set();
  const out = [];

  const push = (rawUrl, rawLabel = '') => {
    const url = String(rawUrl || '').trim();
    if (!isValidExternalLink(url) || seen.has(url)) return;
    seen.add(url);
    out.push({ label: inferLinkLabel(url, rawLabel), url });
  };

  // 1) 扫描 <a> 标签（属性串内可能含解码后的双引号，故用 [^>]* 而非 href="[^"]+"）
  for (const am of decoded.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = am[1] || '';
    const text = (am[2] || '').replace(/<[^>]+>/g, '').trim();
    const jsMatch = attrs.match(/openIn(?:Browser|Webview)\(\s*['"](https?:\/\/[^'"]+)['"]/i);
    if (jsMatch) {
      push(jsMatch[1], text);
      continue;
    }
    const hrefMatch = attrs.match(/href\s*=\s*["'](https?:\/\/[^"']+)["']/i);
    if (hrefMatch) {
      push(hrefMatch[1], text);
    }
  }

  // 2) 扫描未包在 <a> 内的 JS SDK 跳转调用
  for (const jm of decoded.matchAll(/openIn(?:Browser|Webview)\(\s*['"](https?:\/\/[^'"]+)['"]/gi)) {
    push(jm[1]);
  }

  // 3) 若仍为空，回退扫描正文中的常见官方/活动直链
  if (out.length === 0) {
    for (const pm of decoded.matchAll(
      /https?:\/\/(?:www\.miyoushe\.com|act\.mihoyo\.com|act\.hoyoverse\.com|webstatic\.mihoyo\.com|webstatic\.hoyoverse\.com|www\.hoyolab\.com|hsr\.hoyoverse\.com|bfan\.link|y\.qq\.com|www\.kugou\.com|m\.kuwo\.cn|www\.bilibili\.com|webpages\.xiaohongshu\.com)[^\s"'<>)]+/gi,
    )) {
      push(pm[0]);
    }
  }

  return out.slice(0, 8);
}

function getAnnouncementLinks(ann) {
  const out = [];
  const seen = new Set();
  const add = (item) => {
    if (!item || !isValidExternalLink(item.url) || seen.has(item.url)) return;
    seen.add(item.url);
    out.push(item);
  };
  if (ann?.href && isValidExternalLink(ann.href)) {
    add({ label: inferLinkLabel(ann.href, ann.title), url: ann.href.trim() });
  }
  for (const link of extractLinks(ann?.content)) {
    add(link);
  }
  return out.slice(0, 8);
}

function extractRewards(text) {
  if (!text || typeof text !== 'string') return null;
  const found = [];
  const pushUnique = (val) => {
    const v = val.trim();
    if (v && !found.includes(v)) found.push(v);
  };

  // 限定免费角色/随宠
  const freeChar = text.match(/免费领取[^。\n；;]*?「([^」]+)」(?:\*\d+)?/);
  if (freeChar) pushUnique(`限定角色/奖励 ${freeChar[1]}`);
  const pet = text.match(/随宠「([^」]+)」/);
  if (pet) pushUnique(`随宠「${pet[1]}」`);
  // 头像（支持全局多枚，如 头像「伊埃斯」「鲨牙布」「咔嚓仔」 或 头像「A」、头像「B」）
  for (const hm of text.matchAll(/头像((?:「[^」]+」)+)/g)) {
    for (const nm of hm[1].matchAll(/「([^」]+)」/g)) {
      pushUnique(`头像「${nm[1]}」`);
    }
  }
  const outfit = text.match(/开拓穿搭[^\n。；;]*?「([^」]+)」/);
  if (outfit) pushUnique(`穿搭「${outfit[1]}」`);

  // 常见数值奖励
  const patterns = [
    /星琼\*\d+/g,
    /星轨专票\*\d+/g,
    /星轨通票\*\d+/g,
    /自塑尘脂\*\d+/g,
    /变量骰子\*\d+/g,
    /命运的足迹\*\d+/g,
    /光锥碎忆\*\d+/g,
    /开拓力\*\d+/g,
    /信用点\*\d+/g,
    /\d+星琼/g,
  ];
  for (const re of patterns) {
    const matches = text.match(re);
    if (matches) {
      for (const m of matches) pushUnique(m);
    }
  }

  return found.length > 0 ? found.slice(0, 8).join('、') : null;
}

/**
 * 仅从商店公告条目正文提取真实包含内容（跳过售价/原价行，避免将 980星琼/古老梦华*1350 误判为奖励）。
 */
function extractShopContents(secTitle, secLines) {
  const safeLines = [secTitle || ''];
  for (let i = 0; i < secLines.length; i++) {
    const l = secLines[i];
    if (/^■\s*(?:特惠价格|协议价格)/.test(l)) {
      i++; // 同时跳过紧随其后的价格数值行
      continue;
    }
    if (/限时售价|协议价格|恢复原价/.test(l)) continue;
    safeLines.push(l);
  }
  const safeText = safeLines.join('\n');
  const found = [];
  const pushUnique = (val) => {
    const v = val.trim();
    if (v && !found.includes(v)) found.push(v);
  };

  for (const sm of safeText.matchAll(/时装「([^」]+)」/g)) {
    pushUnique(`时装「${sm[1]}」`);
  }
  if (/对应时装头像/.test(safeText)) {
    pushUnique('对应时装头像');
  }
  for (const cm of safeText.matchAll(/名片「([^」]+)」/g)) {
    pushUnique(`名片「${cm[1]}」`);
  }
  for (const bm of safeText.matchAll(/聊天气泡「([^」]+)」/g)) {
    pushUnique(`聊天气泡「${bm[1]}」`);
  }
  for (const om of safeText.matchAll(/开拓穿搭[^\n。；;]*?「([^」]+)」/g)) {
    pushUnique(`穿搭「${om[1]}」`);
  }
  for (const hm of safeText.matchAll(/头像((?:「[^」]+」)+)/g)) {
    for (const nm of hm[1].matchAll(/「([^」]+)」/g)) {
      pushUnique(`头像「${nm[1]}」`);
    }
  }
  for (const re of [
    /星轨专票\*\d+/g,
    /自塑尘脂\*\d+/g,
    /遗器残骸\*\d+/g,
    /梦之珠泪\*\d+/g,
    /信用点\*\d+/g,
  ]) {
    const matches = safeText.match(re);
    if (matches) {
      for (const m of matches) pushUnique(m);
    }
  }

  return found.length > 0 ? found.slice(0, 8).join('、') : null;
}

function isNoiseTitle(title) {
  if (!title || !title.trim()) return true;
  return NOISE_TITLE_PATTERNS.some((re) => re.test(title));
}

function normalizeTitleKey(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[「」『』《》【】\[\]()（）"'“”‘’•·:：!！?？,，、\s\-–—~～]/g, '')
    .replace(/(?:活动说明|任务说明|图文内容及公告|图文内容|说明|公告|现已上线|现已开启|正式上线|测试版)$/g, '')
    .trim();
}

function makeEvent({
  id,
  region,
  title,
  category,
  startTime = null,
  endTime = null,
  isLongTerm = undefined,
  subtitle = '',
  description = '',
  bannerImage = null,
  sourceUrl = null,
  sourceId = null,
  links = null,
  tags = [],
  timeNote = null,
  rewards = null,
}) {
  const safeStart = startTime || null;
  const safeEnd = endTime || null;
  const computedLongTerm =
    isLongTerm !== undefined ? Boolean(isLongTerm) : isLongTermEvent(safeStart, safeEnd);
  const safeLinks = Array.isArray(links) ? links.filter((l) => l && isValidExternalLink(l.url)) : [];

  const ev = {
    id,
    gameId: 'hsr',
    region,
    title: String(title || '').trim(),
    category: normalizeCategory(category),
    startTime: safeStart,
    endTime: safeEnd,
    isLongTerm: computedLongTerm,
    isManual: false,
    subtitle: String(subtitle || '').trim(),
    description: String(description || '').trim(),
    bannerImage: bannerImage || null,
    sourceUrl: sourceUrl || (safeLinks[0]?.url ?? null),
    sourceId: sourceId != null ? String(sourceId) : null,
    tags: [...new Set(tags.map((t) => String(t).trim()).filter(Boolean))],
    timeNote: timeNote ? String(timeNote).trim() : null,
    rewards: rewards ? String(rewards).trim() : null,
  };
  if (safeLinks.length > 0) {
    ev.links = safeLinks;
  }
  return ev;
}

/**
 * 合并 getAnnList 与 getAnnContent，按 ann_id 汇总条目。
 */
function mergeAnnouncements(listData, contentData) {
  const byId = new Map();

  const ensure = (raw) => {
    const id = raw?.ann_id;
    if (id == null) return null;
    if (!byId.has(id)) {
      byId.set(id, {
        ann_id: id,
        title: '',
        subtitle: '',
        type_label: '',
        tag_label: '',
        start_time: null,
        end_time: null,
        banner: null,
        img: null,
        href: null,
        content: '',
        isPic: false,
      });
    }
    return byId.get(id);
  };

  const absorbMeta = (item, isPic) => {
    const entry = ensure(item);
    if (!entry) return;
    if (item.title) entry.title = item.title;
    if (item.subtitle) entry.subtitle = item.subtitle;
    if (item.type_label) entry.type_label = item.type_label;
    if (item.tag_label) entry.tag_label = item.tag_label;
    if (item.start_time) entry.start_time = item.start_time;
    if (item.end_time) entry.end_time = item.end_time;
    if (item.banner) entry.banner = item.banner;
    if (item.img) entry.img = item.img;
    if (item.href) entry.href = item.href;
    if (item.content && item.content.length > entry.content.length) entry.content = item.content;
    if (isPic) entry.isPic = true;
  };

  for (const grp of listData?.data?.list || []) {
    for (const item of grp?.list || []) absorbMeta(item, false);
  }
  for (const grp of listData?.data?.pic_list || []) {
    for (const tl of grp?.type_list || []) {
      for (const item of tl?.list || []) absorbMeta(item, true);
    }
  }
  for (const item of contentData?.data?.list || []) {
    absorbMeta(item, false);
  }
  for (const item of contentData?.data?.pic_list || []) {
    absorbMeta(item, true);
  }

  return [...byId.values()];
}

function getAnnouncementImage(ann) {
  return ann.banner || ann.img || extractFirstImage(ann.content) || null;
}

function getAnnouncementUrl(ann, region, extractedLinks = null) {
  const links = extractedLinks ?? getAnnouncementLinks(ann);
  if (links.length > 0) return links[0].url;
  return region === 'global'
    ? 'https://www.hoyolab.com/accountCenter/postList?id=172534910'
    : 'https://www.miyoushe.com/sr/';
}

/**
 * 解析版本更新说明：提取版本主题、更新时间、持续窗口、停服补偿、全新活动、逐光捡金。
 */
function parseVersionAnnouncement(ann, region) {
  const lines = htmlToLines(ann.content);
  const fullText = lines.join('\n');
  const titleMatch = ann.title.match(/(\d+\.\d+)\s*版本[「《]([^」》]+)[」》]/);
  const versionNumber = titleMatch ? titleMatch[1] : null;
  const versionName = titleMatch ? titleMatch[2] : '';

  const fallbackStart = parseDateTime(ann.start_time, { isEnd: false });
  const fallbackEnd = parseDateTime(ann.end_time, { isEnd: true });

  // 更新维护时间
  let updateStartTime = null;
  let updateEndTime = null;
  let maintenanceHours = DEFAULT_MAINTENANCE_HOURS;
  const maintIdx = lines.findIndex((l) => /^■\s*更新时间/.test(l));
  if (maintIdx !== -1 && lines[maintIdx + 1]) {
    const maintLine = lines[maintIdx + 1];
    updateStartTime = parseDateTime(maintLine, { isEnd: false });
    const hMatch = maintLine.match(/预计\s*(\d+(?:\.\d+)?)\s*个?小时/);
    if (hMatch) maintenanceHours = Number(hMatch[1]);
    if (updateStartTime) {
      updateEndTime = addHoursOffsetIso(updateStartTime, maintenanceHours);
    }
  }

  // 版本持续时间
  let versionEndTime = fallbackEnd;
  let versionTimeNote = null;
  const durMatch = fullText.match(/(\d+\.\d+\s*版本的持续时间为\s*([^\n。]+))/);
  if (durMatch) {
    versionTimeNote = durMatch[2].trim();
    const endParsed = parseDateTime(versionTimeNote.split(/[-–—~～]|至/).pop(), { isEnd: true });
    if (endParsed) versionEndTime = endParsed;
  }

  const versionCtx = {
    number: versionNumber,
    name: versionName,
    title: ann.title,
    startTime: updateStartTime || fallbackStart,
    endTime: versionEndTime,
    updateStartTime,
    updateEndTime: updateEndTime || fallbackStart,
  };

  const bannerImage = getAnnouncementImage(ann);
  const sourceUrl = getAnnouncementUrl(ann, region);
  const events = [];

  // 1) 版本周期主事件
  const versionTags = ['版本更新'];
  if (versionNumber) versionTags.push(`${versionNumber}版本`);
  events.push(
    makeEvent({
      id: `hsr:${region}:version:${versionNumber || ann.ann_id}`,
      region,
      title: versionNumber ? `${versionNumber}版本「${versionName}」` : ann.title,
      category: 'version',
      startTime: versionCtx.updateEndTime || versionCtx.startTime,
      endTime: versionCtx.endTime,
      isLongTerm: false,
      subtitle: updateStartTime
        ? `停服维护：${updateStartTime.slice(5, 16).replace('T', ' ')}（约${maintenanceHours}小时）`
        : '版本更新周期',
      description: lines.slice(0, 6).join('\n'),
      bannerImage,
      sourceUrl,
      sourceId: ann.ann_id,
      tags: versionTags,
      timeNote: versionTimeNote || `版本持续至 ${versionCtx.endTime || '待定'}`,
      rewards: '停服更新及修复补偿合计星琼*600',
    }),
  );

  // 2) 补偿邮件领取截止
  const compMatches = [
    { marker: '停服更新补偿', key: 'maint-comp' },
    { marker: '问题修复补偿', key: 'bugfix-comp' },
  ];
  for (const { marker, key } of compMatches) {
    const idx = lines.findIndex((l) => l === marker || l.includes(`■${marker}`));
    if (idx === -1) continue;
    const blockLines = [];
    for (let i = idx + 1; i < Math.min(lines.length, idx + 8); i++) {
      const l = lines[i];
      if (/^(?:问题修复补偿|停服更新补偿|■|客户端更新方式|版本全新内容)/.test(l)) break;
      blockLines.push(l);
    }
    const blockText = blockLines.join('\n');
    const rewards = extractRewards(blockText);
    const deadlineLine = blockLines.find((l) => /领取时间|上线收取邮件|截至/.test(l)) || '';
    const tr = parseTimeRange(deadlineLine, versionCtx, {
      startTime: versionCtx.updateEndTime,
      endTime: versionCtx.endTime,
    });
    events.push(
      makeEvent({
        id: `hsr:${region}:comp:${versionNumber || ann.ann_id}:${key}`,
        region,
        title: `${versionNumber ? `${versionNumber} ` : ''}${marker}`,
        category: 'login',
        startTime: versionCtx.updateEndTime,
        endTime: tr.endTime || versionCtx.endTime,
        isLongTerm: false,
        subtitle: rewards ? `邮件领取：${rewards}` : '游戏内邮件领取',
        description: blockText,
        bannerImage,
        sourceUrl,
        sourceId: ann.ann_id,
        tags: ['补偿', '邮件领取', ...(versionNumber ? [`${versionNumber}版本`] : [])],
        timeNote: deadlineLine.replace(/^※/, '').trim() || `截至${versionNumber || ''}版本结束前`,
        rewards,
      }),
    );
  }

  // 3) 「6、全新活动」段落解析
  const sec6Idx = lines.findIndex((l) => /^\d+[、.．]\s*全新活动/.test(l));
  if (sec6Idx !== -1) {
    let sec6End = lines.length;
    for (let i = sec6Idx + 1; i < lines.length; i++) {
      if (/^\d+[、.．]\s*(?!全新活动)/.test(lines[i])) {
        sec6End = i;
        break;
      }
    }
    const secLines = lines.slice(sec6Idx + 1, sec6End);
    let current = null;
    const flush = () => {
      if (!current || !current.title) return;
      const bodyText = current.lines.join('\n');
      const timeLine = current.lines.find((l) => /^(?:活动时间|开放时间|限时活动期)[：:]/.test(l)) || '';
      const timeRaw = timeLine.replace(/^(?:活动时间|开放时间|限时活动期)[：:]\s*/, '').trim();
      const condLine = current.lines.find((l) => /^(?:参与条件|开放条件)[：:]/.test(l)) || '';
      const tr = parseTimeRange(timeRaw, versionCtx, {
        startTime: versionCtx.updateEndTime,
        endTime: null,
      });
      const descLines = current.lines.filter(
        (l) => !/^(?:活动时间|开放时间|限时活动期|参与条件|开放条件)[：:]/.test(l) && !/^※其他活动请关注/.test(l),
      );
      const isLogin = /签到|巡星之礼|登录即|登录游戏[，, ]*即可免费领取/.test(`${current.title} ${bodyText}`);
      const rewards = extractRewards(bodyText);
      const tags = [isLogin ? '签到福利' : '版本活动'];
      if (versionNumber) tags.push(`${versionNumber}版本`);
      if (/联动/.test(bodyText)) tags.push('联动');
      if (condLine) tags.push(condLine.replace(/^(?:参与条件|开放条件)[：:]\s*/, '').trim());

      events.push(
        makeEvent({
          id: `hsr:${region}:event:${versionNumber || ann.ann_id}:${normalizeTitleKey(current.title)}`,
          region,
          title: current.title,
          category: isLogin ? 'login' : 'event',
          startTime: tr.startTime,
          endTime: tr.endTime,
          isLongTerm: tr.isPermanent ? true : isLongTermEvent(tr.startTime, tr.endTime),
          subtitle: condLine || (isLogin ? '登录签到福利' : `${versionNumber || ''}版本限时活动`.trim()),
          description: descLines.join('\n'),
          bannerImage,
          sourceUrl,
          sourceId: ann.ann_id,
          tags,
          timeNote: tr.timeNote,
          rewards,
        }),
      );
    };

    for (const line of secLines) {
      if (line.startsWith('■')) {
        flush();
        current = { title: line.replace(/^■\s*/, '').trim(), lines: [] };
      } else if (current) {
        current.lines.push(line);
      }
    }
    flush();
  }

  // 4) 「逐光捡金」高难轮换解析
  const zgIdx = lines.findIndex((l) => l.includes('「逐光捡金」'));
  if (zgIdx !== -1) {
    const modeRe = /^(?:忘却之庭[•·])?(末日幻影|虚构叙事|混沌回忆)[•·](.+)$/;
    const rangeRe = /(\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?)\s*[-–—~～至]\s*(\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?)/;
    let current = null;
    const flushEndgame = () => {
      if (!current || !current.startTime) return;
      events.push(
        makeEvent({
          id: `hsr:${region}:endgame:${current.mode}:${normalizeTitleKey(current.name)}:${current.startTime.slice(0, 10)}`,
          region,
          title: `${current.mode}•${current.name}`,
          category: 'endgame',
          startTime: current.startTime,
          endTime: current.endTime,
          isLongTerm: false,
          subtitle: '逐光捡金轮换',
          description: current.descLines.join('\n'),
          bannerImage,
          sourceUrl,
          sourceId: ann.ann_id,
          tags: ['逐光捡金', current.mode],
          timeNote: current.timeNote,
          rewards: null,
        }),
      );
    };

    for (let i = zgIdx + 1; i < lines.length; i++) {
      const l = lines[i];
      if (/^■|^(?:调整及优化|新增了|「贪饕」)/.test(l)) break;
      const mm = l.match(modeRe);
      if (mm) {
        flushEndgame();
        current = {
          mode: mm[1],
          name: mm[2].trim(),
          startTime: null,
          endTime: null,
          timeNote: null,
          descLines: [],
        };
        continue;
      }
      if (current) {
        const rm = l.match(rangeRe);
        if (rm && !current.startTime) {
          current.startTime = parseDateTime(rm[1], { isEnd: false });
          current.endTime = parseDateTime(rm[2], { isEnd: true });
          current.timeNote = l;
        } else {
          current.descLines.push(l);
        }
      }
    }
    flushEndgame();
  }

  // 5) 「异相仲裁」高难主题
  const arbLine = lines.find((l) => l.includes('「异相仲裁」') && /本期主题|随版本更新/.test(lines.slice(lines.indexOf(l), lines.indexOf(l) + 2).join(' ')));
  if (arbLine) {
    const arbIdx = lines.indexOf(arbLine);
    const themeLine = lines.slice(arbIdx, arbIdx + 3).join(' ');
    const themeMatch = themeLine.match(/本期主题[：:]\s*「([^」]+)」/);
    if (themeMatch) {
      events.push(
        makeEvent({
          id: `hsr:${region}:endgame:arbitration:${versionNumber || ann.ann_id}`,
          region,
          title: themeMatch[1],
          category: 'endgame',
          startTime: versionCtx.updateEndTime,
          endTime: versionCtx.endTime,
          isLongTerm: false,
          subtitle: '高难挑战玩法（随版本更新）',
          description: lines.slice(arbIdx, arbIdx + 2).join('\n'),
          bannerImage,
          sourceUrl,
          sourceId: ann.ann_id,
          tags: ['异相仲裁', '高难挑战', ...(versionNumber ? [`${versionNumber}版本`] : [])],
          timeNote: versionTimeNote,
          rewards: '孤星明尘、干涉密钥、自塑尘脂、限时头像框',
        }),
      );
    }
  }

  return { version: versionCtx, events };
}

/**
 * 拆分活动跃迁公告为独立的角色/光锥卡池事件。
 */
function parseBannerAnnouncement(ann, region, versionCtx) {
  const events = [];
  const defaultImg = getAnnouncementImage(ann);
  const sourceUrl = getAnnouncementUrl(ann, region);
  const fallbackStart = parseDateTime(ann.start_time, { isEnd: false });
  const fallbackEnd = parseDateTime(ann.end_time, { isEnd: true });

  // 长期联动跃迁（如 Fate[UBW]）保留单条并标记为常驻/长期
  if (isLongTermEvent(fallbackStart, fallbackEnd)) {
    const lines = htmlToLines(ann.content);
    const poolNames = [...new Set([...lines.join('\n').matchAll(/「([^」]+)」(?:角色|光锥)联动跃迁/g)].map((m) => m[1]))];
    events.push(
      makeEvent({
        id: `hsr:${region}:banner:long:${ann.ann_id}`,
        region,
        title: ann.title,
        category: 'banner',
        startTime: fallbackStart,
        endTime: fallbackEnd,
        isLongTerm: true,
        subtitle: poolNames.length > 0 ? `包含：${poolNames.slice(0, 4).join('、')}${poolNames.length > 4 ? '等' : ''}` : '长期联动跃迁',
        description: lines.slice(0, 12).join('\n'),
        bannerImage: defaultImg,
        sourceUrl,
        sourceId: ann.ann_id,
        tags: ['联动跃迁', '长期'],
        timeNote: '长期开放（无近期结束时间）',
        rewards: null,
      }),
    );
    return events;
  }

  const decoded = decodeHtmlEntities(ann.content || '');
  // 按 <h1> 分段拆分双池组合（角色池 + 光锥池）
  const h1Parts = decoded.split(/(?=<h1[^>]*>)/i);
  const bannerSections = h1Parts.filter((part) => /<h1[^>]*>[\s\S]*?活动跃迁[\s\S]*?<\/h1>/i.test(part));

  if (bannerSections.length > 0) {
    for (const secHtml of bannerSections) {
      const secImg = extractFirstImage(secHtml) || defaultImg;
      const lines = htmlToLines(secHtml);
      const header = lines[0] || '';
      if (/详细规则/.test(header)) continue;

      const secRangeLine = lines.find((l) => /(?:\d+\.\d+版本更新后|\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2})/.test(l) && /[-–—~～至]/.test(l));
      const secRange = parseTimeRange(secRangeLine || '', versionCtx, {
        startTime: fallbackStart,
        endTime: fallbackEnd,
      });

      // 匹配单池说明句：「池名」角色/光锥活动跃迁期间，...限定5星角色/光锥「名字」...
      const poolRe = /「([^」]+)」(角色|光锥)活动跃迁期间[，,]([^。\n]+)/g;
      const secText = lines.join('\n');
      let match;
      let countInSec = 0;

      while ((match = poolRe.exec(secText)) !== null) {
        countInSec++;
        const [, poolName, poolKind, clause] = match;
        const fiveStarMatch = clause.match(/限定?5星(?:角色|光锥)「([^」]+)」/);
        const targetName = fiveStarMatch ? fiveStarMatch[1] : '';
        const fourStars = [];
        const fourMatch = clause.match(/4星(?:角色|光锥)(.+?)跃迁成功概率/);
        if (fourMatch) {
          for (const fm of fourMatch[1].matchAll(/「([^」]+)」/g)) {
            fourStars.push(fm[1].replace(/（[^）]*）/, ''));
          }
        }

        // 查找该池紧随其后的表格行时间（更精确）
        const afterIdx = secText.indexOf(match[0]) + match[0].length;
        const localSlice = secText.slice(afterIdx, afterIdx + 400);
        const localLine = localSlice.split('\n').find((l) => /(?:\d+\.\d+版本更新后|\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2})/.test(l) && /[-–—~～至]/.test(l));
        const localRange = localLine
          ? parseTimeRange(localLine.split('|')[0].trim(), versionCtx, secRange)
          : secRange;

        const escapedTarget = targetName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const isCollab =
          /联动/.test(clause) ||
          /联动/.test(secText.slice(0, Math.max(0, secText.indexOf(match[0]) + match[0].length))) && /联动/.test(clause.slice(0, 40)) ||
          Boolean(
            targetName &&
              new RegExp(`联动限定5星(?:角色|光锥)[^。<\\n]{0,120}「${escapedTarget}」`).test(decoded),
          );
        const isRerun = /溯回忆象|返场/.test(`${poolName} ${secText.slice(0, 120)}`);
        const displayTitle = targetName
          ? `${poolKind === '角色' ? '角色池' : '光锥池'}：${targetName.replace(/（[^）]*）/, '')}`
          : `「${poolName}」${poolKind}跃迁`;
        const tags = ['跃迁', poolKind === '角色' ? '角色池' : '光锥池'];
        if (isCollab) tags.push('联动');
        if (isRerun) tags.push('返场');

        events.push(
          makeEvent({
            id: `hsr:${region}:banner:${ann.ann_id}:${normalizeTitleKey(poolName)}`,
            region,
            title: displayTitle,
            category: 'banner',
            startTime: localRange.startTime,
            endTime: localRange.endTime,
            isLongTerm: false,
            subtitle: `卡池「${poolName}」${targetName ? ` · 5★${targetName}` : ''}`,
            description: [
              `卡池：${poolName}（${poolKind}活动跃迁）`,
              targetName ? `5星UP：${targetName}` : '',
              fourStars.length > 0 ? `4星UP：${fourStars.join('、')}` : '',
              localRange.timeNote ? `时间：${localRange.timeNote}` : '',
            ].filter(Boolean).join('\n'),
            bannerImage: secImg,
            sourceUrl,
            sourceId: ann.ann_id,
            tags,
            timeNote: localRange.timeNote,
            rewards: null,
          }),
        );
      }

      if (countInSec === 0 && secRange.startTime) {
        events.push(
          makeEvent({
            id: `hsr:${region}:banner:${ann.ann_id}:${normalizeTitleKey(header)}`,
            region,
            title: header,
            category: 'banner',
            startTime: secRange.startTime,
            endTime: secRange.endTime,
            isLongTerm: false,
            subtitle: ann.title,
            description: lines.slice(0, 6).join('\n'),
            bannerImage: secImg,
            sourceUrl,
            sourceId: ann.ann_id,
            tags: ['跃迁'],
            timeNote: secRange.timeNote,
            rewards: null,
          }),
        );
      }
    }
  }

  // 回退：未匹配到 <h1> 分段时整条输出
  if (events.length === 0) {
    const lines = htmlToLines(ann.content);
    events.push(
      makeEvent({
        id: `hsr:${region}:banner:${ann.ann_id}`,
        region,
        title: ann.title,
        category: 'banner',
        startTime: fallbackStart,
        endTime: fallbackEnd,
        subtitle: ann.subtitle || '活动跃迁',
        description: lines.slice(0, 10).join('\n'),
        bannerImage: defaultImg,
        sourceUrl,
        sourceId: ann.ann_id,
        tags: ['跃迁'],
        timeNote: fallbackStart && fallbackEnd ? `${ann.start_time} - ${ann.end_time}` : null,
        rewards: null,
      }),
    );
  }

  return events;
}

/**
 * 解析商店上新公告，拆分限时特惠时装/礼盒/协议商店。
 */
function parseShopAnnouncement(ann, region, versionCtx) {
  const lines = htmlToLines(ann.content);
  const bannerImage = getAnnouncementImage(ann);
  const sourceUrl = getAnnouncementUrl(ann, region);
  const fallbackStart = versionCtx?.updateEndTime || parseDateTime(ann.start_time, { isEnd: false });
  const fallbackEnd = parseDateTime(ann.end_time, { isEnd: true });
  const events = [];

  const sections = [];
  let current = null;
  for (const line of lines) {
    if (
      /特惠上架|协议商店.*上新/.test(line) &&
      !line.startsWith('■') &&
      line.length <= 40 &&
      !/[。！!]/.test(line)
    ) {
      if (current) sections.push(current);
      current = { title: line, lines: [] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) sections.push(current);

  if (sections.length === 0) {
    events.push(
      makeEvent({
        id: `hsr:${region}:bp:${ann.ann_id}`,
        region,
        title: ann.title,
        category: 'bp',
        startTime: fallbackStart,
        endTime: fallbackEnd,
        subtitle: '商店上新',
        description: lines.slice(0, 10).join('\n'),
        bannerImage,
        sourceUrl,
        sourceId: ann.ann_id,
        tags: ['商店上新'],
        timeNote: null,
        rewards: null,
      }),
    );
    return events;
  }

  for (const sec of sections) {
    const timeIdx = sec.lines.findIndex((l) => /^■\s*(?:特惠时间|上架时间)/.test(l));
    const timeRaw = timeIdx !== -1 && sec.lines[timeIdx + 1] ? sec.lines[timeIdx + 1] : '';
    const tr = parseTimeRange(timeRaw, versionCtx, { startTime: fallbackStart, endTime: fallbackEnd });
    const priceLine = sec.lines.find((l) => /限时售价|^\d+星琼|古老梦华\*\d+/.test(l)) || '';
    const contents = extractShopContents(sec.title, sec.lines);
    const tags = ['商店上新'];
    if (/时装/.test(sec.title)) tags.push('时装特惠');
    else if (/礼盒/.test(sec.title)) tags.push('礼盒特惠');
    else if (/穿搭/.test(sec.title)) tags.push('穿搭特惠');
    else if (/协议商店/.test(sec.title)) tags.push('协议商店');

    events.push(
      makeEvent({
        id: `hsr:${region}:shop:${ann.ann_id}:${normalizeTitleKey(sec.title)}`,
        region,
        title: sec.title.replace(/上架$/, ''),
        category: 'bp',
        startTime: tr.startTime,
        endTime: tr.endTime,
        isLongTerm: isLongTermEvent(tr.startTime, tr.endTime),
        subtitle: priceLine || '限时特惠',
        description: sec.lines.slice(0, 8).join('\n'),
        bannerImage,
        sourceUrl,
        sourceId: ann.ann_id,
        tags,
        timeNote: tr.timeNote,
        rewards: contents,
      }),
    );
  }

  return events;
}

/**
 * 解析无名勋礼公告。
 */
function parseBattlePassAnnouncement(ann, region, versionCtx) {
  const lines = htmlToLines(ann.content);
  const fullText = lines.join('\n');
  const openIdx = lines.findIndex((l) => /^开启时间$/.test(l));
  const timeRaw = openIdx !== -1 && lines[openIdx + 1] ? lines[openIdx + 1] : '';
  const tr = parseTimeRange(timeRaw, versionCtx, {
    startTime: versionCtx?.updateEndTime || parseDateTime(ann.start_time, { isEnd: false }),
    endTime: parseDateTime(ann.end_time, { isEnd: true }),
  });

  const closeBuyMatch = fullText.match(/(\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?)\s*将关闭本次活动/);
  const buyNote = closeBuyMatch ? `（购买截止：${closeBuyMatch[1]}）` : '';

  return makeEvent({
    id: `hsr:${region}:bp:${ann.ann_id}`,
    region,
    title: ann.title,
    category: 'bp',
    startTime: tr.startTime,
    endTime: tr.endTime,
    isLongTerm: isLongTermEvent(tr.startTime, tr.endTime),
    subtitle: `无名勋礼纪行${buyNote}`,
    description: lines.slice(0, 10).join('\n'),
    bannerImage: getAnnouncementImage(ann),
    sourceUrl: getAnnouncementUrl(ann, region),
    sourceId: ann.ann_id,
    tags: ['无名勋礼', '纪行'],
    timeNote: [tr.timeNote, buyNote].filter(Boolean).join(' '),
    rewards: extractRewards(fullText),
  });
}

/**
 * 解析其余公告（独立活动详情、网页活动、攻略征集、激励计划、音乐专辑、问卷等）。
 */
function parseGenericAnnouncement(ann, region, versionCtx) {
  const lines = htmlToLines(ann.content);
  const fullText = lines.join('\n');
  const title = ann.title.trim();

  const bannerImage = getAnnouncementImage(ann);
  const annLinks = getAnnouncementLinks(ann);
  const sourceUrl = getAnnouncementUrl(ann, region, annLinks);
  let category = 'event';
  const tags = [];
  if (/攻略征集|征稿|激励计划|专题展示页|音乐专辑|OST|有奖问卷|问卷/.test(title)) {
    category = 'community';
    if (/攻略|征稿/.test(title)) tags.push('攻略征集');
    if (/激励计划/.test(title)) tags.push('创作者激励');
    if (/专题展示页/.test(title)) tags.push('网页活动');
    if (/音乐专辑|OST/.test(title)) tags.push('音乐专辑');
    if (/问卷/.test(title)) tags.push('有奖问卷');
  } else if (/任务说明/.test(title) || /永久开放/.test(fullText.slice(0, 200))) {
    category = 'other';
    tags.push('常驻内容');
  } else if (/新赛季/.test(title) && /更新后\s*\n|开放时间\s*\n[^\n]*更新后$/.test(fullText)) {
    category = 'endgame';
    tags.push('常驻玩法');
  }

  let startTime = parseDateTime(ann.start_time, { isEnd: false });
  let endTime = parseDateTime(ann.end_time, { isEnd: true });
  let timeNote = null;
  let forceLongTerm = undefined;

  // 专题页等包含更精准的截止提示
  const shareDeadline = fullText.match(/※([^\n。]*?\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?前[^\n。]*)/);
  if (shareDeadline) {
    const tr = parseTimeRange(shareDeadline[1], versionCtx, { startTime, endTime });
    if (tr.endTime) endTime = tr.endTime;
    timeNote = shareDeadline[1].trim();
  }

  // 攻略征集投稿期
  const submitMatch = fullText.match(/作品投稿期[：:]\s*([^\n]+)/);
  if (submitMatch) {
    const tr = parseTimeRange(submitMatch[1], versionCtx, { startTime, endTime });
    if (tr.startTime) startTime = tr.startTime;
    if (tr.endTime) endTime = tr.endTime;
    timeNote = `投稿期：${submitMatch[1].trim()}`;
  }

  // 列车贪吃派对游玩阶段
  const playMatch = fullText.match(/游玩时间[：:]\s*([^\n]+)/);
  if (playMatch) {
    const tr = parseTimeRange(playMatch[1], versionCtx, { startTime, endTime });
    if (tr.startTime) startTime = tr.startTime;
    if (tr.endTime) endTime = tr.endTime;
    timeNote = `游玩时间：${playMatch[1].trim()}`;
  }

  // 永久开放或常驻任务
  if (/永久开放/.test(fullText.slice(0, 300))) {
    endTime = null;
    forceLongTerm = true;
    timeNote = timeNote || '永久开放';
  }

  return makeEvent({
    id: `hsr:${region}:ann:${ann.ann_id}`,
    region,
    title,
    category,
    startTime,
    endTime,
    isLongTerm: forceLongTerm,
    subtitle: ann.subtitle || (tags[0] || ''),
    description: lines.slice(0, 10).join('\n'),
    bannerImage,
    sourceUrl,
    sourceId: ann.ann_id,
    links: annLinks,
    tags,
    timeNote,
    rewards: extractRewards(fullText),
  });
}

function getCategoryRank(category) {
  const order = {
    version: 0,
    banner: 1,
    event: 2,
    login: 3,
    endgame: 4,
    bp: 5,
    community: 6,
    other: 7,
  };
  return order[category] ?? 9;
}

/**
 * 合并重复活动：例如版本公告「6、全新活动」里的「列车贪吃派对」与独立公告合并，保留更丰富字段。
 */
function deduplicateEvents(events) {
  const result = [];
  const keyToIdx = new Map();

  for (const ev of events) {
    const normTitle = normalizeTitleKey(ev.title);
    const key = `${ev.category}:${normTitle}`;

    // 跨 category 的特殊去重：标题归一化相等，或同一时间窗内一方标题是另一方前缀（如带冒号副标题的独立公告）
    const crossIdx = result.findIndex((existing) => {
      const exKey = normalizeTitleKey(existing.title);
      if (!exKey || !normTitle) return false;
      if (exKey === normTitle) return true;
      const sameWindow =
        Boolean(existing.startTime && ev.startTime && existing.endTime && ev.endTime) &&
        existing.startTime === ev.startTime &&
        existing.endTime === ev.endTime;
      if (sameWindow && Math.min(exKey.length, normTitle.length) >= 6) {
        if (exKey.startsWith(normTitle) || normTitle.startsWith(exKey)) return true;
      }
      return false;
    });

    const idx = keyToIdx.has(key) ? keyToIdx.get(key) : crossIdx;
    if (idx === -1) {
      keyToIdx.set(key, result.length);
      result.push(ev);
      continue;
    }

    const prev = result[idx];
    // 优先保留非 community、有更长描述/封面/奖励/精确结束时间的版本
    const preferNext =
      (prev.category === 'community' && ev.category !== 'community') ||
      (!prev.endTime && Boolean(ev.endTime));

    const base = preferNext ? ev : prev;
    const extra = preferNext ? prev : ev;

    const mergedLinks = [];
    const seenUrls = new Set();
    for (const l of [...(base.links || []), ...(extra.links || [])]) {
      if (l && isValidExternalLink(l.url) && !seenUrls.has(l.url)) {
        seenUrls.add(l.url);
        mergedLinks.push(l);
      }
    }

    const mergedEvent = {
      ...base,
      startTime: base.startTime || extra.startTime,
      endTime: base.endTime || extra.endTime,
      isLongTerm: base.endTime || extra.endTime
        ? isLongTermEvent(base.startTime || extra.startTime, base.endTime || extra.endTime)
        : (base.isLongTerm && extra.isLongTerm),
      description:
        extra.description && extra.description.length > base.description.length
          ? extra.description
          : base.description,
      bannerImage: base.bannerImage || extra.bannerImage,
      sourceUrl: base.sourceUrl || extra.sourceUrl,
      rewards: base.rewards || extra.rewards,
      timeNote: base.timeNote || extra.timeNote,
      tags: [...new Set([...base.tags, ...extra.tags])],
    };
    if (mergedLinks.length > 0) mergedEvent.links = mergedLinks;
    result[idx] = mergedEvent;
  }

  return result;
}

/**
 * 解析崩坏：星穹铁道公告数据为统一的 GameEvent 列表。
 * @param {{ listData: object, contentData: object, region?: 'cn'|'global' }} input
 * @returns {{ events: object[], version: object|null, warnings: string[] }}
 */
export function parseHsrAnnouncements({ listData, contentData, region = 'cn' }) {
  const safeRegion = region === 'global' ? 'global' : 'cn';
  const warnings = [];

  if (!listData?.data && !contentData?.data) {
    warnings.push('公告数据为空，未能解析出任何活动');
    return { events: [], version: null, warnings };
  }

  const merged = mergeAnnouncements(listData, contentData);
  const usable = merged.filter((ann) => !isNoiseTitle(ann.title));

  // 先找版本更新说明以获取版本窗口与“X.X版本更新后”锚点
  const versionAnn = usable.find((ann) => /版本更新说明/.test(ann.title));
  let version = null;
  let rawEvents = [];

  if (versionAnn) {
    const parsedVersion = parseVersionAnnouncement(versionAnn, safeRegion);
    version = parsedVersion.version;
    rawEvents.push(...parsedVersion.events);
  } else {
    warnings.push('未找到版本更新说明公告，相对时间（如“版本更新后”）将回退为公告发布时间');
  }

  for (const ann of usable) {
    if (versionAnn && ann.ann_id === versionAnn.ann_id) continue;
    const title = ann.title;

    if (/跃迁/.test(title)) {
      rawEvents.push(...parseBannerAnnouncement(ann, safeRegion, version));
    } else if (/商店上新/.test(title)) {
      rawEvents.push(...parseShopAnnouncement(ann, safeRegion, version));
    } else if (/无名勋礼/.test(title)) {
      rawEvents.push(parseBattlePassAnnouncement(ann, safeRegion, version));
    } else if (/活动说明$/.test(title) && /「.*」/.test(title)) {
      // 独立活动合集说明（如「二相乐园游梦记」活动说明）：若包含已在版本公告中提取的活动，则仅补充信息，避免重复
      const lines = htmlToLines(ann.content);
      const fullText = lines.join('\n');
      const matchedExisting = rawEvents.filter((ev) => {
        const key = normalizeTitleKey(ev.title);
        return key.length >= 3 && normalizeTitleKey(fullText).includes(key);
      });
      if (matchedExisting.length > 0) {
        const img = getAnnouncementImage(ann);
        const url = getAnnouncementUrl(ann, safeRegion);
        for (const ev of matchedExisting) {
          if (!ev.bannerImage || ev.bannerImage === versionAnn?.banner) ev.bannerImage = img || ev.bannerImage;
          if (!ev.sourceUrl || ev.sourceUrl === getAnnouncementUrl(versionAnn || ann, safeRegion)) ev.sourceUrl = url;
          // 仅从与该活动标题同名的子段落提取奖励（使用归一化标题匹配，兼容「『嗯呢』乐园交响！」嵌套书名号），避免合集公告串奖
          if (!ev.rewards) {
            const evKey = normalizeTitleKey(ev.title);
            const evIdx = lines.findIndex(
              (l) => /活动说明$/.test(l) && evKey.length >= 3 && normalizeTitleKey(l).includes(evKey),
            );
            if (evIdx !== -1) {
              const nextIdx = lines.findIndex((l, i) => i > evIdx && /活动说明$/.test(l));
              const subText = lines.slice(evIdx, nextIdx === -1 ? evIdx + 16 : nextIdx).join('\n');
              ev.rewards = extractRewards(subText);
            }
          }
        }
      } else {
        rawEvents.push(parseGenericAnnouncement(ann, safeRegion, version));
      }
    } else {
      rawEvents.push(parseGenericAnnouncement(ann, safeRegion, version));
    }
  }

  const events = deduplicateEvents(rawEvents).sort((a, b) => {
    const aStart = a.startTime ? Date.parse(a.startTime) : Number.POSITIVE_INFINITY;
    const bStart = b.startTime ? Date.parse(b.startTime) : Number.POSITIVE_INFINITY;
    if (aStart !== bStart) return aStart - bStart;

    const aEnd = a.endTime ? Date.parse(a.endTime) : Number.POSITIVE_INFINITY;
    const bEnd = b.endTime ? Date.parse(b.endTime) : Number.POSITIVE_INFINITY;
    if (aEnd !== bEnd) return aEnd - bEnd;

    return getCategoryRank(a.category) - getCategoryRank(b.category);
  });

  return { events, version, warnings };
}
