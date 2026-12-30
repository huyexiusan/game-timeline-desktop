/**
 * 明日方舟：终末地 (Arknights: Endfield) 官方公告智能解析器。
 * 解析 game-hub bulletin/v2/aggregate 返回的 data.list，
 * 提取版本周期、更新维护补偿、寻访/申领卡池（含角色池/武器池拆分）、
 * 限时活动、签到/答谢、战争回响/影拓丰碑、协议通行证/组合包、社区网页与有奖问卷。
 */
import { isLongTermEvent, normalizeCategory } from '../../schema.mjs';

const TIMEZONE_OFFSET = '+08:00';

const NOISE_PATTERNS = [
  /公平运营声明/,
  /未成年人\s*成长护航指引/,
  /集成工业系统及蓝图功能使用声明/,
  /集成工业\s*使用说明/,
  /风险提示/,
  /账号安全提醒/,
  /更新修复说明/,
  /已知问题说明/,
  /功能使用说明/,
  /智能推荐\s*功能上线/,
  /游戏工具指南/,
  /官方充值网站/,
];

// 仅剥离真正以 emoji 形式呈现的字符，保留 ★ ※ ◆ ■ ▼ · © ® ™ 等排版符号
const EMOJI_RE = /(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)(?:\u200D(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F?))*/gu;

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

export function stripEmoji(input) {
  if (!input || typeof input !== 'string') return '';
  return input.replace(EMOJI_RE, '').replace(/[ \t]{2,}/g, ' ').trim();
}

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

export function stripHtmlInline(input) {
  if (!input || typeof input !== 'string') return '';
  return stripEmoji(
    decodeHtmlEntities(input)
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, '')
      .replace(/\\n|\r?\n/g, ' ')
      .replace(/\s+/g, ' ')
      // 清除换行替换后残留在中文与中文/全角标点之间的多余空格（保留英文单词间空格）
      .replace(/([\u3000-\u9fff\uff00-\uffef“”‘’「」『』【】《》])\s+([\u3000-\u9fff\uff00-\uffef“”‘’「」『』【】《》])/g, '$1$2')
      .replace(/([\u3000-\u9fff\uff00-\uffef“”‘’「」『』【】《》])\s+([\u3000-\u9fff\uff00-\uffef“”‘’「」『』【】《》])/g, '$1$2')
      .trim(),
  );
}

export function htmlToText(html) {
  if (!html || typeof html !== 'string') return '';
  const decoded = decodeHtmlEntities(html);
  return stripEmoji(
    decoded
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|li|h[1-6]|div|tr|summary|details|section)>/gi, '\n')
      .replace(/<\/(td|th)>/gi, ' | ')
      .replace(/<[^>]+>/g, '')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t\f\v]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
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

