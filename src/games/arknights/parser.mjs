/**
 * 明日方舟 (Arknights) 官方公告解析器。
 * 支持国服 (ak.hypergryph.com/news/{cid}) 与国际服 (yo-star announcement HTML)，
 * 可拆分多活动预告（一、/二、/三、及国际服 01/02/03）、精准推断跨年年份、提取真实奖励与外链并去重。
 */
import { isLongTermEvent, normalizeCategory } from '../../schema.mjs';

const CN_TZ_OFFSET = '+08:00';
const GL_DEFAULT_TZ_OFFSET = '-07:00';

const CN_NOISE_PATTERNS = [
  /未成年人.*游戏.*通知/,
  /防沉迷/,
  /公平运营/,
  /封禁|违规.*公示|处罚公告|外挂处理/,
  /标签强制刷新/,
];
const CN_FLASH_MAINT_RE = /闪断更新公告/;
const CN_FLASH_KEEP_RE = /补偿|版本更新|停机维护/;

const GL_NOISE_PATTERNS = [
  /official statement on fair play/i,
  /official statement on reclamation/i,
  /anti-?addiction/i,
  /ban notice|suspended accounts|violation|fair play/i,
];
const GL_SYSTEM_KEEP_RE = /maintenance|version update|update notice|compensation/i;

const CN_FOOTER_LINE_RE = /^(?:版权所有|上海鹰角|沪ICP备|沪公网安备|增值电信|健康游戏忠告|隐私政策|用户协议|适龄提示|抵制不良游戏|Copyright|©)/i;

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
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
});

const EN_MONTHS = Object.freeze({
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
});

const GL_PRESERVE_UPPER = new Set([
  'EPOQUE',
  'MLP',
  'OST',
  'PV',
  'CC',
  'IS',
  'RA',
  'SS',
  'EX',
  'II',
  'III',
  'IV',
  'VI',
  'VII',
  'UTC',
  'CN',
  'EN',
  'JP',
  'KR',
  'ID',
  'LMD',
]);

const GL_SMALL_WORDS = new Set(['of', 'the', 'and', 'for', 'at', 'to', 'in', 'on', 'a', 'an', 'with', 'by', 'from']);

function pad2(n) {
  return String(n).padStart(2, '0');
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

/**
 * 去除 Emoji 与变体选择符，保留星级 ★ / ◆ / • / ※ 等文本排版符号。
 */
export function stripEmoji(input) {
  if (!input || typeof input !== 'string') return '';
  return input
    .replace(/\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu, '')
    .replace(/[\uFE0E\uFE0F\u200D\u20E3]/g, '');
}

function cleanSingleLine(input) {
  return stripEmoji(decodeHtmlEntities(String(input || '')))
    .replace(/<[^>]+>/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function htmlToText(html) {
  if (!html || typeof html !== 'string') return '';
  return stripEmoji(decodeHtmlEntities(html))
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h[1-6]|div|tr|section)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isValidExternalLink(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  if (/\.(?:png|jpe?g|webp|gif|svg)(?:\?|$)/i.test(trimmed)) return false;
  return true;
}

function inferLinkLabel(url, hint = '') {
  const cleanHint = cleanSingleLine(hint);
  if (cleanHint && cleanHint.length <= 14 && !/^(?:点击|前往|链接|详情|查看)/.test(cleanHint)) {
    return cleanHint;
  }
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host === 'ak.hypergryph.com') {
      if (u.pathname.includes('/activity/')) return '活动页';
      if (u.pathname.includes('/news/')) return '官方公告';
      return '明日方舟官网';
    }
    if (host.includes('yo-star.com')) return '官方公告';
    if (host.includes('bilibili.com')) return 'B站';
    if (host.includes('weibo.com')) return '微博';
    if (host.includes('xiaohongshu.com')) return '小红书';
    if (host.includes('douyin.com')) return '抖音';
    if (host.includes('twitter.com') || host === 'x.com') return 'X';
    return host.replace(/^www\./, '');
  } catch {
    return cleanHint.slice(0, 14) || '相关链接';
  }
}

export function extractLinksFromTextAndHtml(html, text, sourceUrl = null) {
  const out = [];
  const seen = new Set();
  const push = (rawUrl, label = '') => {
    const url = String(rawUrl || '').trim().replace(/[.,;:!?。，；：！？)）】\]]+$/, '');
    if (!isValidExternalLink(url) || seen.has(url)) return;
    seen.add(url);
    out.push({ label: inferLinkLabel(url, label), url });
  };

  if (sourceUrl) {
    push(sourceUrl, '官方公告');
  }
  if (html && typeof html === 'string') {
    const decoded = decodeHtmlEntities(html);
    for (const m of decoded.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const attrs = m[1] || '';
      const anchorText = cleanSingleLine(m[2] || '');
      const href = attrs.match(/href\s*=\s*["'](https?:\/\/[^"']+)["']/i);
      if (href) push(href[1], anchorText);
    }
  }
  if (text && typeof text === 'string') {
    for (const m of text.matchAll(/https?:\/\/[^\s"'<>()（）[\]【】]+/gi)) {
      push(m[0]);
    }
  }
  return out.slice(0, 6);
}

/**
 * 判断公告是否属于噪音（未成年人防沉迷、公平运营、违规封禁、无补偿闪断更新等）。
 */
export function isNoiseTitle(title, { region = 'cn', group = '', brief = '', htmlText = '' } = {}) {
  const cleanTitle = cleanSingleLine(title);
  if (!cleanTitle) return true;
  if (region === 'global') {
    if (GL_NOISE_PATTERNS.some((re) => re.test(cleanTitle))) return true;
    if (String(group).toUpperCase() === 'SYSTEM' && !GL_SYSTEM_KEEP_RE.test(cleanTitle)) return true;
    return false;
  }
  if (CN_NOISE_PATTERNS.some((re) => re.test(cleanTitle))) return true;
  if (CN_FLASH_MAINT_RE.test(cleanTitle)) {
    const combined = `${cleanTitle} ${cleanSingleLine(brief)} ${cleanSingleLine(htmlText)}`;
    if (!CN_FLASH_KEEP_RE.test(combined)) return true;
  }
  return false;
}

/**
 * 从国服详情页完整 HTML 中截取正文容器 HTML（排除头部导航、脚本与页脚）。
 */
export function extractCnArticleHtml(fullHtml, brief = '') {
  if (!fullHtml || typeof fullHtml !== 'string') return '';
  const stripped = fullHtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
    .replace(/<header[\s\S]*?<\/header>/gi, '')
    .replace(/<footer[\s\S]*?<\/footer>/gi, '')
    .replace(/<nav[\s\S]*?<\/nav>/gi, '');

  // 若本身已是精简 HTML 片段（不含 <html>），直接返回
  if (!/<html\b/i.test(stripped) && !/<body\b/i.test(stripped)) {
    return stripped;
  }

  // 根据正文中特征段落定位最内层 <div> 容器，避免依赖会变的 CSS 模块哈希
  const anchors = [];
  const briefPrefix = cleanSingleLine(brief).replace(/[\s…\.]+$/, '').slice(0, 10);
  if (briefPrefix.length >= 6) anchors.push(briefPrefix);
  anchors.push('一、', '活动时间：', '维护时间：', '活动说明：', '开放时间：', '活动链接：', '感谢您对《明日方舟》');

  let pPos = -1;
  for (const anchor of anchors) {
    const idx = stripped.indexOf(anchor);
    if (idx !== -1) {
      const prevP = stripped.lastIndexOf('<p', idx);
      if (prevP !== -1 && idx - prevP < 200) {
        pPos = prevP;
        break;
      }
    }
  }

  if (pPos !== -1) {
    const divStart = stripped.lastIndexOf('<div', pPos);
    if (divStart !== -1) {
      const openTagEnd = stripped.indexOf('>', divStart);
      if (openTagEnd !== -1) {
        let depth = 1;
        const tagRe = /<\/?div\b[^>]*>/gi;
        tagRe.lastIndex = openTagEnd + 1;
        let m;
        while ((m = tagRe.exec(stripped)) !== null) {
          if (m[0].startsWith('</')) {
            depth -= 1;
            if (depth === 0) {
              return stripped.slice(openTagEnd + 1, m.index);
            }
          } else if (!m[0].endsWith('/>')) {
            depth += 1;
          }
        }
      }
    }
  }

  const bodyMatch = stripped.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  return bodyMatch ? bodyMatch[1] : stripped;
}

function isValidImageUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  if (/data:|favicon|logo/i.test(trimmed)) return false;
  return true;
}

