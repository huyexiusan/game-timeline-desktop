/**
 * 绝区零 (Zenless Zone Zero) 官方公告智能解析器。
 * 合并 getAnnList 与 getAnnContent，提取版本周期、停服补偿、限时频段/邦布调频、
 * 版本新活动、丽都城募/商城上新/时装礼盒、式舆防卫战/危局强袭战轮换、前瞻直播与社区公告。
 */
import { isLongTermEvent, normalizeCategory } from '../../schema.mjs';
import {
  decodeHtmlEntities,
  htmlToText,
  parseDateTime,
  extractLinks,
} from '../hsr/parser.mjs';

const TIMEZONE_OFFSET = '+08:00';
const DEFAULT_MAINTENANCE_HOURS = 5;

const NOISE_TITLE_PATTERNS = [
  /防沉迷/,
  /公平运营/,
  /已知问题及游戏优化说明/,
  /养成指南上新/,
  /谨防诈骗/,
  /视觉体验升级.*FAQ/,
];

// 仅剥离真正以 emoji 形式呈现的字符，保留 ▶ ★ • · ※ ◆ ■ © ® ™ 等排版符号
const EMOJI_RE = /(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)(?:\u200D(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F?))*/gu;

export function stripEmoji(input) {
  if (!input || typeof input !== 'string') return '';
  return input.replace(EMOJI_RE, '').replace(/[ \t]{2,}/g, ' ').trim();
}

/**
 * 清理绝区零标题/副标题等行内 HTML 包裹（如 `<p style="white-space: pre-wrap;">...</p>`）并解码实体与去除 emoji。
 */