function unixSecondsToOffsetIso(unixSec) {
  const n = Number(unixSec);
  if (!Number.isFinite(n) || n <= 0) return null;
  const shifted = new Date(n * 1000 + 8 * 3600 * 1000);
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
  const text = stripHtmlInline(raw);
  if (!text) return null;

  const m = text.match(/(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?(?:[ T]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  if (h === undefined) {
    return isEnd ? toOffsetIso(y, mo, d, 23, 59, 59) : toOffsetIso(y, mo, d, 0, 0, 0);
  }
  return toOffsetIso(y, mo, d, h, mi, s ?? 0);
}

function normalizeDisplayTitle(rawTitle) {
  return stripHtmlInline(rawTitle || '').replace(/^·\s*/, '');
}

function isNoiseItem(item) {
  const title = normalizeDisplayTitle(item?.title);
  const header = normalizeDisplayTitle(item?.header);
  if (!title && !header) return true;
  const combined = `${title} ${header}`;
  return NOISE_PATTERNS.some((re) => re.test(combined));
}

function extractAllImages(html) {
  if (!html || typeof html !== 'string') return [];
  const decoded = decodeHtmlEntities(html);
  const out = [];
  const seen = new Set();
  for (const m of decoded.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)) {
    const url = m[1].trim();
    if (/^https?:\/\//i.test(url) && !seen.has(url)) {
      seen.add(url);
      out.push(url);
    }
  }
  return out;
}

function isValidExternalLink(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  if (/\.(?:png|jpe?g|webp|gif|svg)(?:\?|$)/i.test(trimmed)) return false;
  return true;
}

/**
 * 解包森空岛/Skport 深度跳转链接并清理 {u8_token}/{server} 占位参数。
 */
export function unwrapExternalUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let current = decodeHtmlEntities(rawUrl).trim();

  for (let pass = 0; pass < 4; pass++) {
    let parsed;
    try {
      parsed = new URL(current);
    } catch {
      break;
    }

    const redirectUrl = parsed.searchParams.get('redirectUrl');
    if (redirectUrl && /^https?:\/\//i.test(redirectUrl)) {
      current = redirectUrl;
      continue;
    }

    const schema = parsed.searchParams.get('schema');
    if (!schema) break;

    const urlParamMatch = schema.match(/[?&]url=([^&]+)/i);
    if (urlParamMatch) {
      let inner = urlParamMatch[1];
      try {
        inner = decodeURIComponent(inner);
      } catch {
        // 保持原值
      }
      if (/^https?:\/\//i.test(inner)) {
        current = inner;
        continue;
      }
    }
    break;
  }

  if (!isValidExternalLink(current)) return null;

  try {
    const parsed = new URL(current);
    for (const [key, val] of [...parsed.searchParams.entries()]) {
      if (/^\{[^}]+\}$/.test(val) || key === 'u8_token') {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return current;
  }
}

function inferLinkLabel(url, anchorText = '') {
  const cleanText = stripHtmlInline(anchorText || '');
  const isGeneric =
    !cleanText ||
    /^(?:>>\s*)?(?:点击前往|点击查看|点击跳转|点击填写|前往|查看详情|详情|链接)/.test(cleanText);

  if (!isGeneric && cleanText.length <= 12) return cleanText;

  let host = '';
  let path = '';
  try {
    const parsed = new URL(url);
    host = parsed.hostname.toLowerCase();
    path = parsed.pathname.toLowerCase();
  } catch {
    return cleanText.slice(0, 16) || '相关链接';
  }

  if (host.includes('bilibili.com')) return 'B站';
  if (host.includes('xiaohongshu.com')) return '小红书';
  if (host.includes('weibo.com')) return '微博';
  if (host.includes('taptap.')) return 'TapTap';
  if (host.includes('discord.gg') || host.includes('discord.com')) return 'Discord';
  if (host.includes('skland.com')) return '森空岛';
  if (host.includes('skport.com')) return 'SKPORT';
  if (host.includes('store.gryphline.com')) return '周边商店';
  if (host.includes('topup.gryphline.com')) return '官方充值';
  if (path.includes('version_briefing')) return '版本导览页';
  if (path.includes('campus-auth')) return '高校认证页';
  if (path.includes('social-media')) return '社媒汇总页';
  if (path.includes('whatsapp-bind')) return 'WhatsApp绑定';
  if (path.includes('discord-binding')) return 'Discord绑定';
  if (host.includes('endfield.hypergryph.com') || host.includes('endfield.gryphline.com')) return '官方活动页';
  return cleanText ? cleanText.slice(0, 16) : host.replace(/^www\./, '');
}

export function extractLinks(html, extraLink = null) {
  const seen = new Set();
  const out = [];

  const push = (rawUrl, rawLabel = '') => {
    const url = unwrapExternalUrl(rawUrl);
    if (!url || seen.has(url)) return;
    seen.add(url);
    out.push({ label: inferLinkLabel(url, rawLabel), url });
  };

  if (extraLink) push(extraLink);

  if (html && typeof html === 'string') {
    const decoded = decodeHtmlEntities(html);
    for (const am of decoded.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const attrs = am[1] || '';
      const text = (am[2] || '').replace(/<[^>]+>/g, '').trim();
      const hrefMatch = attrs.match(/href\s*=\s*["'](https?:\/\/[^"']+)["']/i);
      if (hrefMatch) push(hrefMatch[1], text);
    }
  }

  return out.slice(0, 8);
}

function getAnnouncementImages(item) {
  const htmlImgs = extractAllImages(item?.data?.html);
  const out = [];
  if (item?.data?.url && /^https?:\/\//i.test(item.data.url)) {
    out.push(item.data.url.trim());
  }
  for (const u of htmlImgs) {
    if (!out.includes(u)) out.push(u);
  }
  return out;
}

function getFallbackSourceUrl(region) {
  return region === 'global'
    ? 'https://endfield.gryphline.com/'
    : 'https://endfield.hypergryph.com/';
}

function getAnnouncementLinks(item) {
  const rawJumpUrl = item?.jumpButton?.url || item?.jumpButton?.link || null;
  const links = extractLinks(item?.data?.html, item?.data?.link || rawJumpUrl);
  if (rawJumpUrl && !links.some((l) => l.url === unwrapExternalUrl(rawJumpUrl))) {
    const url = unwrapExternalUrl(rawJumpUrl);
    if (url) links.push({ label: inferLinkLabel(url, item.jumpButton?.text || ''), url });
  }
  return links.slice(0, 8);
}

/**
 * 解析终末地时间表达式，支持：
 * - “2026/12/31 12:00（服务器时间） - 版本更新维护前”
 * - “2026/12/31 04:00 - 2027/01/07 04:00（服务器时间）”
 * - “「穿越甚大蘑境与你相逢」版本更新后 - 2026/12/23 11:59”
 * - “「穿越甚大蘑境与你相逢」版本期间”
 * 绝不编造未知结束日期。
 */
function parseTimeExpression(raw, versionCtx = null, fallback = null) {
  const cleaned = stripHtmlInline(raw || '');
  if (!cleaned) {
    return {
      startTime: fallback?.startTime || null,
      endTime: fallback?.endTime || null,
      timeNote: null,
      isPermanent: false,
      isVersionBound: false,
    };
  }

  // 常驻开放 / 公测开启后
  if (/常驻开放|长期有效|永久开放|公测开启后|长期可浏览/.test(cleaned)) {
    const startTime =
      parseDateTime(cleaned, { isEnd: false }) ||
      fallback?.startTime ||
      null;
    return {
      startTime,
      endTime: null,
      timeNote: cleaned,
      isPermanent: true,
      isVersionBound: false,
    };
  }

  // 「XX」版本期间
  if (/版本期间$/.test(cleaned)) {
    return {
      startTime: versionCtx?.updateEndTime || versionCtx?.startTime || fallback?.startTime || null,
      endTime: versionCtx?.endTime || null,
      timeNote: cleaned,
      isPermanent: false,
      isVersionBound: true,
    };
  }

  // 切分起止时间（避免切断 YYYY-MM-DD 中的连字符）
  const parts = cleaned.split(/\s*(?:[-–—~～]|至)\s+/);
  if (parts.length >= 2) {
    const leftRaw = parts[0].trim();
    const rightRaw = parts.slice(1).join(' - ').trim();

    let startTime = parseDateTime(leftRaw, { isEnd: false });
    if (/更新维护后|版本更新后/.test(leftRaw) && versionCtx?.updateEndTime) {
      const hasClockTime = /\d{1,2}:\d{2}/.test(leftRaw);
      const sameDay = !startTime || startTime.slice(0, 10) === versionCtx.updateEndTime.slice(0, 10);
      if (!hasClockTime && sameDay) {
        startTime = versionCtx.updateEndTime;
      }
    }
    if (!startTime) startTime = fallback?.startTime || null;

    const isRightVersionEnd = /版本更新维护前|下次版本更新维护前|版本结束前/.test(rightRaw);
    const endTime = parseDateTime(rightRaw, { isEnd: true }) || (isRightVersionEnd ? (versionCtx?.endTime || null) : null);

    return {
      startTime,
      endTime,
      timeNote: isRightVersionEnd && !endTime ? `${leftRaw.replace(/（服务器时间）|\(服务器时间\)/g, '').trim()} - 至版本更新维护前` : cleaned,
      isPermanent: false,
      isVersionBound: isRightVersionEnd,
    };
  }

  // 仅写出「至版本更新维护前」
  if (/版本更新维护前|下次版本更新维护前|版本结束前/.test(cleaned)) {
    return {
      startTime: fallback?.startTime || versionCtx?.updateEndTime || null,
      endTime: versionCtx?.endTime || null,
      timeNote: versionCtx?.endTime ? cleaned : '至版本更新维护前',
      isPermanent: false,
      isVersionBound: true,
    };
  }

  // 单点日期（例如问卷发放时间 / 密境行者开放时间）
  const singleStart = parseDateTime(cleaned, { isEnd: false });
  if (singleStart) {
    return {
      startTime: singleStart,
      endTime: fallback?.endTime || null,
      timeNote: cleaned,
      isPermanent: false,
      isVersionBound: false,
    };
  }

  return {
    startTime: fallback?.startTime || null,
    endTime: fallback?.endTime || null,
    timeNote: cleaned,
    isPermanent: false,
    isVersionBound: false,
  };
}

/**
 * 从活动正文中选取时间行（在国际服双区公告中优先取 Asia / UTC+8 时间）。
 */
function pickTimeSectionText(lines, sectionHeaderRe) {
  const idx = lines.findIndex((l) => sectionHeaderRe.test(l));
  if (idx === -1) return '';
  const block = [];
  for (let i = idx + 1; i < Math.min(lines.length, idx + 8); i++) {
    const l = lines[i];
    if (/^▼\/\//.test(l) || /^※/.test(l)) break;
    block.push(l);
  }
  if (block.length === 0) return '';

  // 若包含 Asia服务器：... 则取 Asia 时间行（或其下一行）
  const asiaIdx = block.findIndex((l) => /^Asia服务器[：:]/i.test(l));
  if (asiaIdx !== -1) {
    const sameLine = block[asiaIdx].replace(/^Asia服务器[：:]\s*/i, '').trim();
    if (sameLine) return sameLine;
    if (block[asiaIdx + 1]) return block[asiaIdx + 1];
  }

  // 过滤掉提速/子玩法时间行，仅取首条有效区间
  const firstMain = block.find((l) => /\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}|版本期间|版本更新后|公测开启后/.test(l) && !/建设提速|开放时间[：:]/.test(l));
  return firstMain ? firstMain.replace(/^·\s*/, '') : block[0].replace(/^·\s*/, '');
}

const KNOWN_REWARD_ITEM_RE =
  /^(?:嵌晶玉|基础寻访凭证|特许寻访凭证|漫野探奇寻访凭证|衍质源石|应急理智加强剂|理智消耗许可|武库配额|折金票|存续的痕迹|高阶培养自选箱[ⅠⅡⅢIV]*|高级认知载体|初级认知载体|武器检查套组|协议棱柱组?|起源锻造液[·•][^\s】]+|兑换惊喜箱|循环惊喜箱|协议化武器原型|武器补给[·•][^\s】]+|补充武库箱[·•][^\s】]+|武库防具箱|培养素材|萝卜大钞|.+的信物)$/;

/**
 * 诚实提取终末地奖励文本（排除价格行与解锁消耗句，绝不把价格或功能按钮误判为奖励）。
 */
export function extractRewards(text) {
  if (!text || typeof text !== 'string') return null;

  const safeLines = text
    .split('\n')
    .map((l) => stripEmoji(l.trim()))
    .filter(Boolean)
    .filter((l) => !/(?:组合包价格|限时售价|特惠价格|协议价格|恢复原价|原价|\d+\s*元)/.test(l))
    .filter((l) => !/^此外[，,]特别答谢/.test(l))
    .map((l) =>
      l
        .replace(/使用【[^】]+】解锁/g, '')
        .replace(/通过消耗【[^】]+】解锁/g, '')
        .replace(/消耗【[^】]+】可在[^兑]+兑换/g, '可兑换'),
    );

  const safeText = safeLines.join('\n');
  const found = [];

  const pushUnique = (val) => {
    const clean = stripEmoji(String(val || '').trim());
    if (!clean) return;
    // 若已有同名不带数量项，用带数量项替换
    const baseName = clean.replace(/×\d+$/, '');
    const existingIdx = found.findIndex((x) => x.replace(/×\d+$/, '') === baseName);
    if (existingIdx !== -1) {
      if (/×\d+$/.test(clean) && !/×\d+$/.test(found[existingIdx])) {
        found[existingIdx] = clean;
      }
      return;
    }
    found.push(clean);
  };

  // 1) 干员/武器奖励（如 新5星干员【米米诺】、5星武器【明日之星（手铳）】×6）
  const matchedEntityNames = new Set();
  for (const m of safeText.matchAll(/([456]星)(干员|武器)【([^】]+)】(×\d+)?/g)) {
    const [, rarity, kind, name, qty] = m;
    matchedEntityNames.add(name.trim());
    pushUnique(`${rarity}${kind}「${name}」${qty || ''}`);
  }

  // 2) 【道具名】×数量 或 已知道具/外观【道具名】
  for (const m of safeText.matchAll(/【([^】]+)】(×\d+)?/g)) {
    const rawName = m[1].trim();
    const qty = m[2] || '';
    if (!rawName || matchedEntityNames.has(rawName)) continue;

    if (KNOWN_REWARD_ITEM_RE.test(rawName)) {
      pushUnique(`${rawName}${qty}`);
      continue;
    }
    if (/^(?:名片|头像框|头像|滤镜|贴纸)[·•]/.test(rawName)) {
      pushUnique(`${rawName}${qty}`);
      continue;
    }
    if (qty && !/信物|奖|Award|TGA|App Store|Google Play|PlayStation/i.test(rawName)) {
      pushUnique(`${rawName}${qty}`);
    }
  }

  // 3) 无方括号的常见数值奖励（如 标题中的 "领嵌晶玉×2000"）
  for (const m of safeText.matchAll(/(?:嵌晶玉|基础寻访凭证|特许寻访凭证|衍质源石|应急理智加强剂|理智消耗许可|武库配额|折金票)\s*[×x*]\s*\d+/gi)) {
    pushUnique(m[0].replace(/\s*[x*]\s*/i, '×').replace(/\s+/g, ''));
  }

  return found.length > 0 ? found.slice(0, 8).join('、') : null;
}

function mergeRewards(a, b) {
  if (!a && !b) return null;
  if (!a) return b;
  if (!b) return a;
  const parts = [...a.split('、'), ...b.split('、')].map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const p of parts) {
    const base = p.replace(/×\d+$/, '');
    const idx = out.findIndex((x) => x.replace(/×\d+$/, '') === base);
    if (idx === -1) {
      out.push(p);
    } else if (/×\d+$/.test(p) && !/×\d+$/.test(out[idx])) {
      out[idx] = p;
    } else if (/×(\d+)$/.test(p) && /×(\d+)$/.test(out[idx])) {
      const nNew = Number(p.match(/×(\d+)$/)[1]);
      const nOld = Number(out[idx].match(/×(\d+)$/)[1]);
      if (nNew > nOld) out[idx] = p;
    }
  }
  return out.slice(0, 8).join('、') || null;
}

function normalizeTitleKey(title) {
  return stripHtmlInline(title || '')
    .toLowerCase()
    .replace(/[「」『』《》【】\[\]()（）"'“”‘’•·:：!！?？,，、\s\-–—~～#]/g, '')
    .replace(/(?:活动说明|趣味活动说明|挑战活动说明|建设活动说明|叙事活动说明|赠礼活动|馈赠活动|限时签到活动说明|限时活动说明|空间组更新说明|赛季更新说明|说明|公告|开放|现已上线|活动开启|上线)$/g, '')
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
    gameId: 'endfield',
    region,
    title: stripEmoji(String(title || '').trim()),
    category: normalizeCategory(category),
    startTime: safeStart,
    endTime: safeEnd,
    isLongTerm: computedLongTerm,
    isManual: false,
    subtitle: stripEmoji(String(subtitle || '').trim()),
    description: stripEmoji(String(description || '').trim()),
    bannerImage: bannerImage || null,
    sourceUrl: sourceUrl || (safeLinks[0]?.url ?? null),
    sourceId: sourceId != null ? String(sourceId) : null,
    tags: [...new Set(tags.map((t) => stripEmoji(String(t).trim())).filter(Boolean))],
    timeNote: timeNote ? stripEmoji(String(timeNote).trim()) : null,
    rewards: rewards ? stripEmoji(String(rewards).trim()) : null,
  };
  if (safeLinks.length > 0) {
    ev.links = safeLinks;
  }
  return ev;
}

/**
 * 提取版本公告中的章节行范围。
 */
function sliceSubSection(lines, startRe, stopRe) {
  const idx = lines.findIndex((l) => startRe.test(l));
  if (idx === -1) return [];
  let end = lines.length;
  for (let i = idx + 1; i < lines.length; i++) {
    if (stopRe.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(idx + 1, end);
}

/**
 * 解析「版本更新说明」公告（提取版本窗口、维护补偿、卡池、版本活动、高难赛季）。
 */
function parseVersionAnnouncement(item, region) {
  const lines = htmlToLines(item.data?.html || '');
  const fullText = lines.join('\n');
  const headerTitle = normalizeDisplayTitle(item.header) || normalizeDisplayTitle(item.title);
  const nameMatch = headerTitle.match(/「([^」]+)」/) || fullText.match(/全新版本「([^」]+)」/);
  const numMatch = headerTitle.match(/(?:[vV]|版本\s*)(\d+\.\d+)/) || headerTitle.match(/(\d+\.\d+)\s*版本/);

  const versionNumber = numMatch ? numMatch[1] : null;
  const versionName = nameMatch ? nameMatch[1].trim() : '';

  // 提取维护时间（OS 优先取 Asia 服务器）
  let updateStartTime = null;
  let updateEndTime = null;
  let maintRaw = '';
  const maintIdx = lines.findIndex((l) => /^■\s*更新维护时间/.test(l));
  if (maintIdx !== -1) {
    const maintLines = lines.slice(maintIdx + 1, maintIdx + 5);
    const asiaLine = maintLines.find((l) => /^Asia服务器[：:]/i.test(l));
    maintRaw = asiaLine
      ? asiaLine.replace(/^Asia服务器[：:]\s*/i, '').trim()
      : (maintLines.find((l) => /\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}/.test(l)) || '');
    const parts = maintRaw.split(/\s*[-–—~～]\s*/);
    if (parts.length >= 2) {
      updateStartTime = parseDateTime(parts[0], { isEnd: false });
      updateEndTime = parseDateTime(parts[1], { isEnd: false });
    } else if (maintRaw) {
      updateStartTime = parseDateTime(maintRaw, { isEnd: false });
    }
  }

  const fallbackStart = unixSecondsToOffsetIso(item.startAt);
  const versionCtx = {
    number: versionNumber,
    name: versionName,
    title: headerTitle,
    startTime: updateEndTime || updateStartTime || fallbackStart,
    endTime: null, // 终末地版本更新公告不给出具体结束日期，严禁编造
    updateStartTime,
    updateEndTime: updateEndTime || updateStartTime || fallbackStart,
  };

  const imgs = getAnnouncementImages(item);
  const bannerImage = imgs[0] || null;
  const links = getAnnouncementLinks(item);
  const sourceUrl = links[0]?.url || getFallbackSourceUrl(region);
  const events = [];

  // 1) 版本周期主事件
  const versionTags = ['版本更新'];
  if (versionNumber) versionTags.push(`${versionNumber}版本`);
  events.push(
    makeEvent({
      id: `endfield:${region}:version:${versionNumber || item.cid}`,
      region,
      title: versionNumber
        ? `${versionNumber}版本「${versionName}」`
        : (versionName ? `版本「${versionName}」` : headerTitle),
      category: 'version',
      startTime: versionCtx.startTime,
      endTime: null,
      isLongTerm: false,
      subtitle: updateStartTime && updateEndTime
        ? `停服维护：${updateStartTime.slice(5, 16).replace('T', ' ')} - ${updateEndTime.slice(11, 16)}`
        : '版本更新周期',
      description: lines.slice(0, 6).join('\n'),
      bannerImage,
      sourceUrl,
      sourceId: item.cid,
      links,
      tags: versionTags,
      timeNote: maintRaw ? `${maintRaw}；至下次版本更新维护前` : '至下次版本更新维护前',
      rewards: null,
    }),
  );

  // 2) 更新维护及问题修复补偿
  const compLines = sliceSubSection(lines, /^■\s*更新维护及问题修复补偿说明/, /^■|^▼\/\//);
  if (compLines.length > 0) {
    let totalJade = 0;
    for (const cl of compLines) {
      const m = cl.match(/(?:更新维护|问题修复)补偿内容[：:].*?嵌晶玉】?[×x*]\s*(\d+)/i);
      if (m) totalJade += Number(m[1]);
    }
    const compRewards = totalJade > 0 ? `嵌晶玉×${totalJade}` : extractRewards(compLines.join('\n'));
    const compTimeLine = compLines.find((l) => /发放时间/.test(l))?.replace(/^·\s*发放时间[：:]\s*/, '') || '';
    const tr = parseTimeExpression(compTimeLine, versionCtx, { startTime: versionCtx.updateEndTime, endTime: null });
    if (compRewards) {
      events.push(
        makeEvent({
          id: `endfield:${region}:comp:${item.cid}`,
          region,
          title: `${versionName ? `「${versionName}」` : ''}更新维护及修复补偿`,
          category: 'login',
          startTime: tr.startTime,
          endTime: tr.endTime,
          isLongTerm: false,
          subtitle: `邮件领取：${compRewards}`,
          description: compLines.join('\n'),
          bannerImage,
          sourceUrl,
          sourceId: item.cid,
          tags: ['补偿', '邮件领取'],
          timeNote: tr.timeNote || '至下次版本更新维护前',
          rewards: compRewards,
        }),
      );
    }
  }

  // 3) ■ 全新寻访及申领
  const bannerLines = sliceSubSection(lines, /^■\s*全新寻访及申领/, /^■|^▼\/\//);
  const bannerBlocks = splitNumberedBlocks(bannerLines);
  for (const blk of bannerBlocks) {
    const blkText = blk.lines.join('\n');
    const poolMatch = blk.title.match(/「([^」]+)」(特许寻访|重构寻访\d*|重构申领\d*|申领)/);
    const poolName = poolMatch ? poolMatch[1] : blk.title;
    const isWeapon = /申领/.test(blk.title);
    const upMatch = isWeapon
      ? blkText.match(/概率提升的6星武器为【([^】]+)】/)
      : blkText.match(/6星干员【([^】]+)】获取概率提升/);
    const upTarget = upMatch ? upMatch[1].replace(/（[^）]*）/, '').trim() : '';
    const timeLine = blk.lines.find((l) => /开放时间[：:]/.test(l))?.replace(/^·\s*开放时间[：:]\s*/, '') || '';
    const tr = parseTimeExpression(timeLine, versionCtx, { startTime: versionCtx.updateEndTime, endTime: null });
    const displayTitle = upTarget
      ? `${isWeapon ? '武器池' : '角色池'}：${upTarget}`
      : blk.title;
    const tags = ['寻访申领', isWeapon ? '武器池' : '角色池'];
    if (/重构/.test(blk.title)) tags.push('重构');
    if (/特许/.test(blk.title)) tags.push('特许寻访');

    events.push(
      makeEvent({
        id: `endfield:${region}:banner:ver:${normalizeTitleKey(poolName)}`,
        region,
        title: displayTitle,
        category: 'banner',
        startTime: tr.startTime,
        endTime: tr.endTime,
        isLongTerm: false,
        subtitle: `卡池「${poolName}」${upTarget ? ` · 6★${upTarget}` : ''}`,
        description: blk.lines.join('\n'),
        bannerImage,
        sourceUrl,
        sourceId: item.cid,
        tags,
        timeNote: tr.timeNote,
        rewards: null,
      }),
    );
  }

  // 4) ■ 全新活动
  const actLines = sliceSubSection(lines, /^■\s*全新活动/, /^■|^▼\/\//);
  const actBlocks = splitNumberedBlocks(actLines);
  for (const blk of actBlocks) {
    const cleanTitle = blk.title.replace(/^「([^」]+)」.*/, '$1').trim() || blk.title;
    const blkText = blk.lines.join('\n');
    const rewards = extractRewards(blkText);
    const isLogin = /签到|报到|赠礼|理智补给|答谢/.test(blk.title);
    const tags = [isLogin ? '签到福利' : '版本活动'];

    // 提取全部时间区间（兼容「理智补给」的多段区间）
    const ranges = extractActivityRanges(blk.lines, versionCtx);
    if (ranges.length > 1) {
      ranges.forEach((tr, idx) => {
        events.push(
          makeEvent({
            id: `endfield:${region}:ver-event:${normalizeTitleKey(cleanTitle)}:${idx + 1}`,
            region,
            title: cleanTitle,
            category: isLogin ? 'login' : 'event',
            startTime: tr.startTime,
            endTime: tr.endTime,
            isLongTerm: false,
            subtitle: `${blk.title}（第${idx + 1}期）`,
            description: blk.lines.join('\n'),
            bannerImage,
            sourceUrl,
            sourceId: item.cid,
            tags,
            timeNote: tr.timeNote,
            rewards,
          }),
        );
      });
    } else {
      const tr = ranges[0] || parseTimeExpression('', versionCtx, { startTime: versionCtx.updateEndTime, endTime: null });
      events.push(
        makeEvent({
          id: `endfield:${region}:ver-event:${normalizeTitleKey(cleanTitle)}`,
          region,
          title: cleanTitle,
          category: isLogin ? 'login' : 'event',
          startTime: tr.startTime,
          endTime: tr.endTime,
          isLongTerm: false,
          subtitle: blk.title,
          description: blk.lines.join('\n'),
          bannerImage,
          sourceUrl,
          sourceId: item.cid,
          tags,
          timeNote: tr.timeNote,
          rewards,
        }),
      );
    }
  }

  // 5) ■ 活动及玩法更新（战争回响赛季 / 影拓丰碑 / 密境行者）
  const modeLines = sliceSubSection(lines, /^■\s*活动及玩法更新/, /^■|^▼\/\//);
  const modeBlocks = splitNumberedBlocks(modeLines);
  for (const blk of modeBlocks) {
    const blkText = blk.lines.join('\n');
    if (/战争回响/.test(blk.title)) {
      const seasons = splitCircleBlocks(blk.lines);
      for (const s of seasons) {
        const sText = s.lines.join('\n');
        const timeLine = s.lines.find((l) => /赛季更新[：:]/.test(l))?.replace(/^·\s*赛季更新[：:]\s*/, '') || '';
        const tr = parseTimeExpression(timeLine, versionCtx, { startTime: versionCtx.updateEndTime, endTime: null });
        events.push(
          makeEvent({
            id: `endfield:${region}:endgame:war:${normalizeTitleKey(s.title)}`,
            region,
            title: `战争回响 - ${s.title}`,
            category: 'endgame',
            startTime: tr.startTime,
            endTime: tr.endTime,
            isLongTerm: false,
            subtitle: '战争回响赛季轮换',
            description: sText,
            bannerImage,
            sourceUrl,
            sourceId: item.cid,
            tags: ['战争回响', '赛季'],
            timeNote: tr.timeNote,
            rewards: extractRewards(sText),
          }),
        );
      }
      continue;
    }

    if (/影拓丰碑/.test(blk.title)) {
      const subSplit = blk.lines.findIndex((l) => /同步开放「([^」]+)」/.test(l));
      const permLines = subSplit !== -1 ? blk.lines.slice(0, subSplit) : blk.lines;
      const seriesMatch = blk.title.match(/开放「([^」]+)」/);
      const openLine = permLines.find((l) => /开放时间[：:]/.test(l))?.replace(/^·\s*开放时间[：:]\s*/, '') || '';
      const permTr = parseTimeExpression(openLine, versionCtx, { startTime: versionCtx.updateEndTime, endTime: null });
      events.push(
        makeEvent({
          id: `endfield:${region}:endgame:monument:${normalizeTitleKey(seriesMatch?.[1] || blk.title)}`,
          region,
          title: seriesMatch ? `影拓丰碑 - ${seriesMatch[1]}` : blk.title,
          category: 'endgame',
          startTime: permTr.startTime,
          endTime: null,
          isLongTerm: true,
          subtitle: '常驻挑战玩法更新',
          description: permLines.join('\n'),
          bannerImage,
          sourceUrl,
          sourceId: item.cid,
          tags: ['影拓丰碑', '常驻'],
          timeNote: permTr.timeNote ? `${permTr.timeNote}（常驻开放）` : '常驻开放',
          rewards: extractRewards(permLines.join('\n')),
        }),
      );

      if (subSplit !== -1) {
        const limLines = blk.lines.slice(subSplit);
        const limMatch = limLines[0].match(/同步开放「([^」]+)」/);
        const limTitle = limMatch ? limMatch[1] : '限时挑战活动';
        const limTimeLine = limLines.find((l) => /活动时间[：:]/.test(l))?.replace(/^·\s*活动时间[：:]\s*/, '') || '';
        const limTr = parseTimeExpression(limTimeLine, versionCtx, { startTime: permTr.startTime, endTime: null });
        events.push(
          makeEvent({
            id: `endfield:${region}:ver-event:${normalizeTitleKey(limTitle)}`,
            region,
            title: limTitle,
            category: 'event',
            startTime: limTr.startTime,
            endTime: limTr.endTime,
            isLongTerm: false,
            subtitle: '影拓丰碑限时挑战活动',
            description: limLines.join('\n'),
            bannerImage,
            sourceUrl,
            sourceId: item.cid,
            tags: ['版本活动', '影拓丰碑'],
            timeNote: limTr.timeNote,
            rewards: extractRewards(limLines.join('\n')),
          }),
        );
      }
      continue;
    }

    if (/密境行者/.test(blk.title)) {
      const spaceMatch = blkText.match(/新空间组「([^」]+)」/);
      const timeLine = blk.lines.find((l) => /更新时间[：:]/.test(l))?.replace(/^·\s*更新时间[：:]\s*/, '') || '';
      const tr = parseTimeExpression(timeLine, versionCtx, { startTime: versionCtx.updateEndTime, endTime: null });
      events.push(
        makeEvent({
          id: `endfield:${region}:ver-event:realm:${normalizeTitleKey(spaceMatch?.[1] || blk.title)}`,
          region,
          title: spaceMatch ? `密境行者 - ${spaceMatch[1]}` : blk.title,
          category: 'event',
          startTime: tr.startTime,
          endTime: null,
          isLongTerm: true,
          subtitle: '密境行者空间组更新（常驻开放）',
          description: blkText,
          bannerImage,
          sourceUrl,
          sourceId: item.cid,
          tags: ['密境行者', '常驻'],
          timeNote: tr.timeNote ? `${tr.timeNote}（开启后常驻开放）` : '常驻开放',
          rewards: extractRewards(blkText),
        }),
      );
    }
  }

  return { version: versionCtx, events };
}

function splitNumberedBlocks(lines) {
  const blocks = [];
  let current = null;
  for (const line of lines) {
    const m = line.match(/^(\d+)[、.．]\s*(.+)$/);
    if (m) {
      if (current) blocks.push(current);
      current = { title: m[2].trim(), lines: [] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) blocks.push(current);
  return blocks;
}

function splitCircleBlocks(lines) {
  const blocks = [];
  let current = null;
  for (const line of lines) {
    const m = line.match(/^[○〇]\s*「?([^」]+)」?/);
    if (m) {
      if (current) blocks.push(current);
      current = { title: m[1].trim(), lines: [] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) blocks.push(current);
  return blocks;
}

function extractActivityRanges(lines, versionCtx) {
  const idx = lines.findIndex((l) => /^·\s*活动时间[：:]/.test(l));
  if (idx === -1) return [];
  const sameLine = lines[idx].replace(/^·\s*活动时间[：:]\s*/, '').trim();
  if (sameLine) {
    return [parseTimeExpression(sameLine, versionCtx, { startTime: versionCtx.updateEndTime, endTime: null })];
  }

  // 多行时间（优先 Asia 区块，遇到 Americas/Europe 停止）
  const rangeLines = [];
  for (let i = idx + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^·\s*(?:活动说明|活动奖励|活动内容更新时间|参与条件)|^※|^Americas/i.test(l)) break;
    if (/^Asia服务器[：:]?$/i.test(l)) continue;
    if (/\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}/.test(l)) rangeLines.push(l);
  }
  return rangeLines.map((rl) => parseTimeExpression(rl, versionCtx, { startTime: versionCtx.updateEndTime, endTime: null }));
}

/**
 * 拆分双卡池公告（如「绯红瑰宝」重构寻访1与「赤獠申领」重构申领1开放）。
 */
function parseBannerAnnouncement(item, region, versionCtx) {
  const lines = htmlToLines(item.data?.html || '');
  const fullText = lines.join('\n');
  const imgs = getAnnouncementImages(item);
  const links = getAnnouncementLinks(item);
  const sourceUrl = links[0]?.url || getFallbackSourceUrl(region);
  const timeRaw = pickTimeSectionText(lines, /^▼\/\/(?:开放时间|活动时间)/);
  const tr = parseTimeExpression(timeRaw, versionCtx, { startTime: unixSecondsToOffsetIso(item.startAt), endTime: null });
  const events = [];

  // 匹配角色寻访句：「绯红瑰宝」重构寻访1开放期间，6星干员【洛茜】获取概率提升！
  const agentRe = /「([^」]+)」(特许寻访|重构寻访#?\d*)开放期间[，,]?\s*6星干员【([^】]+)】获取概率提升/g;
  for (const m of fullText.matchAll(agentRe)) {
    const [, poolName, poolType, opName] = m;
    events.push(
      makeEvent({
        id: `endfield:${region}:banner:${item.cid}:agent:${normalizeTitleKey(poolName)}`,
        region,
        title: `角色池：${opName.trim()}`,
        category: 'banner',
        startTime: tr.startTime,
        endTime: tr.endTime,
        isLongTerm: false,
        subtitle: `卡池「${poolName}」${poolType} · 6★${opName.trim()}`,
        description: lines.slice(0, 12).join('\n'),
        bannerImage: imgs[0] || null,
        sourceUrl,
        sourceId: item.cid,
        links,
        tags: ['寻访申领', '角色池', /重构/.test(poolType) ? '重构' : '特许寻访'],
        timeNote: tr.timeNote,
        rewards: null,
      }),
    );
  }

  // 匹配武器申领句：「赤獠申领」重构申领1开放期间，6星武器【狼之绯（单手剑）】获取概率提升！
  const weaponRe = /「([^」]+)」(重构申领#?\d*|申领)开放期间[，,]?\s*6星武器【([^】]+)】获取概率提升/g;
  for (const m of fullText.matchAll(weaponRe)) {
    const [, poolName, poolType, rawWeapon] = m;
    const weaponName = rawWeapon.replace(/（[^）]*）/, '').trim();
    events.push(
      makeEvent({
        id: `endfield:${region}:banner:${item.cid}:weapon:${normalizeTitleKey(poolName)}`,
        region,
        title: `武器池：${weaponName}`,
        category: 'banner',
        startTime: tr.startTime,
        endTime: tr.endTime,
        isLongTerm: false,
        subtitle: `卡池「${poolName}」${poolType} · 6★${rawWeapon.trim()}`,
        description: lines.slice(0, 12).join('\n'),
        bannerImage: imgs[1] || imgs[0] || null,
        sourceUrl,
        sourceId: item.cid,
        links,
        tags: ['寻访申领', '武器池', /重构/.test(poolType) ? '重构' : '武器申领'],
        timeNote: tr.timeNote,
        rewards: null,
      }),
    );
  }

  if (events.length === 0) {
    const title = normalizeDisplayTitle(item.header) || normalizeDisplayTitle(item.title);
    events.push(
      makeEvent({
        id: `endfield:${region}:banner:${item.cid}`,
        region,
        title,
        category: 'banner',
        startTime: tr.startTime,
        endTime: tr.endTime,
        isLongTerm: false,
        subtitle: '寻访与申领卡池',
        description: lines.slice(0, 10).join('\n'),
        bannerImage: imgs[0] || null,
        sourceUrl,
        sourceId: item.cid,
        links,
        tags: ['寻访申领'],
        timeNote: tr.timeNote,
        rewards: null,
      }),
    );
  }

  return events;
}

/**
 * 解析组合包说明公告，按 ■ 拆分为独立礼包条目，绝不把价格误判为奖励。
 */
function parseBundleAnnouncement(item, region, versionCtx) {
  const lines = htmlToLines(item.data?.html || '');
  const imgs = getAnnouncementImages(item);
  const bannerImage = imgs[0] || null;
  const links = getAnnouncementLinks(item);
  const sourceUrl = links[0]?.url || getFallbackSourceUrl(region);

  const sections = [];
  let current = null;
  for (const l of lines) {
    if (/^■\s*/.test(l)) {
      if (current) sections.push(current);
      current = { title: l.replace(/^■\s*/, '').trim(), lines: [] };
    } else if (/^※/.test(l)) {
      if (current) {
        sections.push(current);
        current = null;
      }
    } else if (current) {
      current.lines.push(l);
    }
  }
  if (current) sections.push(current);

  if (sections.length === 0) {
    return [
      makeEvent({
        id: `endfield:${region}:bp:${item.cid}`,
        region,
        title: normalizeDisplayTitle(item.header) || normalizeDisplayTitle(item.title),
        category: 'bp',
        startTime: versionCtx?.updateEndTime || unixSecondsToOffsetIso(item.startAt),
        endTime: versionCtx?.endTime || null,
        isLongTerm: false,
        subtitle: '采购中心组合包',
        description: lines.slice(0, 10).join('\n'),
        bannerImage,
        sourceUrl,
        sourceId: item.cid,
        links,
        tags: ['组合包', '采购中心'],
        timeNote: '至版本更新维护前',
        rewards: extractRewards(lines.join('\n')),
      }),
    ];
  }

  return sections.map((sec) => {
    const priceLine = sec.lines.find((l) => /组合包价格[：:]/.test(l))?.replace(/^·\s*/, '') || '';
    const timeRaw = sec.lines.find((l) => /可购买时间[：:]/.test(l))?.replace(/^·\s*可购买时间[：:]\s*/, '') || '';
    const contentLine = sec.lines.find((l) => /组合包内容[：:]/.test(l)) || sec.lines.join('\n');
    const tr = parseTimeExpression(timeRaw, versionCtx, {
      startTime: versionCtx?.updateEndTime || unixSecondsToOffsetIso(item.startAt),
      endTime: versionCtx?.endTime || null,
    });

    return makeEvent({
      id: `endfield:${region}:bundle:${item.cid}:${normalizeTitleKey(sec.title)}`,
      region,
      title: sec.title,
      category: 'bp',
      startTime: tr.startTime,
      endTime: tr.endTime,
      isLongTerm: false,
      subtitle: priceLine || '采购中心组合包',
      description: sec.lines.join('\n'),
      bannerImage,
      sourceUrl,
      sourceId: item.cid,
      links,
      tags: ['组合包', '采购中心'],
      timeNote: tr.timeNote,
      rewards: extractRewards(contentLine),
    });
  });
}

function classifyAnnouncement(title, header, fullText) {
  const combined = `${title} ${header}`;
  if (/版本日历/.test(combined)) return { category: 'version', tags: ['版本日历'] };
  if (/协议通行证/.test(combined)) return { category: 'bp', tags: ['协议通行证'] };
  if (/时装/.test(combined)) return { category: 'bp', tags: ['时装'] };
  if (/组合包/.test(combined)) return { category: 'bp', tags: ['组合包'] };
  if (/战争回响|影拓丰碑/.test(combined)) return { category: 'endgame', tags: ['战争回响', '赛季'].filter((t) => t !== '赛季' || /赛季/.test(combined)) };
  if (/调研问卷|问卷/.test(combined)) return { category: 'community', tags: ['有奖问卷'] };
  if (/森空岛|创作征集|高校认证|关注社媒|官方社媒|开拓日志|“刻”成什么样子|账号绑定|统计小工具|官方衍生品|主题活动开启/.test(combined)) {
    const tags = [];
    if (/森空岛/.test(combined)) tags.push('森空岛');
    if (/创作征集|创作者激励/.test(combined)) tags.push('创作征集');
    if (/高校认证/.test(combined)) tags.push('高校认证');
    if (/社媒/.test(combined)) tags.push('社媒活动');
    if (/开拓日志/.test(combined)) tags.push('网页活动');
    if (/官方衍生品/.test(combined)) tags.push('周边');
    return { category: 'community', tags };
  }
  if (/赠礼活动|每日登录即可获得/.test(`${header} ${fullText.slice(0, 300)}`) && /月卡/.test(combined)) {
    return { category: 'login', tags: ['签到福利', '月卡'] };
  }
  if (/月卡/.test(combined)) return { category: 'bp', tags: ['月卡'] };
  if (/签到|报到|答谢|赠礼|理智补给/.test(combined)) {
    const tags = [];
    if (/答谢/.test(combined)) tags.push('答谢邮件');
    if (/理智补给/.test(combined)) tags.push('理智补给');
    if (/签到|报到/.test(combined)) tags.push('签到福利');
    return { category: 'login', tags };
  }
  if (/蚀像寻遗/.test(combined)) return { category: 'other', tags: ['常驻玩法'] };
  if (/新版本导览/.test(combined)) return { category: 'event', tags: ['网页活动', '版本导览'] };
  return { category: 'event', tags: ['限时活动'] };
}

function buildGenericTitle(item, rawTitle, rawHeader) {
  if (/新版本导览/.test(rawTitle)) {
    const lines = htmlToLines(item.data?.html || '');
    const m = `${rawHeader} ${lines[0] || ''}`.match(/「([^」]+)」新版本导览/);
    if (m) return `「${m[1]}」新版本导览`;
    return rawHeader || rawTitle;
  }
  if (/战争回响/.test(rawTitle) && rawHeader) {
    const m = rawHeader.match(/「([^」]+)」/);
    if (m) return m[1];
  }
  if (/密境行者/.test(rawTitle) && rawHeader) {
    const m = rawHeader.match(/「([^」]+)」/);
    if (m) return m[1];
  }
  if (/协议通行证/.test(rawTitle) && rawHeader) {
    const m = rawHeader.match(/「([^」]+)」/);
    if (m) return m[1];
  }
  if (/版本日历/.test(rawTitle) && rawHeader) return rawHeader;
  if (/答谢/.test(rawTitle) && rawHeader) return rawHeader;
  if (/华法琳的工作日/.test(rawTitle)) return '华法琳的工作日';
  return rawTitle || rawHeader;
}

function parseGenericAnnouncement(item, region, versionCtx) {
  const rawTitle = normalizeDisplayTitle(item.title);
  const rawHeader = normalizeDisplayTitle(item.header);
  const lines = htmlToLines(item.data?.html || '');
  const fullText = lines.join('\n');
  const { category, tags } = classifyAnnouncement(rawTitle, rawHeader, fullText);
  const rewards = extractRewards(`${rawHeader}\n${fullText}`);

  // 需求：问卷类公告仅在存在真实奖励文本时保留，否则过滤
  if (/问卷/.test(`${rawTitle} ${rawHeader}`) && !rewards) {
    return null;
  }

  const imgs = getAnnouncementImages(item);
  const bannerImage = imgs[0] || null;
  const links = getAnnouncementLinks(item);
  const sourceUrl = links[0]?.url || getFallbackSourceUrl(region);

  const fallbackStart = unixSecondsToOffsetIso(item.startAt);
  let timeRaw =
    pickTimeSectionText(lines, /^▼\/\/(?:活动时间|开放时间|赛季时间|问卷发放时间)/) ||
    lines.find((l) => /^(?:预约及奖励领取时间|领取时间|发放时间|·\s*发放时间)[：:]/.test(l))?.replace(/^[^：:]+[：:]\s*/, '') ||
    '';

  const tr = parseTimeExpression(timeRaw, versionCtx, {
    startTime: fallbackStart,
    endTime: null,
  });

  // 区分常驻/长期条目与当前版本限时条目
  const isEvergreenTitle =
    /玩家调研问卷|游戏初体验问卷|游戏历程体验问卷|关注社媒|官方社媒|每日签到|完成高校认证|账号绑定|统计小工具|蚀像寻遗|官方衍生品/.test(`${rawTitle} ${rawHeader}`);
  const isPermanent =
    tr.isPermanent ||
    /常驻开放|常驻玩法/.test(fullText.slice(0, 400)) ||
    isEvergreenTitle;

  const title = buildGenericTitle(item, rawTitle, rawHeader);
  const condLine = lines.find((l) => /^▼\/\/(?:参与条件|开放条件|问卷发放条件)/.test(l));
  const condIdx = condLine ? lines.indexOf(condLine) : -1;
  const subtitle =
    rawHeader && rawHeader !== title
      ? rawHeader
      : (condIdx !== -1 && lines[condIdx + 1] ? lines[condIdx + 1] : (tags[0] || ''));

  const isLongTerm = isPermanent
    ? true
    : tr.endTime
      ? isLongTermEvent(tr.startTime, tr.endTime)
      : false;

  if (isPermanent && !tags.includes('常驻')) {
    tags.push('常驻');
  }

  return makeEvent({
    id: `endfield:${region}:ann:${item.cid}`,
    region,
    title,
    category,
    startTime: tr.startTime,
    endTime: isPermanent ? null : tr.endTime,
    isLongTerm,
    subtitle,
    description: lines.slice(0, 12).join('\n'),
    bannerImage,
    sourceUrl,
    sourceId: item.cid,
    links,
    tags,
    timeNote: tr.timeNote || (isPermanent ? '常驻/长期有效' : null),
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
 * 合并重复事件（例如版本公告中的摘要条目与独立公告详情合并，保留最完整时间/封面/链接/量化奖励）。
 */
export function deduplicateEvents(events) {
  const result = [];

  for (const ev of events) {
    const normTitle = normalizeTitleKey(ev.title);
    const idx = result.findIndex((existing) => {
      const exKey = normalizeTitleKey(existing.title);
      if (!exKey || !normTitle) return false;
      if (existing.category !== ev.category) {
        if (exKey === normTitle) return true;
        return false;
      }
      if (exKey === normTitle) {
        // 同名活动若起止时间完全不重合（如「理智补给」第一期与第二期），不合并
        if (existing.startTime && ev.startTime && existing.endTime && ev.endTime) {
          if (existing.startTime !== ev.startTime && existing.endTime !== ev.endTime) {
            return false;
          }
        }
        return true;
      }
      // 同一版本卡池标题匹配（如 角色池：洛茜 / 武器池：狼之绯）
      if (existing.category === 'banner' && existing.startTime && ev.startTime && existing.startTime === ev.startTime) {
        return exKey === normTitle;
      }
      return false;
    });

    if (idx === -1) {
      result.push(ev);
      continue;
    }

    const prev = result[idx];
    // 优先保留独立公告（id 中含 :ann: / :banner:<cid>）以获得专属封面与链接
    const prevIsVerSummary = /:ver-event:|:banner:ver:|:endgame:war:|:endgame:realm:/.test(prev.id);
    const evIsVerSummary = /:ver-event:|:banner:ver:|:endgame:war:|:endgame:realm:/.test(ev.id);
    const base = prevIsVerSummary && !evIsVerSummary ? ev : prev;
    const extra = base === prev ? ev : prev;

    const mergedLinks = [];
    const seenUrls = new Set();
    for (const l of [...(base.links || []), ...(extra.links || [])]) {
      if (l && isValidExternalLink(l.url) && !seenUrls.has(l.url)) {
        seenUrls.add(l.url);
        mergedLinks.push(l);
      }
    }

    const merged = {
      ...base,
      startTime: base.startTime || extra.startTime,
      endTime: base.endTime || extra.endTime,
      isLongTerm: base.isLongTerm && extra.isLongTerm,
      subtitle: base.subtitle || extra.subtitle,
      description:
        extra.description && extra.description.length > base.description.length
          ? extra.description
          : base.description,
      bannerImage: base.bannerImage || extra.bannerImage,
      sourceUrl: base.sourceUrl || extra.sourceUrl,
      timeNote: base.timeNote || extra.timeNote,
      rewards: mergeRewards(base.rewards, extra.rewards),
      tags: [...new Set([...base.tags, ...extra.tags])],
    };
    if (mergedLinks.length > 0) merged.links = mergedLinks;
    result[idx] = merged;
  }

  return result;
}

/**
 * 解析明日方舟：终末地官方公告数据为统一的 GameEvent 列表。
 * @param {{ listData: object, region?: 'cn'|'global' }} input
 * @returns {{ events: object[], version: object|null, warnings: string[] }}
 */
export function parseEndfieldAnnouncements({ listData, region = 'cn' }) {
  const safeRegion = region === 'global' ? 'global' : 'cn';
  const warnings = [];
  const rawList = listData?.data?.list;

  if (!Array.isArray(rawList)) {
    warnings.push('终末地公告数据为空或格式异常，未能解析出任何活动');
    return { events: [], version: null, warnings };
  }

  const usable = rawList.filter((item) => item && !isNoiseItem(item));
  const versionItem = usable.find((item) => /版本更新说明/.test(`${item.title || ''} ${item.header || ''}`));

  let version = null;
  const rawEvents = [];

  if (versionItem) {
    const parsedVersion = parseVersionAnnouncement(versionItem, safeRegion);
    version = parsedVersion.version;
    rawEvents.push(...parsedVersion.events);
  } else {
    warnings.push('未找到终末地版本更新说明公告，相对时间将回退为公告发布时间');
  }

  for (const item of usable) {
    if (versionItem && item.cid === versionItem.cid) continue;
    const combined = `${normalizeDisplayTitle(item.title)} ${normalizeDisplayTitle(item.header)}`;

    if (/寻访|申领/.test(combined)) {
      rawEvents.push(...parseBannerAnnouncement(item, safeRegion, version));
    } else if (/组合包/.test(combined)) {
      rawEvents.push(...parseBundleAnnouncement(item, safeRegion, version));
    } else {
      const ev = parseGenericAnnouncement(item, safeRegion, version);
      if (ev) rawEvents.push(ev);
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