/**
 * 按文档顺序提取 { type: 'img', src } 与 { type: 'p', text, html } token 流。
 */
function tokenizeArticleHtml(articleHtml) {
  if (!articleHtml || typeof articleHtml !== 'string') return [];
  const tokens = [];
  const tokenRe = /<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>|<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = tokenRe.exec(articleHtml)) !== null) {
    if (m[1]) {
      const src = decodeHtmlEntities(m[1]).trim();
      if (isValidImageUrl(src)) {
        tokens.push({ type: 'img', src });
      }
    } else if (m[2] !== undefined) {
      const inner = m[2];
      // 若 <p> 内部嵌有 <img>，同时提取图片
      for (const im of inner.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) {
        const src = decodeHtmlEntities(im[1]).trim();
        if (isValidImageUrl(src)) {
          tokens.push({ type: 'img', src });
        }
      }
      const withBreaks = stripEmoji(decodeHtmlEntities(inner.replace(/<br\s*\/?>/gi, '\n')));
      for (const rawLine of withBreaks.split('\n')) {
        const text = rawLine.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
        if (text && !CN_FOOTER_LINE_RE.test(text)) {
          tokens.push({ type: 'p', text, html: inner });
        }
      }
    }
  }
  return tokens;
}

function extractGlobalContainer(fullHtml) {
  if (!fullHtml || typeof fullHtml !== 'string') {
    return { headTitle: '', contentHtml: '', bannerImage: null, isImageOnly: false };
  }
  const headMatch = fullHtml.match(/<span\s+class=["']head-title["'][^>]*>([\s\S]*?)<\/span>/i);
  const headTitle = headMatch ? cleanSingleLine(headMatch[1]) : '';

  const contentStart = fullHtml.indexOf('<div class="content">');
  if (contentStart !== -1) {
    const startIdx = contentStart + '<div class="content">'.length;
    let depth = 1;
    const tagRe = /<\/?div\b[^>]*>/gi;
    tagRe.lastIndex = startIdx;
    let m;
    let contentHtml = fullHtml.slice(startIdx);
    while ((m = tagRe.exec(fullHtml)) !== null) {
      if (m[0].startsWith('</')) {
        depth -= 1;
        if (depth === 0) {
          contentHtml = fullHtml.slice(startIdx, m.index);
          break;
        }
      } else if (!m[0].endsWith('/>')) {
        depth += 1;
      }
    }
    const imgMatch = contentHtml.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
    return {
      headTitle,
      contentHtml,
      bannerImage: imgMatch && isValidImageUrl(imgMatch[1]) ? decodeHtmlEntities(imgMatch[1]).trim() : null,
      isImageOnly: false,
    };
  }

  const bannerMatch = fullHtml.match(/<img\b[^>]*class=["'][^"']*banner-image[^"']*["'][^>]*\bsrc=["']([^"']+)["']/i)
    || fullHtml.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
  const bannerImage = bannerMatch && isValidImageUrl(bannerMatch[1])
    ? decodeHtmlEntities(bannerMatch[1]).trim()
    : null;
  return {
    headTitle,
    contentHtml: '',
    bannerImage,
    isImageOnly: true,
  };
}

function getRefYearMonth(refTimeMs, offsetHours = 8) {
  const ms = Number.isFinite(refTimeMs) ? refTimeMs : Date.now();
  const shifted = new Date(ms + offsetHours * 3600 * 1000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

function toOffsetIso(year, month, day, hour = 0, minute = 0, second = 0, offset = CN_TZ_OFFSET) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const h = Number(hour);
  const mi = Number(minute);
  const s = Number(second);
  if (!Number.isFinite(y) || y < 2015 || y > 2100) return null;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  if (h < 0 || h > 23 || mi < 0 || mi > 59 || s < 0 || s > 59) return null;
  return `${y}-${pad2(m)}-${pad2(d)}T${pad2(h)}:${pad2(mi)}:${pad2(s)}${offset}`;
}

function parseTzOffset(raw) {
  const m = String(raw || '').match(/UTC\s*([+-]\s*\d{1,2})(?::?(\d{2}))?/i);
  if (!m) return GL_DEFAULT_TZ_OFFSET;
  const sign = m[1].trim().startsWith('-') ? '-' : '+';
  const hh = Math.abs(parseInt(m[1].replace(/\s+/g, ''), 10));
  const mm = m[2] ? parseInt(m[2], 10) : 0;
  if (!Number.isFinite(hh) || hh > 14) return GL_DEFAULT_TZ_OFFSET;
  return `${sign}${pad2(hh)}:${pad2(mm)}`;
}

function parseCnPoint(raw, fallbackYear, { refMonth = null, isEnd = false, baseDate = null } = {}) {
  const text = cleanSingleLine(raw);
  if (!text) return null;

  // 完整日期：YYYY年MM月DD日 HH:mm(:ss) 或 YYYY/MM/DD HH:mm
  let m = text.match(/(\d{4})\s*[年\/\-.]\s*(\d{1,2})\s*[月\/\-.]\s*(\d{1,2})\s*日?(?:\s*(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const [, y, mo, d, h, mi, s] = m;
    const year = Number(y);
    const month = Number(mo);
    const day = Number(d);
    const hour = h !== undefined ? Number(h) : (isEnd ? 23 : 0);
    const minute = mi !== undefined ? Number(mi) : (isEnd ? 59 : 0);
    const second = s !== undefined ? Number(s) : (isEnd && h === undefined ? 59 : 0);
    return { year, month, day, hour, minute, second, explicitYear: true };
  }

  // 缺省年份：MM月DD日 HH:mm(:ss)
  m = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日?(?:\s*(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const [, mo, d, h, mi, s] = m;
    let year = fallbackYear;
    const month = Number(mo);
    const day = Number(d);
    if (!baseDate && refMonth != null) {
      // 12月发布的公告提到1-2月开的活动但没写年份 → 自动归为下一年
      if (refMonth >= 11 && month <= 2) year += 1;
      else if (refMonth <= 2 && month >= 11) year -= 1;
    }
    const hour = h !== undefined ? Number(h) : (isEnd ? 23 : 0);
    const minute = mi !== undefined ? Number(mi) : (isEnd ? 59 : 0);
    const second = s !== undefined ? Number(s) : (isEnd && h === undefined ? 59 : 0);
    return { year, month, day, hour, minute, second, explicitYear: false };
  }

  // 仅时间：HH:mm (如维护时间 "2026年11月01日06:00 ~ 12:00")
  if (baseDate) {
    m = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (m) {
      let { year, month, day } = baseDate;
      const hour = Number(m[1]);
      const minute = Number(m[2]);
      const second = m[3] ? Number(m[3]) : 0;
      if (hour < baseDate.hour || (hour === baseDate.hour && minute < baseDate.minute)) {
        const nextDay = new Date(Date.UTC(year, month - 1, day + 1));
        year = nextDay.getUTCFullYear();
        month = nextDay.getUTCMonth() + 1;
        day = nextDay.getUTCDate();
      }
      return { year, month, day, hour, minute, second, explicitYear: true };
    }
  }

  return null;
}

function parseEnPoint(raw, fallbackYear, { refMonth = null, isEnd = false } = {}) {
  const text = cleanSingleLine(raw);
  if (!text) return null;
  const monthNames = Object.keys(EN_MONTHS).join('|');
  const re = new RegExp(`(${monthNames})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?(?:,?\\s*(\\d{1,2}):(\\d{2})(?::(\\d{2}))?)?`, 'i');
  const m = text.match(re);
  if (!m) return null;
  const month = EN_MONTHS[m[1].toLowerCase()];
  const day = Number(m[2]);
  const explicitYear = Boolean(m[3]);
  let year = explicitYear ? Number(m[3]) : fallbackYear;
  if (!explicitYear && refMonth != null) {
    if (refMonth >= 11 && month <= 2) year += 1;
    else if (refMonth <= 2 && month >= 11) year -= 1;
  }
  const hour = m[4] !== undefined ? Number(m[4]) : (isEnd ? 23 : 0);
  const minute = m[5] !== undefined ? Number(m[5]) : (isEnd ? 59 : 0);
  const second = m[6] !== undefined ? Number(m[6]) : (isEnd && m[4] === undefined ? 59 : 0);
  return { year, month, day, hour, minute, second, explicitYear };
}

/**
 * 解析中文或英文时间区间字符串为 ISO-8601（带时区偏移）。
 * 支持缺失年份推断及跨年自动 +1 年。
 */
export function parseDateTimeRange(raw, { region = 'cn', refTimeMs = Date.now() } = {}) {
  const cleaned = cleanSingleLine(raw);
  if (!cleaned) {
    return { startTime: null, endTime: null, timeNote: null };
  }

  const isGlobal = region === 'global';
  const offset = isGlobal ? parseTzOffset(cleaned) : CN_TZ_OFFSET;
  const ref = getRefYearMonth(refTimeMs, isGlobal ? -7 : 8);

  // 去掉括号中的时区标注再拆分起止区间
  const withoutTz = cleaned.replace(/\(\s*UTC[^)]*\)/gi, '').trim();
  const parts = withoutTz.split(/\s*(?:[–—~～至]|(?<!\d)-(?!\d)|\s-\s)\s*/).filter(Boolean);

  if (parts.length >= 2) {
    const leftRaw = parts[0];
    const rightRaw = parts[1];
    const startPt = isGlobal
      ? parseEnPoint(leftRaw, ref.year, { refMonth: ref.month, isEnd: false })
      : parseCnPoint(leftRaw, ref.year, { refMonth: ref.month, isEnd: false });
    if (startPt) {
      const endBaseYear = startPt.year;
      let endPt = isGlobal
        ? parseEnPoint(rightRaw, endBaseYear, { refMonth: null, isEnd: true })
        : parseCnPoint(rightRaw, endBaseYear, { refMonth: null, isEnd: true, baseDate: startPt });
      if (endPt && !endPt.explicitYear) {
        if (endPt.month < startPt.month || (endPt.month === startPt.month && endPt.day < startPt.day)) {
          endPt = { ...endPt, year: startPt.year + 1 };
        }
      }
      const startTime = toOffsetIso(startPt.year, startPt.month, startPt.day, startPt.hour, startPt.minute, startPt.second, offset);
      const endTime = endPt
        ? toOffsetIso(endPt.year, endPt.month, endPt.day, endPt.hour, endPt.minute, endPt.second, offset)
        : null;
      return { startTime, endTime, timeNote: cleaned };
    }
  }

  // 单点截止
  if (/截止|之前|前结束/.test(withoutTz)) {
    const endPt = isGlobal
      ? parseEnPoint(withoutTz, ref.year, { refMonth: ref.month, isEnd: true })
      : parseCnPoint(withoutTz, ref.year, { refMonth: ref.month, isEnd: true });
    if (endPt) {
      return {
        startTime: null,
        endTime: toOffsetIso(endPt.year, endPt.month, endPt.day, endPt.hour, endPt.minute, endPt.second, offset),
        timeNote: cleaned,
      };
    }
  }

  // 单点开始
  const singlePt = isGlobal
    ? parseEnPoint(withoutTz, ref.year, { refMonth: ref.month, isEnd: false })
    : parseCnPoint(withoutTz, ref.year, { refMonth: ref.month, isEnd: false });
  if (singlePt) {
    return {
      startTime: toOffsetIso(singlePt.year, singlePt.month, singlePt.day, singlePt.hour, singlePt.minute, singlePt.second, offset),
      endTime: null,
      timeNote: cleaned,
    };
  }

  return { startTime: null, endTime: null, timeNote: cleaned };
}

/**
 * 精准映射明日方舟公告分类到共享 CATEGORIES 键。
 */
export function classifyCategory(title, bodyText = '', region = 'cn') {
  const t = cleanSingleLine(title);
  const full = `${t} ${cleanSingleLine(bodyText).slice(0, 120)}`;

  if (/版本更新停机维护|停机维护|版本更新/.test(t) || /\b(version update|maintenance)\b/i.test(t)) {
    return 'version';
  }
  if (/危机合约|集成战略|生息演算|引航者|矢量突破|合约/.test(t) ||
      /\b(contingency contract|integrated strategies|reclamation algorithm|trials for navigator|vector breakthrough)\b/i.test(t)) {
    return 'endgame';
  }
  if (/创作征集|网页活动|制作组通讯|直播|前瞻/.test(t) ||
      /\b(web event|fan art|contest|creator|livestream|developer notes)\b/i.test(t)) {
    return 'community';
  }
  if (/组合包|礼包|新装限时上架|新装.*上架|时装商店|时装|限时复刻上架|家具商店|主题家具|采购中心|商店/.test(t) ||
      /\b(outfits?|packs?\s+available|pack|bundle|new arrival|re-edition|crossover outfit|coral coast|ambience synesthesia|furniture(?:\s+set)?|shop|store)\b/i.test(t)) {
    // 防止 Story Collection 被误判为时装商店
    if (!/story collection/i.test(t)) return 'bp';
  }
  if (/寻访/.test(t) || /\b(headhunting|rate up|displayed operators)\b/i.test(t)) {
    return 'banner';
  }
  if (/签到|邮件赠礼|纪念活动|登录活动|累计签到/.test(t) ||
      /\b(sign-?in|login event|delicate grace)\b/i.test(t)) {
    return 'login';
  }
  if (/SideStory|故事集|复刻|限时活动|联动|感谢庆典|夏日嘉年华|活动/.test(t) ||
      /\b(sidestory|story collection|rerun|collab|event)\b/i.test(t)) {
    return 'event';
  }
  if (/组合包|礼包/.test(full)) return 'bp';
  if (/寻访/.test(full) && region === 'cn') return 'banner';
  if (/签到|邮件赠礼/.test(full)) return 'login';
  if (/SideStory|限时活动/i.test(full)) return 'event';
  return 'other';
}

/**
 * 仅从正文非价格行提取真实奖励/组合包内容，绝不编造。
 */
export function extractRewards(lines, { isPack = false } = {}) {
  const safeLines = (Array.isArray(lines) ? lines : String(lines || '').split('\n'))
    .map((l) => cleanSingleLine(l))
    .filter((l) => l && !/贩售价格|售价|原价|价格调整|限购|\bprice\b|\bcost\b/i.test(l));

  if (safeLines.length === 0) return null;
  const found = [];
  const push = (val) => {
    const v = cleanSingleLine(val);
    if (v && !found.includes(v)) found.push(v);
  };

  // 若有明确“主要奖励：”或“组合包内容：”或“Contents:”，优先提取其中的明确条目
  const joined = safeLines.join('\n');

  // 1) 活动干员
  for (const m of joined.matchAll(/活动干员\s*【([^】]+)】/g)) {
    push(`活动干员【${m[1]}】`);
  }
  for (const m of joined.matchAll(/\[([★]+:\s*[^\]]+)\]/g)) {
    push(m[1]);
  }
  // 2) 赠送头像
  for (const m of joined.matchAll(/赠送头像[：:]\s*[“「"']?([^”」"'*\s]+)[”」"']?(?:\s*[*×x]\s*\d+)?/g)) {
    push(`头像「${m[1]}」`);
  }
  // 3) 明确数量货币与道具（中文）
  const cnItemPatterns = [
    /十连(?:中坚)?寻访凭证\s*[*×x]\s*\d+/g,
    /(?<!十连(?:中坚)?)寻访凭证\s*[*×x]\s*\d+/g,
    /合成玉\s*[*×x]\s*\d+/g,
    /至纯源石\s*[*×x]\s*\d+/g,
    /高级资深干员特训邀请函\s*[*×x]\s*\d+/g,
    /(?<!高级)资深干员特训邀请函\s*[*×x]\s*\d+/g,
    /应急理智浓缩液\s*[*×x]\s*\d+/g,
    /招聘许可\s*[*×x]\s*\d+/g,
    /加急许可\s*[*×x]\s*\d+/g,
    /模组数据块\s*[*×x]\s*\d+/g,
    /龙门币\s*[*×x]\s*\d+/g,
    /家具零件\s*[*×x]\s*\d+/g,
    /家具【[^】]+】\s*(?:[*×x]\s*\d+)?/g,
  ];
  for (const re of cnItemPatterns) {
    const matches = joined.match(re);
    if (matches) {
      for (const hit of matches) push(hit.replace(/\s+/g, ''));
    }
  }

  // 4) 明确数量货币与道具（英文）
  const enItemPatterns = [
    /Originite Prime\s*[*×x]\s*\d+/gi,
    /Orundum\s*[*×x]\s*\d+/gi,
    /Ten-?roll(?:\s+Kernel)?\s+Headhunting Permit\s*[*×x]\s*\d+/gi,
    /Headhunting Permit\s*[*×x]\s*\d+/gi,
    /Recruitment Permit\s*[*×x]\s*\d+/gi,
    /Module Data Block\s*[*×x]\s*\d+/gi,
    /Icon\s*'[^']+'\s*[*×x]\s*\d+/gi,
  ];
  for (const re of enItemPatterns) {
    const matches = joined.match(re);
    if (matches) {
      for (const hit of matches) push(hit.replace(/\s+/g, ' '));
    }
  }

  // 5) 若是“主要奖励：”/“组合包内容：”/“REWARDS:”但上面未命中数值，截取简洁真实原文（跳过泛泛“机会获取”）
  if (found.length === 0) {
    const summaryLine = safeLines.find((l) => /^(?:主要奖励|组合包内容|奖励内容|REWARDS?|CONTENTS?)[：:]/i.test(l));
    if (summaryLine) {
      const value = summaryLine.replace(/^(?:主要奖励|组合包内容|奖励内容|REWARDS?|CONTENTS?)[：:]\s*/i, '').trim();
      if (value && value.length <= 120) push(value);
    } else if (!isPack) {
      const unlockLine = safeLines.find((l) => /可解锁([^，。；;]{2,28}(?:、[^，。；;]{2,28}){0,3})/.test(l));
      if (unlockLine) {
        const m = unlockLine.match(/可解锁([^。；;]+)/);
        if (m && m[1]) push(m[1].replace(/等奖励$/, '').trim().slice(0, 80));
      }
    }
  }

  return found.length > 0 ? found.slice(0, 8).join('、') : null;
}

function normalizeTitleKey(title) {
  return cleanSingleLine(title)
    .toLowerCase()
    .replace(/\[(?:活动预告|跨年欢庆寻访|限定寻访[^\]]*|明日方舟)\]/g, '')
    .replace(/(?:限时开启|即将开启|现已开启|开启|limited-?time event open|event open|open at the|at the outfit store|for a limited time)$/gi, '')
    .replace(/[「」『』《》【】\[\]()（）"'“”‘’•·:：!！?？,，、\s\-–—~～]/g, '')
    .trim();
}

function prettifyGlobalTitle(raw) {
  const cleaned = cleanSingleLine(raw);
  if (!cleaned) return '';
  const letters = cleaned.match(/[A-Za-z]/g) || [];
  const uppers = cleaned.match(/[A-Z]/g) || [];
  if (letters.length === 0 || uppers.length / letters.length < 0.75) {
    return cleaned;
  }
  const words = cleaned.split(/\s+/);
  return words
    .map((word, idx) => {
      const match = word.match(/^([^A-Za-z0-9]*)([A-Za-z0-9'\-]+)([^A-Za-z0-9]*)$/);
      if (!match) return word;
      const [, pre, core, post] = match;
      const upper = core.toUpperCase();
      if (GL_PRESERVE_UPPER.has(upper)) return `${pre}${upper}${post}`;
      const lower = core.toLowerCase();
      if (lower === 'sidestory') return `${pre}SideStory${post}`;
      if (lower === 'arknights') return `${pre}Arknights${post}`;
      if (lower === 'x' && idx > 0 && idx < words.length - 1) return `${pre}×${post}`;
      if (idx > 0 && GL_SMALL_WORDS.has(lower)) return `${pre}${lower}${post}`;
      return `${pre}${lower.replace(/(?:^|[-'])\w/g, (c) => c.toUpperCase())}${post}`;
    })
    .join(' ');
}

function cleanCnSectionTitle(raw) {
  return cleanSingleLine(raw)
    .replace(/^[一二三四五六七八九十]+[、.．]\s*/, '')
    .replace(/(?:限时)?即将开启$|开启$/, '')
    .trim();
}

function makeEvent({
  id,
  region,
  title,
  category,
  startTime = null,
  endTime = null,
  subtitle = '',
  description = '',
  bannerImage = null,
  sourceUrl = null,
  sourceId = null,
  links = [],
  tags = [],
  timeNote = null,
  rewards = null,
}) {
  const safeStart = startTime || null;
  const safeEnd = endTime || null;
  const safeLinks = Array.isArray(links) ? links.filter((l) => l && isValidExternalLink(l.url)) : [];
  const cleanTitle = cleanSingleLine(title);
  const cleanSub = cleanSingleLine(subtitle);
  const cleanDesc = stripEmoji(String(description || ''))
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 600);
  const cleanNote = timeNote ? cleanSingleLine(timeNote) : null;
  const cleanRewards = rewards ? cleanSingleLine(rewards) : null;

  const ev = {
    id,
    gameId: 'arknights',
    region,
    title: cleanTitle,
    category: normalizeCategory(category),
    startTime: safeStart,
    endTime: safeEnd,
    isLongTerm: isLongTermEvent(safeStart, safeEnd),
    isManual: false,
    subtitle: cleanSub,
    description: cleanDesc,
    bannerImage: bannerImage && isValidImageUrl(bannerImage) ? bannerImage : null,
    sourceUrl: sourceUrl || (safeLinks[0]?.url ?? null),
    sourceId: sourceId != null ? String(sourceId) : null,
    tags: [...new Set(tags.map((t) => cleanSingleLine(t)).filter(Boolean))],
    timeNote: cleanNote,
    rewards: cleanRewards,
  };
  if (safeLinks.length > 0) ev.links = safeLinks;
  return ev;
}

/**
 * 拆分 CN 多活动预告中 “四、...组合包限时上架” 下的多个独立 [xxx组合包] 条目。
 */
function splitCnPackSubItems(secLines) {
  const subItems = [];
  let current = null;
  for (const line of secLines) {
    const packHeader = line.match(/^\[([^\]]+(?:组合包|礼包)[^\]]*)\]/);
    if (packHeader) {
      if (current) subItems.push(current);
      current = { title: packHeader[1].trim(), lines: [line] };
      continue;
    }
    if (current) {
      current.lines.push(line);
    }
  }
  if (current) subItems.push(current);
  // 只有当至少 2 个子项各自带“售卖时间：”时才拆分，避免误拆说明段落
  const withTime = subItems.filter((it) => it.lines.some((l) => /售卖时间[：:]/.test(l)));
  return withTime.length >= 2 ? withTime : [];
}

function parseCnItem(item, now) {
  const sourceUrl = item.url || (item.id ? `https://ak.hypergryph.com/news/${encodeURIComponent(item.id)}` : null);
  const refTimeMs = Number.isFinite(item.displayTimeMs) ? item.displayTimeMs : now;
  const articleHtml = item.html ? extractCnArticleHtml(item.html, item.brief) : '';
  const tokens = articleHtml ? tokenizeArticleHtml(articleHtml) : [];
  const allTextLines = tokens.length > 0
    ? tokens.filter((t) => t.type === 'p').map((t) => t.text)
    : htmlToText(item.brief || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const fullText = allTextLines.join('\n');

  if (isNoiseTitle(item.title, { region: 'cn', brief: item.brief, htmlText: fullText })) {
    return { events: [], version: null };
  }

  const allImages = tokens.filter((t) => t.type === 'img').map((t) => t.src);
  const defaultBanner = item.cover || allImages[0] || null;
  const links = extractLinksFromTextAndHtml(articleHtml, fullText, sourceUrl);

  // 检查是否为版本更新停机维护公告
  const isMaint = /版本更新停机维护|停机维护/.test(item.title);
  if (isMaint) {
    let timeRaw = '';
    for (let i = 0; i < allTextLines.length; i++) {
      const l = allTextLines[i];
      const inline = l.match(/^(?:维护时间|停机时间)[：:]\s*(.+)$/);
      if (inline) {
        timeRaw = inline[1].trim();
        break;
      }
      if (/^(?:维护时间|停机时间)[：:]\s*$/.test(l) && allTextLines[i + 1]) {
        timeRaw = allTextLines[i + 1].trim();
        break;
      }
    }
    const tr = parseDateTimeRange(timeRaw, { region: 'cn', refTimeMs });
    const titleVer = item.title.match(/(\d+\.\d+(?:\.\d+)?)\s*版本/);
    const cleanTitle = cleanSingleLine(item.title).replace(/^\[明日方舟\]\s*/, '');
    const version = /版本更新/.test(item.title)
      ? {
          number: titleVer ? titleVer[1] : null,
          name: cleanTitle,
          title: cleanSingleLine(item.title),
          startTime: tr.startTime,
          endTime: tr.endTime,
        }
      : null;
    const ev = makeEvent({
      id: `arknights:cn:${item.id}`,
      region: 'cn',
      title: cleanTitle,
      category: 'version',
      startTime: tr.startTime,
      endTime: tr.endTime,
      subtitle: tr.timeNote ? `维护窗口：${tr.timeNote}` : '停机维护公告',
      description: allTextLines.slice(0, 8).join('\n'),
      bannerImage: defaultBanner,
      sourceUrl,
      sourceId: item.id,
      links,
      tags: ['停机维护', ...(/版本更新/.test(item.title) ? ['版本更新'] : [])],
      timeNote: tr.timeNote,
      rewards: extractRewards(allTextLines),
    });
    return { events: [ev], version };
  }

  // 检查是否包含 “一、...”、“二、...” 多活动预告段落
  const sections = [];
  let pendingImg = null;
  let current = null;
  const headingRe = /^[一二三四五六七八九十]+[、.．]\s*(.+)$/;

  for (const tok of tokens) {
    if (tok.type === 'img') {
      if (current && !current.image) {
        current.image = tok.src;
      } else {
        pendingImg = tok.src;
      }
      continue;
    }
    if (headingRe.test(tok.text)) {
      if (current) sections.push(current);
      current = {
        rawHeading: tok.text,
        title: cleanCnSectionTitle(tok.text),
        lines: [],
        image: pendingImg || null,
      };
      pendingImg = null;
    } else if (current) {
      if (!/^更多活动内容请持续关注|^【明日方舟】运营组$|^\d{4}年\d{1,2}月\d{1,2}日$/.test(tok.text)) {
        current.lines.push(tok.text);
      }
    }
  }
  if (current) sections.push(current);

  if (sections.length >= 2) {
    const out = [];
    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i];
      const secText = sec.lines.join('\n');
      const secCategory = classifyCategory(sec.title, secText, 'cn');
      const secBanner = sec.image || defaultBanner;

      // 若是商店组合包集合段落且含多个带售卖时间的子组合包，优先拆出独立条目
      if (secCategory === 'bp') {
        const packSubs = splitCnPackSubItems(sec.lines);
        if (packSubs.length >= 2) {
          for (let j = 0; j < packSubs.length; j++) {
            const pk = packSubs[j];
            const pkTimeLine = pk.lines.find((l) => /售卖时间[：:]/.test(l)) || '';
            const pkTimeRaw = pkTimeLine.replace(/^.*售卖时间[：:]\s*/, '').trim();
            const pkTr = parseDateTimeRange(pkTimeRaw, { region: 'cn', refTimeMs });
            const pkLinks = extractLinksFromTextAndHtml('', pk.lines.join('\n'), sourceUrl);
            out.push(
              makeEvent({
                id: `arknights:cn:${item.id}:s${i + 1}:p${j + 1}`,
                region: 'cn',
                title: pk.title,
                category: 'bp',
                startTime: pkTr.startTime,
                endTime: pkTr.endTime,
                subtitle: sec.title,
                description: pk.lines.slice(0, 6).join('\n'),
                bannerImage: secBanner,
                sourceUrl,
                sourceId: item.id,
                links: pkLinks,
                tags: ['组合包', '限时上架'],
                timeNote: pkTr.timeNote,
                rewards: extractRewards(pk.lines, { isPack: true }),
              }),
            );
          }
          continue;
        }
      }

      // 优先查找段落级时间行
      const timeLine = sec.lines.find((l) => /^(?:◆\s*)?(?:活动时间|开放时间|售卖时间|家具商店售卖时间|征集时间|投稿时间)[：:]/.test(l)) || '';
      const timeRaw = timeLine.replace(/^(?:◆\s*)?(?:活动时间|开放时间|售卖时间|家具商店售卖时间|征集时间|投稿时间)[：:]\s*/, '').trim();
      const tr = parseDateTimeRange(timeRaw, { region: 'cn', refTimeMs });
      // 跳过多活动预告里无时间线的纯系统优化/QoL 说明段
      if (!tr.startTime && !tr.endTime && secCategory === 'other') continue;
      if (!tr.startTime && !tr.endTime && /信赖获取提升|采购中心.*可兑换内容追加/.test(sec.title)) continue;
      const unlockLine = sec.lines.find((l) => /^(?:解锁条件|参与条件)[：:]/.test(l)) || '';
      const tags = [];
      if (/复刻/.test(sec.title)) tags.push('复刻');
      if (/SideStory/i.test(sec.title)) tags.push('SideStory');
      if (secCategory === 'banner') tags.push('寻访');
      if (secCategory === 'login') tags.push('签到福利');
      if (secCategory === 'bp') tags.push(/时装|新装/.test(sec.title) ? '时装' : /家具/.test(sec.title) ? '家具' : '商店');

      const descLines = sec.lines.filter((l) => l !== timeLine);
      const secLinks = extractLinksFromTextAndHtml('', secText, sourceUrl);
      out.push(
        makeEvent({
          id: `arknights:cn:${item.id}:s${i + 1}`,
          region: 'cn',
          title: sec.title,
          category: secCategory,
          startTime: tr.startTime,
          endTime: tr.endTime,
          subtitle: unlockLine || (sec.title.includes('复刻') ? '限时复刻' : ''),
          description: descLines.slice(0, 8).join('\n'),
          bannerImage: secBanner,
          sourceUrl,
          sourceId: item.id,
          links: secLinks,
          tags,
          timeNote: tr.timeNote,
          rewards: extractRewards(sec.lines, { isPack: secCategory === 'bp' }),
        }),
      );
    }
    return { events: out, version: null };
  }

  // 单条活动/寻访/网页/创作征集公告
  const timeLine = allTextLines.find((l) => /^(?:活动时间|开放时间|售卖时间|征集时间|投稿时间|时间)[：:]/.test(l)) || '';
  const timeRaw = timeLine
    ? timeLine.replace(/^(?:活动时间|开放时间|售卖时间|征集时间|投稿时间|时间)[：:]\s*/, '').trim()
    : (fullText.match(/(?:活动时间|开放时间)[：:]\s*([^\n]+)/)?.[1] || '');
  const tr = parseDateTimeRange(timeRaw, { region: 'cn', refTimeMs });
  const category = classifyCategory(item.title, fullText, 'cn');
  const cleanTitle = cleanSingleLine(item.title)
    .replace(/^\[活动预告\]\s*/, '')
    .replace(/即将开启$/, '')
    .trim();
  const tags = [];
  if (category === 'banner') tags.push('寻访');
  if (category === 'community') tags.push(/网页/.test(cleanTitle) ? '网页活动' : '社区');
  if (/复刻/.test(cleanTitle)) tags.push('复刻');
  if (/联动/.test(cleanTitle) || /×/.test(cleanTitle)) tags.push('联动');

  return {
    events: [
      makeEvent({
        id: `arknights:cn:${item.id}`,
        region: 'cn',
        title: cleanTitle,
        category,
        startTime: tr.startTime,
        endTime: tr.endTime,
        subtitle: tr.timeNote || (item.author ? item.author : ''),
        description: allTextLines.filter((l) => l !== timeLine).slice(0, 8).join('\n'),
        bannerImage: defaultBanner,
        sourceUrl,
        sourceId: item.id,
        links,
        tags,
        timeNote: tr.timeNote,
        rewards: extractRewards(allTextLines, { isPack: category === 'bp' }),
      }),
    ],
    version: null,
  };
}

function parseGlobalItem(item, now) {
  const sourceUrl = item.url || null;
  const refTimeMs = Number.isFinite(item.displayTimeMs) ? item.displayTimeMs : now;
  const rawTitle = cleanSingleLine(item.title);
  const container = item.html ? extractGlobalContainer(item.html) : { headTitle: '', contentHtml: '', bannerImage: null, isImageOnly: true };
  const tokens = container.contentHtml ? tokenizeArticleHtml(container.contentHtml) : [];
  const lines = tokens.filter((t) => t.type === 'p').map((t) => t.text);
  const fullText = lines.join('\n');

  if (isNoiseTitle(rawTitle, { region: 'global', group: item.group, htmlText: fullText })) {
    return { events: [], version: null };
  }

  const links = extractLinksFromTextAndHtml(container.contentHtml, fullText, sourceUrl);
  const defaultBanner = container.bannerImage || tokens.find((t) => t.type === 'img')?.src || item.cover || null;

  // 若为纯图片横幅公告（如 1677/1674/1703/1672），保留为带封面与发布日期的条目，后续去重会合并封面到文字详情版
  if (container.isImageOnly || lines.length === 0) {
    const title = prettifyGlobalTitle(rawTitle);
    const category = classifyCategory(title, '', 'global');
    const inferredDate = item.displayTimeMs
      ? (() => {
          const ref = getRefYearMonth(item.displayTimeMs, 0);
          return toOffsetIso(ref.year, ref.month, ref.day, 0, 0, 0, GL_DEFAULT_TZ_OFFSET);
        })()
      : null;
    const isMaint = category === 'version';
    return {
      events: [
        makeEvent({
          id: `arknights:global:${item.id}`,
          region: 'global',
          title,
          category,
          startTime: inferredDate,
          endTime: null,
          subtitle: isMaint ? 'Maintenance notice' : 'Banner announcement',
          description: '',
          bannerImage: defaultBanner,
          sourceUrl,
          sourceId: item.id,
          links,
          tags: [category === 'banner' ? 'Headhunting' : category === 'bp' ? 'Outfit' : 'Global'],
          timeNote: inferredDate ? `Announced ${inferredDate.slice(0, 10)}` : null,
          rewards: null,
        }),
      ],
      version: null,
    };
  }

  // 解析国际服 01 / 02 / 03 分段
  const secHeadingRe = /^(?:0?[1-9]|[1-9]\d)\s+(.+)$/;
  const sections = [];
  let pendingImg = null;
  let current = null;

  for (const tok of tokens) {
    if (tok.type === 'img') {
      if (current && !current.image) current.image = tok.src;
      else pendingImg = tok.src;
      continue;
    }
    const hm = tok.text.match(secHeadingRe);
    if (hm) {
      if (current) sections.push(current);
      current = {
        rawHeading: hm[1].trim(),
        title: prettifyGlobalTitle(hm[1].trim()),
        lines: [],
        image: pendingImg || null,
      };
      pendingImg = null;
    } else if (current) {
      current.lines.push(tok.text);
    }
  }
  if (current) sections.push(current);

  if (sections.length >= 1) {
    const out = [];
    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i];
      const secText = sec.lines.join('\n');
      const secCategory = classifyCategory(sec.title, secText, 'global');
      const timeLine = sec.lines.find((l) => /^(?:EVENT\s+STAGES?\s+)?DURATION\s*:/i.test(l)) || '';
      const timeRaw = timeLine.replace(/^(?:EVENT\s+STAGES?\s+)?DURATION\s*:\s*/i, '').trim();
      const tr = parseDateTimeRange(timeRaw, { region: 'global', refTimeMs });
      // 跳过无时间线的纯系统优化/QoL 说明段
      if (!tr.startTime && !tr.endTime && secCategory === 'other') continue;
      const unlockLine = sec.lines.find((l) => /^UNLOCK REQUIREMENT\s*:/i.test(l)) || '';
      const tags = [];
      if (/rerun/i.test(sec.title)) tags.push('Rerun');
      if (/sidestory/i.test(sec.title)) tags.push('SideStory');
      if (/story collection/i.test(sec.title)) tags.push('Story Collection');
      if (secCategory === 'banner') tags.push('Headhunting');
      if (secCategory === 'login') tags.push('Sign-In');
      if (secCategory === 'bp') tags.push(/outfit/i.test(sec.title) ? 'Outfit' : /furniture/i.test(sec.title) ? 'Furniture' : 'Pack');

      const secLinks = extractLinksFromTextAndHtml('', secText, sourceUrl);
      out.push(
        makeEvent({
          id: `arknights:global:${item.id}:s${i + 1}`,
          region: 'global',
          title: sec.title,
          category: secCategory,
          startTime: tr.startTime,
          endTime: tr.endTime,
          subtitle: unlockLine || (tr.timeNote || ''),
          description: sec.lines.filter((l) => l !== timeLine).slice(0, 8).join('\n'),
          bannerImage: sec.image || defaultBanner,
          sourceUrl,
          sourceId: item.id,
          links: secLinks,
          tags,
          timeNote: tr.timeNote,
          rewards: extractRewards(sec.lines, { isPack: secCategory === 'bp' }),
        }),
      );
    }
    return { events: out, version: null };
  }

  // 兜底：无编号段落的国际服文本公告
  const timeLine = lines.find((l) => /^(?:EVENT\s+STAGES?\s+)?DURATION\s*:/i.test(l)) || '';
  const timeRaw = timeLine.replace(/^(?:EVENT\s+STAGES?\s+)?DURATION\s*:\s*/i, '').trim();
  const tr = parseDateTimeRange(timeRaw, { region: 'global', refTimeMs });
  const title = prettifyGlobalTitle(container.headTitle || rawTitle);
  const category = classifyCategory(title, fullText, 'global');

  return {
    events: [
      makeEvent({
        id: `arknights:global:${item.id}`,
        region: 'global',
        title,
        category,
        startTime: tr.startTime,
        endTime: tr.endTime,
        subtitle: tr.timeNote || '',
        description: lines.filter((l) => l !== timeLine).slice(0, 8).join('\n'),
        bannerImage: defaultBanner,
        sourceUrl,
        sourceId: item.id,
        links,
        tags: [],
        timeNote: tr.timeNote,
        rewards: extractRewards(lines, { isPack: category === 'bp' }),
      }),
    ],
    version: null,
  };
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

function areSimilarTitles(a, b) {
  const sa = cleanSingleLine(a);
  const sb = cleanSingleLine(b);
  const ka = normalizeTitleKey(sa);
  const kb = normalizeTitleKey(sb);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  // 区分同一系列下的“新装”与“复刻”/“New Arrival”与“Re-Edition”
  const isRerunA = /复刻|re-?edition|rerun/i.test(sa);
  const isRerunB = /复刻|re-?edition|rerun/i.test(sb);
  if (isRerunA !== isRerunB) return false;
  // 若两边均包含“系列”，须完整标题一致（避免不同系列动作被合并）
  if (/系列/.test(sa) && /系列/.test(sb)) return false;
  // 提取核心方舟标题【xxx】或「xxx」比较（如 跨年欢庆·同心）
  const extractCore = (s) => {
    const m = s.match(/[【「]([^】」]{4,})[】」]/);
    return m ? normalizeTitleKey(m[1]) : '';
  };
  const ca = extractCore(sa);
  const cb = extractCore(sb);
  if (ca && cb && ca === cb) return true;
  return false;
}

/**
 * 合并重复活动（如独立卡池公告与预告合集、国际服纯图横幅与文字详情版），保留更完整字段与全部外链。
 */
export function deduplicateEvents(events) {
  const result = [];

  for (const ev of events) {
    const idx = result.findIndex((existing) => {
      if (areSimilarTitles(existing.title, ev.title)) {
        const sameCategory = existing.category === ev.category;
        const sameWindow = Boolean(existing.startTime && ev.startTime && existing.endTime && ev.endTime) &&
          existing.startTime === ev.startTime &&
          existing.endTime === ev.endTime;
        const oneUndated = !existing.endTime || !ev.endTime;
        return sameCategory && (sameWindow || oneUndated || existing.startTime === ev.startTime);
      }
      // 国际服纯图横幅与文字详情子段合并（如 "Deterministic Chaos" ⊆ "Limited-Time Headhunting Open – Deterministic Chaos"）
      if (!existing.endTime !== !ev.endTime) {
        const undated = !existing.endTime ? existing : ev;
        const dated = existing.endTime ? existing : ev;
        const categoryCompat = undated.category === dated.category || undated.category === 'other';
        if (categoryCompat) {
          const ku = normalizeTitleKey(undated.title);
          const kd = normalizeTitleKey(dated.title);
          if (ku.length >= 10 && kd.includes(ku)) {
            return true;
          }
        }
      }
      return false;
    });

    if (idx === -1) {
      result.push(ev);
      continue;
    }

    const prev = result[idx];
    const preferNext =
      (!prev.endTime && Boolean(ev.endTime)) ||
      (prev.endTime && ev.endTime && (ev.description || '').length > (prev.description || '').length);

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

    const merged = {
      ...base,
      startTime: base.startTime || extra.startTime,
      endTime: base.endTime || extra.endTime,
      isLongTerm: isLongTermEvent(base.startTime || extra.startTime, base.endTime || extra.endTime),
      description: (base.description || '').length >= (extra.description || '').length
        ? base.description
        : extra.description,
      bannerImage: extra.bannerImage && (!base.endTime || !base.bannerImage)
        ? extra.bannerImage
        : (base.bannerImage || extra.bannerImage),
      sourceUrl: base.sourceUrl || extra.sourceUrl,
      rewards: base.rewards || extra.rewards,
      timeNote: base.timeNote || extra.timeNote,
      tags: [...new Set([...(base.tags || []), ...(extra.tags || [])])],
    };
    if (mergedLinks.length > 0) merged.links = mergedLinks;
    result[idx] = merged;
  }

  return result;
}

/**
 * 解析明日方舟公告数据为统一的 GameEvent 列表。
 * @param {{ items?: object[], region?: 'cn'|'global', warnings?: string[], now?: number }} input
 * @returns {{ events: object[], version: object|null, warnings: string[] }}
 */
export function parseArknightsAnnouncements({
  items = [],
  region = 'cn',
  warnings: initialWarnings = [],
  now = Date.now(),
} = {}) {
  const safeRegion = region === 'global' ? 'global' : 'cn';
  const warnings = Array.isArray(initialWarnings) ? [...initialWarnings] : [];

  if (!Array.isArray(items) || items.length === 0) {
    warnings.push('明日方舟公告列表为空，未能解析出任何活动');
    return { events: [], version: null, warnings };
  }

  const rawEvents = [];
  let version = null;

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const parsed = safeRegion === 'global'
      ? parseGlobalItem(item, now)
      : parseCnItem(item, now);
    if (parsed.events.length > 0) rawEvents.push(...parsed.events);
    if (!version && parsed.version) version = parsed.version;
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