export function stripHtmlInline(input) {
  if (!input || typeof input !== 'string') return '';
  const decoded = decodeHtmlEntities(input);
  return stripEmoji(
    decoded
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

function htmlToLines(html) {
  return htmlToText(html)
    .split('\n')
    .map((line) => stripEmoji(line))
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
  if (/sdk-webstatic|sdk\.hoyoverse\.com\/upload|upload\/ann/i.test(trimmed)) return false;
  if (/\.(?:png|jpe?g|webp|gif|svg)(?:\?|$)/i.test(trimmed)) return false;
  return true;
}

function refineZzzLinkLabel(url, fallbackLabel = '') {
  const cleanText = stripEmoji(String(fallbackLabel || '').replace(/\s+/g, ' ').trim());
  const isGeneric =
    !cleanText ||
    /^(?:点击前往|点击查看|点击下载|前往预约|前往战绩工具|前往下载驱动|前往|查看详情|详情|链接)/.test(cleanText);

  let host = '';
  let pathAndQuery = '';
  try {
    const parsed = new URL(url);
    host = parsed.hostname.toLowerCase();
    pathAndQuery = `${parsed.pathname}${parsed.search}`.toLowerCase();
  } catch {
    return cleanText.slice(0, 16) || '相关链接';
  }

  if (host.includes('live.bilibili.com')) return 'B站直播';
  if (host.includes('bilibili.com')) return 'B站';
  if (host.includes('baike.mihoyo.com')) return '情报站';
  if (pathAndQuery.includes('signin/zzz')) return '每日签到';
  if (pathAndQuery.includes('character-builder')) return '养成指南';
  if (pathAndQuery.includes('mihoyo-zzz-game-record')) return '战绩工具';
  if (pathAndQuery.includes('pz_nfckrcdkma')) return cleanText.includes('战绩') ? '战绩工具' : '工具合集';
  if (host.includes('hoyolab.com')) return 'HoYoLAB';
  if (host.includes('miyoushe.com')) {
    return cleanText.includes('下载') ? '下载米游社' : '米游社';
  }
  if (cleanText.includes('微信')) return '微信';
  if (host === 'zzz.mihoyo.com' || host === 'zenless.hoyoverse.com') return '官方网站';
  if (host.includes('weibo.cn') || host.includes('weibo.com')) return '微博';
  if (host.includes('douyin.com')) return '抖音';
  if (host.includes('xiaohongshu.com')) return '小红书';
  if (host === 'x.com' || host.includes('twitter.com')) return 'X';
  if (host.includes('youtube.com')) return 'YouTube';
  if (host.includes('instagram.com')) return 'Instagram';
  if (host.includes('tiktok.com')) return 'TikTok';
  if (host.includes('discord.gg') || host.includes('discord.com')) return 'Discord';
  if (host.includes('reddit.com')) return 'Reddit';
  if (host === 't.me') return 'Telegram';
  if (host.includes('twitch.tv')) return 'Twitch';
  if (!isGeneric && cleanText.length <= 12) return cleanText;
  return cleanText ? cleanText.slice(0, 16) : host.replace(/^www\./, '');
}

/**
 * 提取绝区零公告中的安全直达外链（支持 <a> 与 miHoYoGameJSSDK.openInBrowser/openInWebview）。
 */
export function extractZzzLinks(html) {
  if (!html || typeof html !== 'string') return [];
  const decoded = decodeHtmlEntities(html);
  const rawLabels = new Map();
  for (const am of decoded.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = am[1] || '';
    const text = stripHtmlInline(am[2] || '');
    const m = attrs.match(/openIn(?:Browser|Webview)\(\s*['"](https?:\/\/[^'"]+)['"]/i)
      || attrs.match(/href\s*=\s*["'](https?:\/\/[^"']+)["']/i);
    if (m && text && !rawLabels.has(m[1].trim())) {
      rawLabels.set(m[1].trim(), text);
    }
  }
  const rawLinks = extractLinks(html);
  const out = [];
  const seen = new Set();
  for (const item of rawLinks) {
    if (!item || !isValidExternalLink(item.url) || seen.has(item.url)) continue;
    const url = item.url.trim();
    seen.add(url);
    out.push({
      label: refineZzzLinkLabel(url, rawLabels.get(url) || item.label),
      url,
    });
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
    add({ label: refineZzzLinkLabel(ann.href, ann.title), url: ann.href.trim() });
  }
  for (const link of extractZzzLinks(ann?.content)) {
    add(link);
  }
  return out.slice(0, 8);
}

function stripTimezoneAnnotations(text) {
  return String(text || '')
    .replace(/[（(]\s*(?:UTC[+-]?\d+|服务器时间|Server Time)\s*[）)]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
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

/**
 * 解析绝区零时间表达式（支持无空格的 `~` 分隔、UTC+8/服务器时间后缀及版本相对锚点）。
 */
function parseTimeRange(raw, versionCtx = null, fallback = null) {
  const original = stripHtmlInline(raw || '');
  const cleaned = stripTimezoneAnnotations(original);

  if (!cleaned) {
    return {
      startTime: fallback?.startTime || null,
      endTime: fallback?.endTime || null,
      timeNote: null,
      isPermanent: false,
    };
  }

  if (/永久开放|长期有效|常驻开放|^永久$/.test(cleaned)) {
    const startAfter = resolveVersionAnchor(cleaned, versionCtx, 'start');
    return {
      startTime: startAfter || fallback?.startTime || null,
      endTime: null,
      timeNote: original,
      isPermanent: true,
    };
  }

  // 支持 `~`、`～`、`至`（可无空格），以及带空格的 `-`/`–`/`—`（避免切断 YYYY-MM-DD）
  const parts = cleaned.split(/\s*[~～至]\s*|\s+[-–—]\s+/);
  if (parts.length >= 2) {
    const leftRaw = parts[0].trim();
    const rightRaw = parts.slice(1).join(' ~ ').trim();
    const startTime =
      parseDateTime(leftRaw, { isEnd: false }) ||
      resolveVersionAnchor(leftRaw, versionCtx, 'start') ||
      fallback?.startTime ||
      null;
    const endTime =
      parseDateTime(rightRaw, { isEnd: true }) ||
      resolveVersionAnchor(rightRaw, versionCtx, 'end') ||
      null;

    const hasFutureVersionEnd = /(\d+\.\d+)\s*版本结束前/.test(rightRaw) && !endTime;
    return {
      startTime,
      endTime: hasFutureVersionEnd ? null : (endTime ?? fallback?.endTime ?? null),
      timeNote: original,
      isPermanent: hasFutureVersionEnd,
    };
  }

  if (/前(?:上线|领取|收取|完成|分享|截止|生效)?/.test(cleaned) || /截至/.test(cleaned)) {
    const endTime =
      parseDateTime(cleaned, { isEnd: true }) ||
      resolveVersionAnchor(cleaned, versionCtx, 'end');
    return {
      startTime: fallback?.startTime || versionCtx?.updateEndTime || null,
      endTime: endTime || null,
      timeNote: original,
      isPermanent: !endTime && /\d+\.\d+\s*版本结束前/.test(cleaned),
    };
  }

  const startOnly =
    parseDateTime(cleaned, { isEnd: false }) ||
    resolveVersionAnchor(cleaned, versionCtx, 'start');
  if (startOnly) {
    return {
      startTime: startOnly,
      endTime: fallback?.endTime || null,
      timeNote: original,
      isPermanent: !fallback?.endTime,
    };
  }

  return {
    startTime: fallback?.startTime || null,
    endTime: fallback?.endTime || null,
    timeNote: original,
    isPermanent: false,
  };
}

function parseMonthDayTime(text, refIso) {
  const m = String(text || '').match(/(\d{1,2})月(\d{1,2})日\s*(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const [, moRaw, dRaw, hRaw, miRaw, sRaw] = m;
  const month = Number(moRaw);
  const day = Number(dRaw);
  const refMatch = String(refIso || '').match(/^(\d{4})-(\d{2})/);
  let year = refMatch ? Number(refMatch[1]) : new Date().getUTCFullYear();
  const refMonth = refMatch ? Number(refMatch[2]) : new Date().getUTCMonth() + 1;
  if (refMonth === 12 && month === 1) year += 1;
  else if (refMonth === 1 && month === 12) year -= 1;
  return toOffsetIso(year, month, day, hRaw, miRaw, sRaw ?? 0);
}

function isPriceOrRefundLine(line) {
  return /(?:时装价格|礼包价格|折扣期间时装售价|售价为|恢复为|原价|限购|返还\d+菲林底片|购买了)/.test(line);
}

/**
 * 从绝区零活动/补偿/城募文本诚实提取奖励（跳过价格与退款行，避免将菲林底片售价误判为奖励）。
 */
export function extractZzzRewards(text, { allowMonochrome = false } = {}) {
  if (!text || typeof text !== 'string') return null;
  const safeLines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !isPriceOrRefundLine(l));
  const safeText = safeLines.join('\n');
  if (!safeText) return null;

  const found = [];
  const countedItems = new Set();
  const pushUnique = (val) => {
    const v = stripEmoji(String(val || '').trim());
    if (v && !found.includes(v)) found.push(v);
  };

  // 限定免费代理人/邦布
  const agentMatch = safeText.match(/(?:登录即可获取|免费获取|免费领取)[^。\n；;]{0,20}(?:限定)?([SA]级代理人)\[([^\[\]]+)\]/);
  if (agentMatch) pushUnique(`${agentMatch[1]}「${agentMatch[2]}」`);
  const bangbooMatch = safeText.match(/(?:免费获取|免费领取|即可获得)[^。\n；;]{0,16}(?:联动专属|A级|S级)?邦布\[「?([^\]」]+)」?\]/);
  if (bangbooMatch) pushUnique(`邦布「${bangbooMatch[1]}」`);

  // 专属称号/名片/头像/配饰/动态壁纸/动态名片
  for (const m of safeText.matchAll(/称号(?:\[([^\[\]]+)\]|「([^」]+)」)/g)) {
    pushUnique(`称号「${m[1] || m[2]}」`);
  }
  for (const m of safeText.matchAll(/动态名片(?:\[([^\[\]]+)\]|「([^」]+)」)/g)) {
    pushUnique(`动态名片「${m[1] || m[2]}」`);
  }
  for (const m of safeText.matchAll(/(?<!动态)名片(?:\[([^\[\]]+)\]|「([^」]+)」)/g)) {
    pushUnique(`名片「${m[1] || m[2]}」`);
  }
  for (const hm of safeText.matchAll(/头像((?:\[[^\[\]]+\]|「[^」]+」)(?:[、，,](?:\[[^\[\]]+\]|「[^」]+」))*)/g)) {
    for (const nm of hm[1].matchAll(/\[([^\[\]]+)\]|「([^」]+)」/g)) {
      pushUnique(`头像「${nm[1] || nm[2]}」`);
    }
  }
  for (const m of safeText.matchAll(/配饰\[([^\[\]]+)\]/g)) {
    pushUnique(`配饰「${m[1].replace(/^「([^」]+)」$/, '$1')}」`);
  }
  for (const m of safeText.matchAll(/动态壁纸\[([^\[\]]+)\]/g)) {
    pushUnique(`动态壁纸「${m[1]}」`);
  }
  for (const m of safeText.matchAll(/时装[「\[]([^」\]]+)[」\]]/g)) {
    pushUnique(`时装「${m[1]}」`);
  }

  // 明确数量道具（含 `[菲林]*1600`、`菲林*300`、`100菲林`）
  const countedPatterns = [
    { re: /\[?(菲林)\]?\s*\*\s*(\d+)/g, key: '菲林' },
    { re: /(\d+)\s*(菲林)(?!底片)/g, key: '菲林', reverse: true },
    { re: /\[?(加密母带)\]?\s*\*\s*(\d+)/g, key: '加密母带' },
    { re: /\[?(原装母带)\]?\s*\*\s*(\d+)/g, key: '原装母带' },
    { re: /\[?(邦布券)\]?\s*\*\s*(\d+)/g, key: '邦布券' },
    { re: /\[?(调律校音器)\]?\s*\*\s*(\d+)/g, key: '调律校音器' },
    { re: /\[?(谐振核心仪)\]?\s*\*\s*(\d+)/g, key: '谐振核心仪' },
    { re: /\[?(音擎主控芯片)\]?\s*\*\s*(\d+)/g, key: '音擎主控芯片' },
    { re: /\[?(特邀请柬)\]?\s*\*\s*(\d+)/g, key: '特邀请柬' },
    { re: /\[?(以太电池)\]?\s*\*\s*(\d+)/g, key: '以太电池' },
    { re: /\[?(高保真母盘)\]?\s*\*\s*(\d+)/g, key: '高保真母盘' },
    { re: /\[?(原装芯片)\]?\s*\*\s*(\d+)/g, key: '原装芯片' },
    { re: /\[?(储值电卡)\]?\s*\*\s*(\d+)/g, key: '储值电卡' },
    { re: /\[?(丁尼)\]?\s*\*\s*(\d+)/g, key: '丁尼' },
  ];
  if (allowMonochrome) {
    countedPatterns.unshift({ re: /\[?(菲林底片)\]?\s*\*\s*(\d+)/g, key: '菲林底片' });
  }
  for (const { re, key, reverse } of countedPatterns) {
    for (const m of safeText.matchAll(re)) {
      const amount = reverse ? m[1] : m[2];
      // 避免把“共计130菲林”等重复数字前文误当成别的内容；保留所有诚实数值
      pushUnique(`${key}*${amount}`);
      countedItems.add(key);
    }
  }

  // 未标明具体数量但明确用方括号列出的奖励道具
  const namedItems = [
    ['[「仓鼠笼」访问器]', '仓鼠笼访问器'],
    ['仓鼠笼访问器', '仓鼠笼访问器'],
    ['[菲林]', '菲林'],
    ['[加密母带]', '加密母带'],
    ['[原装母带]', '原装母带'],
    ['[邦布券]', '邦布券'],
    ['[调律校音器]', '调律校音器'],
    ['[谐振核心仪]', '谐振核心仪'],
    ['[音擎主控芯片]', '音擎主控芯片'],
    ['[高保真母盘]', '高保真母盘'],
    ['[以太电池]', '以太电池'],
  ];
  for (const [needle, label] of namedItems) {
    if (safeText.includes(needle) && !countedItems.has(label)) {
      pushUnique(label);
      countedItems.add(label);
    }
  }

  return found.length > 0 ? found.slice(0, 8).join('、') : null;
}

function isNoiseTitle(title) {
  const clean = stripHtmlInline(title);
  if (!clean) return true;
  return NOISE_TITLE_PATTERNS.some((re) => re.test(clean));
}

function isIssueRefundNotice(title) {
  return /相关问题说明|处理方案/.test(title);
}

function normalizeTitleKey(title) {
  return stripHtmlInline(title)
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
  const safeLinks = Array.isArray(links)
    ? links
      .filter((l) => l && isValidExternalLink(l.url))
      .map((l) => ({ label: stripEmoji(String(l.label || '').trim()) || '相关链接', url: l.url.trim() }))
    : [];

  const ev = {
    id,
    gameId: 'zzz',
    region,
    title: stripHtmlInline(title),
    category: normalizeCategory(category),
    startTime: safeStart,
    endTime: safeEnd,
    isLongTerm: computedLongTerm,
    isManual: false,
    subtitle: stripHtmlInline(subtitle),
    description: stripEmoji(String(description || '').trim()),
    bannerImage: bannerImage || null,
    sourceUrl: sourceUrl || (safeLinks[0]?.url ?? null),
    sourceId: sourceId != null ? String(sourceId) : null,
    tags: [...new Set(tags.map((t) => stripEmoji(String(t).trim())).filter(Boolean))],
    timeNote: timeNote ? stripHtmlInline(timeNote) : null,
    rewards: rewards ? stripEmoji(String(rewards).trim()) : null,
  };
  if (safeLinks.length > 0) {
    ev.links = safeLinks;
  }
  return ev;
}

/**
 * 合并 getAnnList 与 getAnnContent，按 ann_id 汇总并清理标题/副标题 HTML 包裹。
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
    if (item.title) entry.title = stripHtmlInline(item.title);
    if (item.subtitle) entry.subtitle = stripHtmlInline(item.subtitle);
    if (item.type_label) entry.type_label = stripHtmlInline(item.type_label);
    if (item.tag_label) entry.tag_label = stripHtmlInline(item.tag_label);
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
    ? 'https://www.hoyolab.com/accountCenter/postList?id=219270333'
    : 'https://www.miyoushe.com/zzz/';
}

function summarizeCompensations(compBlocks) {
  const totals = new Map();
  const extras = [];
  for (const block of compBlocks) {
    if (!block.rewards) continue;
    for (const token of block.rewards.split('、')) {
      const m = token.match(/^([^*\d]+)\*(\d+)$/);
      if (m) {
        totals.set(m[1], (totals.get(m[1]) || 0) + Number(m[2]));
      } else if (!extras.includes(token)) {
        extras.push(token);
      }
    }
  }
  const parts = [];
  for (const [item, sum] of totals.entries()) {
    parts.push(`${item}*${sum}`);
  }
  parts.push(...extras);
  if (parts.length === 0) return null;
  return compBlocks.length >= 2
    ? `停服更新及修复补偿合计${parts.join('、')}`
    : `更新补偿${parts.join('、')}`;
}

function classifyActivity(title, bodyText) {
  const combined = `${title} ${bodyText}`;
  if (/点映返礼|累计充值/.test(combined)) return 'bp';
  if (/从天降|签到|回归丽都|全新放送|惊喜派送|星途赴约|特别访客|累计登录|登录即可/.test(combined)) return 'login';
  return 'event';
}

/**
 * 解析绝区零版本更新公告：提取版本周期、停服/修复补偿、七、全新活动、八、全新玩法、式舆防卫战与危局强袭战。
 */
function parseVersionAnnouncement(ann, region) {
  const lines = htmlToLines(ann.content);
  const fullText = lines.join('\n');
  const titleMatch = ann.title.match(/(\d+\.\d+)\s*版本[「《]([^」》]+)[」》]/);
  const versionNumber = titleMatch ? titleMatch[1] : null;
  const versionName = titleMatch ? titleMatch[2] : '';

  const fallbackStart = parseDateTime(ann.start_time, { isEnd: false });
  const fallbackEnd = parseDateTime(ann.end_time, { isEnd: true });

  // 【更新开始时间】
  let updateStartTime = null;
  let updateEndTime = null;
  let maintenanceHours = DEFAULT_MAINTENANCE_HOURS;
  const maintIdx = lines.findIndex((l) => /^【更新(?:开始)?时间】/.test(l));
  if (maintIdx !== -1) {
    const maintSlice = lines.slice(maintIdx + 1, maintIdx + 4).join(' ');
    updateStartTime = parseDateTime(maintSlice, { isEnd: false });
    const hMatch = maintSlice.match(/预计\s*(\d+(?:\.\d+)?)\s*个?小时/);
    if (hMatch) maintenanceHours = Number(hMatch[1]);
    if (updateStartTime) {
      updateEndTime = addHoursOffsetIso(updateStartTime, maintenanceHours);
    }
  }

  // 版本结束时间（从“X.X版本结束时间为 YYYY/MM/DD HH:mm”提取）
  let versionEndTime = fallbackEnd;
  let versionTimeNote = null;
  const endMatch = fullText.match(/(\d+\.\d+)\s*版本结束时间为\s*([^\n，,。]+)/);
  if (endMatch) {
    const parsedEnd = parseDateTime(stripTimezoneAnnotations(endMatch[2]), { isEnd: true });
    if (parsedEnd) {
      versionEndTime = parsedEnd;
      versionTimeNote = `持续至 ${endMatch[2].trim()}`;
    }
  }
  const daysMatch = fullText.match(/该版本共持续\s*(\d+)\s*天/);
  if (daysMatch && versionTimeNote) {
    versionTimeNote = `${versionTimeNote}（共${daysMatch[1]}天）`;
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

  // 1) 补偿说明先解析以便动态汇总到版本主事件 rewards
  const compBlocks = [];
  for (const { marker, key } of [
    { marker: '停服更新补偿', key: 'maint-comp' },
    { marker: '问题修复补偿', key: 'bugfix-comp' },
  ]) {
    const idx = lines.findIndex((l) => l.includes(marker) && !l.startsWith('※'));
    if (idx === -1) continue;
    const blockLines = [];
    for (let i = idx + 1; i < Math.min(lines.length, idx + 8); i++) {
      const l = lines[i];
      if (/^(?:•\s*(?:问题修复补偿|停服更新补偿)|【|[一二三四五六七八九十]+[、.．]\s*|制作组将在维护完成后)/.test(l)) break;
      blockLines.push(l);
    }
    const blockText = blockLines.join('\n');
    const rewards = extractZzzRewards(blockText);
    const deadlineLine = blockLines.find((l) => /领取时间|上线收取|截至/.test(l)) || '';
    const tr = parseTimeRange(deadlineLine, versionCtx, {
      startTime: versionCtx.updateEndTime,
      endTime: versionCtx.endTime,
    });
    compBlocks.push({ marker, key, blockText, rewards, deadlineLine, endTime: tr.endTime || versionCtx.endTime });
  }

  // 2) 版本周期主事件
  const versionTags = ['版本更新'];
  if (versionNumber) versionTags.push(`${versionNumber}版本`);
  events.push(
    makeEvent({
      id: `zzz:${region}:version:${versionNumber || ann.ann_id}`,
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
      rewards: summarizeCompensations(compBlocks),
    }),
  );

  for (const block of compBlocks) {
    events.push(
      makeEvent({
        id: `zzz:${region}:comp:${versionNumber || ann.ann_id}:${block.key}`,
        region,
        title: `${versionNumber ? `${versionNumber} ` : ''}${block.marker}`,
        category: 'login',
        startTime: versionCtx.updateEndTime,
        endTime: block.endTime,
        isLongTerm: false,
        subtitle: block.rewards ? `邮件领取：${block.rewards}` : '游戏内邮件领取',
        description: block.blockText,
        bannerImage,
        sourceUrl,
        sourceId: ann.ann_id,
        tags: ['补偿', '邮件领取', ...(versionNumber ? [`${versionNumber}版本`] : [])],
        timeNote: block.deadlineLine.replace(/^※/, '').trim() || `截至${versionNumber || ''}版本结束前`,
        rewards: block.rewards,
      }),
    );
  }

  // 3) 「七、全新活动」段落
  const actIdx = lines.findIndex((l) => /^[一二三四五六七八九十]+[、.．]\s*全新活动/.test(l));
  if (actIdx !== -1) {
    let actEnd = lines.length;
    for (let i = actIdx + 1; i < lines.length; i++) {
      if (/^(?:[一二三四五六七八九十]+[、.．]\s*|【)/.test(lines[i])) {
        actEnd = i;
        break;
      }
    }
    const secLines = lines.slice(actIdx + 1, actEnd);
    let current = null;
    const flushAct = () => {
      if (!current || !current.title) return;
      const bodyText = current.lines.join('\n');
      const timeLine = current.lines.find((l) => /^(?:活动时间|开放时间)[：:]/.test(l)) || '';
      const timeRaw = timeLine.replace(/^(?:活动时间|开放时间)[：:]\s*/, '').trim();
      const condLine = current.lines.find((l) => /^(?:参与条件|开放条件)[：:]/.test(l)) || '';
      const tr = parseTimeRange(timeRaw, versionCtx, {
        startTime: versionCtx.updateEndTime,
        endTime: null,
      });
      const descLines = current.lines.filter(
        (l) => !/^(?:活动时间|开放时间|参与条件|开放条件)[：:]/.test(l),
      );
      const category = classifyActivity(current.title, bodyText);
      // 点映返礼在版本公告里是摘要句，可诚实提取但不应误把“充值可得”当免费菲林
      const rewards = category === 'bp' && /点映返礼/.test(current.title)
        ? null
        : extractZzzRewards(bodyText);
      const tags = [category === 'login' ? '签到福利' : category === 'bp' ? '累充返利' : '版本活动'];
      if (versionNumber) tags.push(`${versionNumber}版本`);
      if (/联动/.test(bodyText)) tags.push('联动');
      if (condLine) tags.push(condLine.replace(/^(?:参与条件|开放条件)[：:]\s*/, '').trim());

      events.push(
        makeEvent({
          id: `zzz:${region}:event:${versionNumber || ann.ann_id}:${normalizeTitleKey(current.title)}`,
          region,
          title: current.title,
          category,
          startTime: tr.startTime,
          endTime: tr.endTime,
          isLongTerm: tr.isPermanent ? true : isLongTermEvent(tr.startTime, tr.endTime),
          subtitle: condLine || (category === 'login' ? '登录福利活动' : `${versionNumber || ''}版本限时活动`.trim()),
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
      if (/^•\s*/.test(line)) {
        flushAct();
        current = { title: line.replace(/^•\s*/, '').trim(), lines: [] };
      } else if (current) {
        current.lines.push(line);
      }
    }
    flushAct();
  }

  // 4) 「八、全新玩法」段落（只提取含活动时间的限时玩法，跳过常驻设施如“邦邦加农”）
  const modeIdx = lines.findIndex((l) => /^[一二三四五六七八九十]+[、.．]\s*全新玩法/.test(l));
  if (modeIdx !== -1) {
    let modeEnd = lines.length;
    for (let i = modeIdx + 1; i < lines.length; i++) {
      if (/^(?:[一二三四五六七八九十]+[、.．]\s*|【)/.test(lines[i])) {
        modeEnd = i;
        break;
      }
    }
    const modeLines = lines.slice(modeIdx + 1, modeEnd);
    const hasUpcomingTimeLine = (idx) => {
      for (let j = idx + 1; j < Math.min(modeLines.length, idx + 6); j++) {
        if (/^(?:活动时间|开放时间)[：:]/.test(modeLines[j])) return true;
        if (/^(?:玩法说明|奖励说明)[：:]/.test(modeLines[j])) return false;
      }
      return false;
    };

    let current = null;
    const flushMode = () => {
      if (!current || !current.title) return;
      const timeLine = current.lines.find((l) => /^(?:活动时间|开放时间)[：:]/.test(l)) || '';
      if (!timeLine) return;
      const timeRaw = timeLine.replace(/^(?:活动时间|开放时间)[：:]\s*/, '').trim();
      const condLine = current.lines.find((l) => /^(?:参与条件|开放条件)[：:]/.test(l)) || '';
      const tr = parseTimeRange(timeRaw, versionCtx, {
        startTime: versionCtx.updateEndTime,
        endTime: null,
      });
      const rewardIdx = current.lines.findIndex((l) => /^奖励说明[：:]/.test(l));
      const rewardText = rewardIdx !== -1 ? current.lines.slice(rewardIdx + 1).join('\n') : '';
      const isEndgame = /启幕编演/.test(current.title);
      events.push(
        makeEvent({
          id: `zzz:${region}:mode:${versionNumber || ann.ann_id}:${normalizeTitleKey(current.title)}`,
          region,
          title: current.title,
          category: isEndgame ? 'endgame' : 'event',
          startTime: tr.startTime,
          endTime: tr.endTime,
          isLongTerm: tr.isPermanent ? true : isLongTermEvent(tr.startTime, tr.endTime),
          subtitle: condLine || (isEndgame ? '高难编演挑战' : '版本限时玩法'),
          description: current.lines.filter((l) => !/^(?:活动时间|参与条件)[：:]/.test(l)).slice(0, 10).join('\n'),
          bannerImage,
          sourceUrl,
          sourceId: ann.ann_id,
          tags: [isEndgame ? '高难挑战' : '全新玩法', ...(versionNumber ? [`${versionNumber}版本`] : [])],
          timeNote: tr.timeNote,
          rewards: extractZzzRewards(rewardText),
        }),
      );
    };

    for (let i = 0; i < modeLines.length; i++) {
      const line = modeLines[i];
      if (/^•\s*/.test(line) && hasUpcomingTimeLine(i)) {
        flushMode();
        current = { title: line.replace(/^•\s*/, '').trim(), lines: [] };
      } else if (current) {
        current.lines.push(line);
      }
    }
    flushMode();
  }

  // 5) 「九、其他更新内容」中的 ▶式舆防卫战 与 ▶危局强袭战 轮换
  const parseEndgameBlock = (headerName, idKey, titleText, subtitleBase, tags) => {
    const startIdx = lines.findIndex((l) => l.replace(/^▶\s*/, '').trim() === headerName);
    if (startIdx === -1) return;
    let endIdx = lines.length;
    for (let i = startIdx + 1; i < lines.length; i++) {
      if (/^(?:▶|【)/.test(lines[i])) {
        endIdx = i;
        break;
      }
    }
    const blockLines = lines.slice(startIdx + 1, endIdx);
    const blockText = blockLines.join('\n');
    const periods = [...new Set([...blockText.matchAll(/第([一二三四五六])期/g)].map((m) => m[1]))];
    const explicitStartMatch = blockText.match(/第一期[^。\n]*?更新时间为\s*([^\n，,。]+)/);
    const explicitStart = explicitStartMatch
      ? parseDateTime(stripTimezoneAnnotations(explicitStartMatch[1]), { isEnd: false })
      : null;

    events.push(
      makeEvent({
        id: `zzz:${region}:endgame:${idKey}:${versionNumber || ann.ann_id}`,
        region,
        title: versionNumber ? `${versionNumber}${titleText}` : titleText,
        category: 'endgame',
        startTime: explicitStart || versionCtx.updateEndTime,
        endTime: versionCtx.endTime,
        isLongTerm: false,
        subtitle: periods.length > 0 ? `${subtitleBase}（共${periods.length}期）` : subtitleBase,
        description: blockLines.slice(0, 10).join('\n'),
        bannerImage,
        sourceUrl,
        sourceId: ann.ann_id,
        tags: [...tags, ...(versionNumber ? [`${versionNumber}版本`] : [])],
        timeNote: versionTimeNote || `随${versionNumber || ''}版本更新`,
        rewards: null,
      }),
    );
  };

  parseEndgameBlock('式舆防卫战', 'shiyu', '式舆防卫战「剧变节点」', '剧变节点轮换', ['式舆防卫战', '剧变节点']);
  parseEndgameBlock('危局强袭战', 'deadly-assault', '危局强袭战', '危局强袭战轮换', ['危局强袭战', '高难挑战']);

  return { version: versionCtx, events };
}

/**
 * 解析绝区零限时频段 / 卓越搭档邦布频段 / 卡池公告。
 */
function parseBannerAnnouncement(ann, region, versionCtx) {
  const events = [];
  const defaultImg = getAnnouncementImage(ann);
  const sourceUrl = getAnnouncementUrl(ann, region);
  const fallbackStart = parseDateTime(ann.start_time, { isEnd: false });
  const fallbackEnd = parseDateTime(ann.end_time, { isEnd: true });
  const decoded = decodeHtmlEntities(ann.content || '');
  const lines = htmlToLines(ann.content);
  const fullText = lines.join('\n');

  // 1) 「卓越搭档」等常驻邦布频段上新
  if (/永久加入邦布频段/.test(fullText)) {
    const bangbooMatch = fullText.match(/([SA]级邦布)\[([^\[\]]+)\]/);
    const bangbooName = bangbooMatch ? bangbooMatch[2] : '';
    events.push(
      makeEvent({
        id: `zzz:${region}:banner:${ann.ann_id}`,
        region,
        title: bangbooName ? `邦布池：「卓越搭档」${bangbooName}上新` : ann.title,
        category: 'banner',
        startTime: versionCtx?.updateEndTime || fallbackStart,
        endTime: null,
        isLongTerm: true,
        subtitle: bangbooMatch ? `${bangbooMatch[1]}「${bangbooName}」永久加入邦布频段` : '邦布频段上新',
        description: lines.slice(0, 8).join('\n'),
        bannerImage: defaultImg,
        sourceUrl,
        sourceId: ann.ann_id,
        tags: ['调频', '邦布频段', '常驻'],
        timeNote: `${versionCtx?.number ? `${versionCtx.number}版本更新后` : ''}永久加入邦布频段`,
        rewards: null,
      }),
    );
    return events;
  }

  // 2) 限时代理人与音擎调频合集（如 `3.4版本限时频段`）
  const introTimeMatch = fullText.match(/调频活动时间为[：:]\s*([^\n，,。]+)/);
  const mainRange = introTimeMatch
    ? parseTimeRange(introTimeMatch[1], versionCtx, { startTime: fallbackStart, endTime: fallbackEnd })
    : { startTime: versionCtx?.updateEndTime || fallbackStart, endTime: fallbackEnd, timeNote: null };

  const poolHeaderRe = /<p[^>]*>(?:<[^>]+>)*\s*「([^」]+)」调频活动\s*(?:<[^>]+>)*<\/p>/gi;
  const headers = [...decoded.matchAll(poolHeaderRe)];

  if (headers.length > 0) {
    for (let i = 0; i < headers.length; i++) {
      const h = headers[i];
      const poolName = stripHtmlInline(h[1]);
      const startPos = h.index;
      const nextPos = i + 1 < headers.length
        ? headers[i + 1].index
        : decoded.indexOf('【台前试镜', startPos);
      const secHtml = decoded.slice(startPos, nextPos > startPos ? nextPos : decoded.length);
      const secLines = htmlToLines(secHtml);
      const secText = secLines.join('\n');
      const secImg = extractFirstImage(secHtml) || defaultImg;

      const targetMatch = secText.match(/限定([SA]级)(代理人|音擎)\[([^\[\]]+)\]+/);
      const rank = targetMatch ? targetMatch[1] : '';
      const kind = targetMatch ? targetMatch[2] : '';
      const rawTarget = targetMatch ? targetMatch[3].trim() : '';
      // `挽昼(燎源·锋御)` -> shortName `挽昼`；`蜃炎梦火(锋御))`（官方偶有多余右括号） -> shortName `蜃炎梦火`
      const shortName = rawTarget.replace(/[（(][^）)]*[）)]*$/, '').trim();
      const channelType = kind === '音擎' ? '音擎频段' : '独家频段';

      const displayTitle = shortName
        ? `${kind === '音擎' ? '音擎池' : '角色池'}：${shortName}`
        : `「${poolName}」调频`;

      events.push(
        makeEvent({
          id: `zzz:${region}:banner:${ann.ann_id}:${normalizeTitleKey(poolName)}`,
          region,
          title: displayTitle,
          category: 'banner',
          startTime: mainRange.startTime,
          endTime: mainRange.endTime,
          isLongTerm: false,
          subtitle: `频段「${poolName}」${rawTarget ? ` · ${rank}${rawTarget}` : ''}`,
          description: [
            `频段：${poolName}（${channelType}）`,
            rawTarget ? `${rank}${kind}UP：${rawTarget}` : '',
            mainRange.timeNote ? `时间：${mainRange.timeNote}` : '',
          ].filter(Boolean).join('\n'),
          bannerImage: secImg,
          sourceUrl,
          sourceId: ann.ann_id,
          tags: ['调频', channelType, kind === '音擎' ? '音擎池' : '角色池'],
          timeNote: mainRange.timeNote,
          rewards: null,
        }),
      );
    }

    // 顺带提取底部的【台前试镜 - 试玩关卡】活动
    const trialIdx = lines.findIndex((l) => l.includes('【台前试镜'));
    if (trialIdx !== -1) {
      const trialLines = lines.slice(trialIdx + 1);
      const trialTimeLine = trialLines.find((l) => /活动时间[：:]/.test(l)) || '';
      const trialRange = parseTimeRange(
        trialTimeLine.replace(/^•?\s*活动时间[：:]\s*/, ''),
        versionCtx,
        mainRange,
      );
      events.push(
        makeEvent({
          id: `zzz:${region}:ann:${ann.ann_id}:trial`,
          region,
          title: lines[trialIdx].replace(/[【】]/g, '').replace(/\s*活动$/, '').trim(),
          category: 'event',
          startTime: trialRange.startTime,
          endTime: trialRange.endTime,
          isLongTerm: false,
          subtitle: trialLines.find((l) => /参与条件[：:]/.test(l))?.replace(/^•?\s*/, '') || '代理人试玩关卡',
          description: trialLines.join('\n'),
          bannerImage: defaultImg,
          sourceUrl,
          sourceId: ann.ann_id,
          tags: ['试玩关卡', ...(versionCtx?.number ? [`${versionCtx.number}版本`] : [])],
          timeNote: trialRange.timeNote,
          rewards: null,
        }),
      );
    }

    return events;
  }

  // 3) 兜底：单条卡池公告
  events.push(
    makeEvent({
      id: `zzz:${region}:ann:${ann.ann_id}`,
      region,
      title: ann.title,
      category: 'banner',
      startTime: versionCtx?.updateEndTime || fallbackStart,
      endTime: fallbackEnd,
      isLongTerm: isLongTermEvent(fallbackStart, fallbackEnd),
      subtitle: ann.subtitle || '调频卡池',
      description: lines.slice(0, 10).join('\n'),
      bannerImage: defaultImg,
      sourceUrl,
      sourceId: ann.ann_id,
      tags: ['调频'],
      timeNote: fallbackStart && fallbackEnd ? `${ann.start_time} ~ ${ann.end_time}` : null,
      rewards: null,
    }),
  );
  return events;
}

/**
 * 解析「丽都城募」战令公告。
 */
function parseBattlePassAnnouncement(ann, region, versionCtx) {
  const lines = htmlToLines(ann.content);
  const fullText = lines.join('\n');
  const timeIdx = lines.findIndex((l) => /^【活动时间】/.test(l));
  const timeRaw = timeIdx !== -1 && lines[timeIdx + 1] ? lines[timeIdx + 1] : '';
  const tr = parseTimeRange(timeRaw, versionCtx, {
    startTime: versionCtx?.updateEndTime || parseDateTime(ann.start_time, { isEnd: false }),
    endTime: parseDateTime(ann.end_time, { isEnd: true }),
  });

  const closeBuyMatch = fullText.match(/(\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?)(?:[（(][^）)]+[）)])?\s*将关闭本次活动中/);
  const buyNote = closeBuyMatch ? `（购买截止：${closeBuyMatch[1]}）` : '';

  return makeEvent({
    id: `zzz:${region}:ann:${ann.ann_id}`,
    region,
    title: ann.title,
    category: 'bp',
    startTime: tr.startTime,
    endTime: tr.endTime,
    isLongTerm: isLongTermEvent(tr.startTime, tr.endTime),
    subtitle: `丽都城募战令${buyNote}`,
    description: lines.slice(0, 10).join('\n'),
    bannerImage: getAnnouncementImage(ann),
    sourceUrl: getAnnouncementUrl(ann, region),
    sourceId: ann.ann_id,
    tags: ['丽都城募', '战令', ...(versionCtx?.number ? [`${versionCtx.number}版本`] : [])],
    timeNote: [tr.timeNote, buyNote].filter(Boolean).join(' '),
    rewards: extractZzzRewards(fullText),
  });
}

function normalizeShopItemTitle(rawTitle) {
  return stripHtmlInline(rawTitle)
    .replace(/^[一二三四五六七八九十]+[、.．]\s*/, '')
    .replace(/上架$/, '')
    .replace(/^【|】$/g, '')
    .replace(/时装\[([^\[\]]+)\]/, '时装「$1」')
    .trim();
}

/**
 * 解析绝区零「商城」上新公告，拆分时装、礼盒、补给与奖券，严格隔离售价与包含内容。
 */
function parseShopAnnouncement(ann, region, versionCtx) {
  const lines = htmlToLines(ann.content);
  const bannerImage = getAnnouncementImage(ann);
  const sourceUrl = getAnnouncementUrl(ann, region);
  const fallbackStart = versionCtx?.updateEndTime || parseDateTime(ann.start_time, { isEnd: false });
  const fallbackEnd = parseDateTime(ann.end_time, { isEnd: true });

  const sections = [];
  let current = null;
  for (const line of lines) {
    if (/^(?:[一二三四五六七八九十]+[、.．]\s*)?【[^【】]+】(?:上架)?$/.test(line)) {
      if (current) sections.push(current);
      current = { title: normalizeShopItemTitle(line), lines: [] };
    } else if (/^[一二三四五六七八九十]+[、.．]\s*「/.test(line)) {
      if (current) sections.push(current);
      current = null;
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) sections.push(current);

  if (sections.length === 0) {
    return [
      makeEvent({
        id: `zzz:${region}:ann:${ann.ann_id}`,
        region,
        title: ann.title,
        category: 'bp',
        startTime: fallbackStart,
        endTime: fallbackEnd,
        subtitle: '商城上新',
        description: lines.slice(0, 10).join('\n'),
        bannerImage,
        sourceUrl,
        sourceId: ann.ann_id,
        tags: ['商城上新'],
        timeNote: null,
        rewards: null,
      }),
    ];
  }

  const events = [];
  for (const sec of sections) {
    const discountLine = sec.lines.find((l) => /^•?\s*折扣时间[：:]/.test(l)) || '';
    const saleLine = sec.lines.find((l) => /^•?\s*在售时间[：:]/.test(l)) || '';
    const priceLine = sec.lines.find((l) => /^•?\s*(?:时装价格|礼包价格)[：:]/.test(l)) || '';
    const contentLine = sec.lines.find((l) => /^•?\s*礼包内容[：:]/.test(l)) || '';

    const timeRaw = discountLine
      ? discountLine.replace(/^•?\s*折扣时间[：:]\s*/, '').trim()
      : saleLine.replace(/^•?\s*在售时间[：:]\s*/, '').trim();
    const tr = parseTimeRange(timeRaw, versionCtx, {
      startTime: fallbackStart,
      endTime: discountLine ? fallbackEnd : null,
    });

    const isOutfit = /^时装/.test(sec.title);
    let rewards = null;
    if (contentLine) {
      // 礼包内容本身属于“购买后获得内容”，此处允许提取奖券/补给里的菲林底片数量
      const contentBody = contentLine.replace(/^•?\s*礼包内容[：:]\s*/, '');
      rewards = extractZzzRewards(contentBody, { allowMonochrome: /累计登录|包含/.test(contentBody) || /奖券|补给/.test(sec.title) });
    } else if (isOutfit) {
      const m = sec.title.match(/时装「([^」]+)」/);
      if (m) rewards = `时装「${m[1]}」`;
    }

    const tags = ['商城上新'];
    if (isOutfit) tags.push('时装');
    else if (/礼盒/.test(sec.title)) tags.push('礼盒');
    else if (/补给/.test(sec.title)) tags.push('补给');
    else if (/奖券/.test(sec.title)) tags.push('奖券');
    if (discountLine) tags.push('限时折扣');
    if (tr.isPermanent) tags.push('常驻');

    events.push(
      makeEvent({
        id: `zzz:${region}:shop:${ann.ann_id}:${normalizeTitleKey(sec.title)}`,
        region,
        title: sec.title,
        category: 'bp',
        startTime: tr.startTime,
        endTime: tr.endTime,
        isLongTerm: tr.isPermanent ? true : isLongTermEvent(tr.startTime, tr.endTime),
        subtitle: priceLine ? priceLine.replace(/^•?\s*(?:时装价格|礼包价格)[：:]\s*/, '') : (discountLine ? '限时折扣' : '商城上新'),
        description: sec.lines.slice(0, 8).join('\n'),
        bannerImage,
        sourceUrl,
        sourceId: ann.ann_id,
        tags,
        timeNote: discountLine ? `折扣时间：${tr.timeNote}` : tr.timeNote,
        rewards,
      }),
    );
  }
  return events;
}

/**
 * 解析其余绝区零公告（独立活动、点映返礼、前瞻直播、战绩更新、主线剧情、社区工具等）。
 */
function parseGenericAnnouncement(ann, region, versionCtx) {
  const lines = htmlToLines(ann.content);
  const fullText = lines.join('\n');
  const title = ann.title;

  const bannerImage = getAnnouncementImage(ann);
  const annLinks = getAnnouncementLinks(ann);
  const sourceUrl = getAnnouncementUrl(ann, region, annLinks);
  const tags = [];

  let category = 'event';
  let rewardsOverride;
  let forceLongTerm;
  let startTime = parseDateTime(ann.start_time, { isEnd: false });
  let endTime = parseDateTime(ann.end_time, { isEnd: true });
  let timeNote = null;

  if (isIssueRefundNotice(title)) {
    category = 'other';
    tags.push('问题说明');
    rewardsOverride = null;
  } else if (/点映返礼/.test(title)) {
    category = 'bp';
    tags.push('累充返利');
    // 仅从最后一段【活动奖励】提取档位奖励，绝不把【纪念票根换算规则说明】中的菲林底片充值面额当成奖励
    const lastRewardIdx = lines.map((l, i) => (/^【活动奖励】/.test(l) ? i : -1)).filter((i) => i !== -1).pop();
    if (lastRewardIdx !== undefined) {
      const rewardSection = lines.slice(lastRewardIdx + 1).join('\n');
      rewardsOverride = extractZzzRewards(rewardSection);
    } else {
      rewardsOverride = null;
    }
  } else if (/前瞻特别节目/.test(title)) {
    category = 'community';
    tags.push('前瞻直播');
    const verMatch = title.match(/(\d+\.\d+)\s*版本/);
    if (verMatch) tags.push(`${verMatch[1]}版本`);
    const liveStart = parseMonthDayTime(fullText, startTime);
    if (liveStart) {
      startTime = liveStart;
      // 前瞻为定时直播开播节点，不编造结束时长，也不使用可能早于开播的海外列表 end_time
      endTime = null;
      forceLongTerm = false;
      const noteMatch = fullText.match(/(\d{1,2}月\d{1,2}日\s*\d{1,2}:\d{2}(?:\s*[（(]UTC\+8[）)])?)/);
      timeNote = noteMatch ? `${noteMatch[1]} 开播` : '前瞻特别节目直播';
    }
    rewardsOverride = /限定兑换码/.test(fullText) ? '直播限定兑换码' : null;
  } else if (
    ann.tag_label === '社群公告' ||
    /战绩更新|激励计划|征集|征稿|官方社媒|专属工具|认证分部|有奖问卷/.test(title)
  ) {
    category = 'community';
    if (/战绩更新/.test(title)) tags.push('战绩工具');
    if (/激励计划/.test(title)) tags.push('创作者激励');
    if (/征集|征稿/.test(title)) tags.push('社区征集');
    if (/官方社媒|认证分部/.test(title)) tags.push('官方社媒');
    if (/专属工具/.test(title)) tags.push('社区工具');
  } else if (/式舆防卫战|危局强袭战|零号空洞/.test(title)) {
    category = 'endgame';
    tags.push('高难挑战');
  } else if (/从天降|签到|回归丽都|全新放送|惊喜派送|星途赴约|特别访客/.test(title)) {
    category = 'login';
    tags.push('签到福利');
  } else if (/丽都城募|时装|礼包|商城|商店/.test(title)) {
    category = 'bp';
    tags.push('商城/城募');
  } else if (/新剧情|主线第/.test(title)) {
    category = 'other';
    tags.push('主线剧情', '常驻内容');
  } else {
    category = 'event';
    tags.push('限时活动');
  }

  // 从正文提取【活动时间】或【开放时间】，覆盖海外服可能带时区偏移的列表时间
  const timeIdx = lines.findIndex((l) => /^【(?:活动时间|开放时间)】/.test(l));
  if (timeIdx !== -1 && lines[timeIdx + 1]) {
    const tr = parseTimeRange(lines[timeIdx + 1], versionCtx, { startTime, endTime });
    if (tr.startTime) startTime = tr.startTime;
    if (tr.isPermanent) {
      endTime = null;
      forceLongTerm = true;
    } else if (tr.endTime) {
      endTime = tr.endTime;
    }
    timeNote = tr.timeNote;
  } else if (/永久开放/.test(fullText.slice(0, 300))) {
    endTime = null;
    forceLongTerm = true;
    timeNote = timeNote || '永久开放';
  }

  if (/联动/.test(fullText) && !tags.includes('联动')) tags.push('联动');

  const rewards = rewardsOverride !== undefined
    ? rewardsOverride
    : extractZzzRewards(fullText);

  return makeEvent({
    id: `zzz:${region}:ann:${ann.ann_id}`,
    region,
    title,
    category,
    startTime,
    endTime,
    isLongTerm: forceLongTerm,
    subtitle: ann.subtitle && ann.subtitle !== title ? ann.subtitle : (tags[0] || ''),
    description: lines.slice(0, 10).join('\n'),
    bannerImage,
    sourceUrl,
    sourceId: ann.ann_id,
    links: annLinks,
    tags,
    timeNote,
    rewards,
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
 * 合并重复事件（如版本公告「七、全新活动」中的条目与独立公告去重合并），保留更丰富的封面、链接与奖励。
 */
function deduplicateEvents(events) {
  const result = [];
  const keyToIdx = new Map();

  for (const ev of events) {
    const normTitle = normalizeTitleKey(ev.title);
    const key = `${ev.category}:${normTitle}`;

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
    const preferNext =
      (prev.category === 'community' && ev.category !== 'community') ||
      (!prev.endTime && Boolean(ev.endTime)) ||
      (prev.id.includes(':event:') && ev.id.includes(':ann:'));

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
 * 解析绝区零官方公告数据为统一的 GameEvent 列表。
 * @param {{ listData: object, contentData: object, region?: 'cn'|'global' }} input
 * @returns {{ events: object[], version: object|null, warnings: string[] }}
 */
export function parseZzzAnnouncements({ listData, contentData, region = 'cn' }) {
  const safeRegion = region === 'global' ? 'global' : 'cn';
  const warnings = [];

  if (!listData?.data && !contentData?.data) {
    warnings.push('公告数据为空，未能解析出任何活动');
    return { events: [], version: null, warnings };
  }

  const merged = mergeAnnouncements(listData, contentData);
  const usable = merged.filter((ann) => !isNoiseTitle(ann.title));

  // 先定位版本更新公告以建立“X.X版本更新后”时间锚点
  const versionAnn = usable.find((ann) => /\d+\.\d+\s*版本[「《][^」》]+[」》]\s*更新公告/.test(ann.title));
  let version = null;
  const rawEvents = [];

  if (versionAnn) {
    const parsedVersion = parseVersionAnnouncement(versionAnn, safeRegion);
    version = parsedVersion.version;
    rawEvents.push(...parsedVersion.events);
  } else {
    warnings.push('未找到绝区零版本更新公告，相对时间（如“版本更新后”）将回退为公告发布时间');
  }

  for (const ann of usable) {
    if (versionAnn && ann.ann_id === versionAnn.ann_id) continue;
    const title = ann.title;

    if (isIssueRefundNotice(title)) {
      rawEvents.push(parseGenericAnnouncement(ann, safeRegion, version));
    } else if (ann.tag_label === '卡池公告' || /限时频段|卓越搭档|调频活动/.test(title)) {
      rawEvents.push(...parseBannerAnnouncement(ann, safeRegion, version));
    } else if (/丽都城募/.test(title)) {
      rawEvents.push(parseBattlePassAnnouncement(ann, safeRegion, version));
    } else if (/「商城」上新|商店上新|商城上新/.test(title)) {
      rawEvents.push(...parseShopAnnouncement(ann, safeRegion, version));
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
