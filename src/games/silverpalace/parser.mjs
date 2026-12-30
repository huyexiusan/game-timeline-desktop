/**
 * 白银之城 (Silver Palace) 官方公告解析器。
 * 合并 news_list 与 news_detail，提取版本周期、卡池（限时剧目/限时独白）、
 * 限时活动、福利补给/补偿、侦探行令/特惠礼包、社区信笺与招募等结构化 GameEvent。
 */
import { isLongTermEvent, normalizeCategory } from '../../schema.mjs';
import { buildSilverPalaceDetailPageUrl } from './fetcher.mjs';

const TIMEZONE_OFFSET = '+08:00';

const NOISE_TITLE_PATTERNS = [
  /违规账号处罚公示/,
  /防沉迷系统说明/,
  /公平运营声明/,
  /BIOS说明指引/,
  /公测常见问题/,
  /PlayStation.*常见问题/i,
  /招募FAQ/,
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
  times: '×',
});

/**
 * 去除 Emoji 与变体选择符（保留 © / ® / ™ 等非图形符号）。
 */
export function stripEmoji(input) {
  if (!input || typeof input !== 'string') return '';
  return input
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * 解码常见 HTML 实体（支持数字实体与双重转义）。
 */
export function decodeHtmlEntities(input) {
  if (!input || typeof input !== 'string') return '';
  let out = input;
  for (let pass = 0; pass < 2; pass++) {
    const next = out.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity) => {
      if (entity[0] === '#') {
        const code =
          entity[1] === 'x' || entity[1] === 'X'
            ? parseInt(entity.slice(2), 16)
            : parseInt(entity.slice(1), 10);
        if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
          return String.fromCodePoint(code);
        }
        return match;
      }
      const lower = entity.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)
        ? NAMED_ENTITIES[lower]
        : match;
    });
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * 将公告 HTML 转为保留段落换行、去除标签与 Emoji 的纯文本。
 */
export function htmlToText(html) {
  if (!html || typeof html !== 'string') return '';
  const decoded = decodeHtmlEntities(html);
  const stripped = decoded
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h[1-6]|div|tr|summary|details|section)>/gi, '\n')
    .replace(/<p\b[^>]*>/gi, '\n')
    .replace(/<h[1-6]\b[^>]*>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
  return stripEmoji(stripped);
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

function unixSecondsToOffsetIso(sec) {
  const n = Number(sec);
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
export function parseDateTime(raw, { isEnd = false, defaultYear = null } = {}) {
  if (!raw || typeof raw !== 'string') return null;
  const text = decodeHtmlEntities(raw).replace(/<[^>]+>/g, '').trim();
  if (!text) return null;

  let m = text.match(/(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?(?:[ T]*(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (m) {
    const [, y, mo, d, h, mi, s] = m;
    if (h === undefined) {
      return isEnd ? toOffsetIso(y, mo, d, 23, 59, 59) : toOffsetIso(y, mo, d, 0, 0, 0);
    }
    return toOffsetIso(y, mo, d, h, mi, s ?? 0);
  }

  if (defaultYear) {
    m = text.match(/(\d{1,2})月(\d{1,2})日(?:[ T]*(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
    if (m) {
      const [, mo, d, h, mi, s] = m;
      if (h === undefined) {
        return isEnd
          ? toOffsetIso(defaultYear, mo, d, 23, 59, 59)
          : toOffsetIso(defaultYear, mo, d, 0, 0, 0);
      }
      return toOffsetIso(defaultYear, mo, d, h, mi, s ?? 0);
    }
  }
  return null;
}

function getFallbackStart(ann) {
  return unixSecondsToOffsetIso(ann?.show_time) || parseDateTime(ann?.publish_date, { isEnd: false }) || null;
}

function getPublishYear(ann) {
  const pub = String(ann?.publish_date || '');
  const m = pub.match(/^(\d{4})-/);
  if (m) return Number(m[1]);
  const iso = unixSecondsToOffsetIso(ann?.show_time);
  return iso ? Number(iso.slice(0, 4)) : null;
}

function isValidExternalLink(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  if (/\.(?:png|jpe?g|webp|gif|svg)(?:\?|$)/i.test(trimmed)) return false;
  return true;
}

function inferLinkLabel(url, anchorText = '') {
  const cleanText = stripEmoji(String(anchorText || ''))
    .replace(/^[<>《》【】\[\]\s]+|[<>《》【】\[\]\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const looksLikeUrl = /^https?:\/\//i.test(cleanText);
  if (cleanText && !looksLikeUrl && cleanText.length <= 16) {
    return cleanText;
  }

  let host = '';
  let path = '';
  try {
    const parsed = new URL(url);
    host = parsed.hostname.toLowerCase();
    path = `${parsed.pathname}${parsed.search}`.toLowerCase();
  } catch {
    return '相关链接';
  }

  if (host.includes('survey.')) return '招募问卷';
  if (path.includes('charge-reward')) return '充值返还查询';
  if (host.includes('bilibili.com')) return 'B站';
  if (host.includes('weibo.com')) return '微博';
  if (host.includes('taptap')) return 'TapTap';
  return host.replace(/^www\./, '');
}

/**
 * 从公告 HTML 提取所有安全外部直链（<a href> 与正文直链），去重后返回 { label, url }[]。
 */
export function extractLinks(html) {
  if (!html || typeof html !== 'string') return [];
  const decoded = decodeHtmlEntities(html);
  const seen = new Set();
  const out = [];

  const push = (rawUrl, rawLabel = '') => {
    const url = String(rawUrl || '').trim().replace(/[.,;。，；）】)]+$/, '');
    if (!isValidExternalLink(url) || seen.has(url)) return;
    seen.add(url);
    out.push({ label: inferLinkLabel(url, rawLabel), url });
  };

  for (const am of decoded.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = am[1] || '';
    const text = (am[2] || '').replace(/<[^>]+>/g, '').trim();
    const hrefMatch = attrs.match(/href\s*=\s*["'](https?:\/\/[^"']+)["']/i);
    if (hrefMatch) {
      push(hrefMatch[1], text);
    }
  }

  if (out.length === 0) {
    for (const pm of decoded.matchAll(/https?:\/\/[^\s"'<>）)]+/gi)) {
      push(pm[0]);
    }
  }

  return out.slice(0, 8);
}

function extractFirstImage(html) {
  if (!html || typeof html !== 'string') return null;
  const decoded = decodeHtmlEntities(html);
  const m = decoded.match(/<img[^>]+src=["']([^"']+)["']/i);
  return m ? m[1].trim() : null;
}

function resolveVersionAnchor(text, versionCtx, edge) {
  if (!text || !versionCtx) return null;
  if (edge === 'start') {
    const m = text.match(/(\d+\.\d+)\s*版本更新后/);
    if (m) {
      if (!versionCtx.number || m[1] === versionCtx.number) {
        return versionCtx.startTime || null;
      }
      return null;
    }
    if (/服务器开放后|版本更新后|公测开启后/.test(text)) {
      return versionCtx.startTime || null;
    }
  } else {
    const m = text.match(/(\d+\.\d+)\s*版本结束前/);
    if (m) {
      if (versionCtx.number && m[1] === versionCtx.number) {
        return versionCtx.endTime || null;
      }
      return null;
    }
    if (/版本结束前|版本更新维护前/.test(text)) {
      return versionCtx.endTime || null;
    }
  }
  return null;
}

function parseTimeRange(raw, versionCtx = null, defaultYear = null) {
  const cleaned = stripEmoji(decodeHtmlEntities(raw || '').replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return { startTime: null, endTime: null, timeNote: null, isPermanent: false };
  }

  if (/长期开放|长期有效|永久开放|常驻开放/.test(cleaned)) {
    const startTime =
      parseDateTime(cleaned, { isEnd: false, defaultYear }) ||
      resolveVersionAnchor(cleaned, versionCtx, 'start') ||
      null;
    return { startTime, endTime: null, timeNote: cleaned, isPermanent: true };
  }

  // 支持 `~` / `～` / `–` / `—` / `至` 或日期/时间/右括号后的 `-`
  const parts = cleaned.split(/\s*(?:[~～–—]|至)\s*|(?<=[\s）)])-\s+|\s+-(?=\s)/);
  if (parts.length >= 2) {
    const leftRaw = parts[0].trim();
    const rightRaw = parts.slice(1).join(' - ').trim();
    const startTime =
      parseDateTime(leftRaw, { isEnd: false, defaultYear }) ||
      resolveVersionAnchor(leftRaw, versionCtx, 'start') ||
      null;
    const endTime =
      parseDateTime(rightRaw, { isEnd: true, defaultYear }) ||
      resolveVersionAnchor(rightRaw, versionCtx, 'end') ||
      null;
    return {
      startTime,
      endTime,
      timeNote: cleaned,
      isPermanent: !endTime && /长期|永久/.test(rightRaw),
    };
  }

  if (/前\s*$|截至/.test(cleaned)) {
    const endTime =
      parseDateTime(cleaned, { isEnd: true, defaultYear }) ||
      resolveVersionAnchor(cleaned, versionCtx, 'end') ||
      null;
    return { startTime: null, endTime, timeNote: cleaned, isPermanent: false };
  }

  const singleStart =
    parseDateTime(cleaned, { isEnd: false, defaultYear }) ||
    resolveVersionAnchor(cleaned, versionCtx, 'start') ||
    null;
  if (singleStart) {
    return { startTime: singleStart, endTime: null, timeNote: cleaned, isPermanent: true };
  }

  return { startTime: null, endTime: null, timeNote: cleaned, isPermanent: false };
}

function normalizeRewardToken(raw) {
  return stripEmoji(String(raw || ''))
    .replace(/^[「【]([^」】]+)[」】](?=\s*[×xX*])/, '$1')
    .replace(/\s*[×xX*]\s*(\d+)/g, '*$1')
    .replace(/\s+/g, '')
    .trim();
}

/**
 * 从奖励相关文本提取真实道具/奖励（跳过兑换消耗、售价与非奖励描述）。
 */
export function extractRewards(text, { mode = 'general' } = {}) {
  if (!text || typeof text !== 'string') return null;

  let targetText = text;
  if (mode === 'compensation') {
    const chunks = [];
    for (const m of text.matchAll(/补偿[：:][\s\S]{0,120}?(?=(?:补偿将在|■|◇|\n{2}|$))/g)) {
      chunks.push(m[0]);
    }
    if (chunks.length === 0) return null;
    targetText = chunks.join('\n');
  } else if (mode === 'letter') {
    const m = text.match(/※\s*发放时间及内容([\s\S]{0,300}?)(?=※|◇|$)/);
    if (!m) return null;
    targetText = m[1];
  } else if (mode === 'prizePool') {
    const m = text.match(/奖池包含以下奖励[：:]\s*([^\n]+)/);
    if (m) targetText = m[1];
  } else if (mode === 'general') {
    const totalMatch = text.match(/总计发放内容[：:]\s*([^\n]+)/);
    if (totalMatch) targetText = totalMatch[1];
  }

  // 排除兑换比例/消耗分句（如“「哲人石」*90可兑换「流光之钥」*1。”），避免误删同句后面的真实奖励
  const safeLines = targetText
    .split(/(?:\n|(?<=[。；;]))/)
    .filter((l) => !/可兑换|购买精力|所需反应釜晶体|售价|原价/.test(l));
  const safeText = safeLines.join('\n');
  if (!safeText.trim()) return null;

  const found = [];
  const pushUnique = (val) => {
    const v = stripEmoji(String(val || '')).trim();
    if (v && !found.includes(v)) found.push(v);
  };

  // 数量型核心道具/抽卡资源
  const qtyPatterns = [
    /[「【]?反应釜晶体[」】]?\s*[×xX*]\s*\d+/g,
    /[「【]?审视弹[」】]?\s*[×xX*]\s*\d+/g,
    /[「【]?解谜弹[」】]?\s*[×xX*]\s*\d+/g,
    /[「【]?演绎弹[」】]?\s*[×xX*]\s*\d+/g,
    /[「【]?稳定剂[」】]?\s*[×xX*]\s*\d+/g,
    /[「【]?行令谜题集[」】]?\s*[×xX*]\s*\d+/g,
    /[「【]?盎司[」】]?\s*[×xX*]\s*\d+/g,
    /[「【]?《万物研究》(?:进阶篇|精通篇)[」】]?\s*[×xX*]\s*\d+/g,
    /[「【]?溯源的晶石书签[」】]?\s*[×xX*]\s*\d+/g,
    /[「【]?叙诡的蓝钢书签[」】]?\s*[×xX*]\s*\d+/g,
    /[「【]?传承的秘藏箱[」】]?\s*[×xX*]\s*\d+/g,
    /\d+星(?:角色|动机)「[^」]+」\s*[×xX*]\s*\d+/g,
  ];
  for (const re of qtyPatterns) {
    for (const m of safeText.matchAll(re)) {
      pushUnique(normalizeRewardToken(m[0]));
    }
  }

  // 具名稀有奖励（无 *N 后缀）
  const namedPatterns = [
    /【(助手简历集[·•.]\d+星)】/g,
    /【(无心谜题集[·•.]\d+星)】/g,
    /(马匹「[^」]+」)/g,
    /(角色外观「[^」]+」)/g,
    /(事务所名片「[^」]+」)/g,
    /(荣誉头衔「[^」]+」)/g,
    /(肖像「[^」]+」)/g,
    /(画框「[^」]+」)/g,
  ];
  for (const re of namedPatterns) {
    for (const m of safeText.matchAll(re)) {
      pushUnique(m[1]);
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
    .replace(/(?:活动说明|说明|公告|一览|开启)$/g, '')
    .trim();
}

/**
 * 合并 news_list 与 news_detail，按 id 汇总条目。
 */
function mergeAnnouncements(listData, contentData) {
  const byId = new Map();

  const absorb = (item) => {
    if (!item || item.id == null) return;
    const key = String(item.id);
    if (!byId.has(key)) {
      byId.set(key, {
        id: key,
        title: '',
        desc: '',
        cover: null,
        banner_img: null,
        category: '',
        tag: '',
        show_time: null,
        publish_date: null,
        content: '',
      });
    }
    const entry = byId.get(key);
    if (item.title) entry.title = String(item.title);
    if (item.desc) entry.desc = String(item.desc);
    if (item.cover) entry.cover = String(item.cover);
    if (item.banner_img) entry.banner_img = String(item.banner_img);
    if (item.category) entry.category = String(item.category);
    if (item.tag) entry.tag = String(item.tag);
    if (item.show_time != null) entry.show_time = item.show_time;
    if (item.publish_date) entry.publish_date = String(item.publish_date);
    if (item.content && String(item.content).length > entry.content.length) {
      entry.content = String(item.content);
    }
  };

  for (const item of listData?.data?.list || []) absorb(item);
  for (const item of contentData?.data?.list || []) absorb(item);

  return [...byId.values()];
}

/**
 * 跨公告提取当前版本上下文（版本号、开服/更新时间、结束时间）。
 */
function inferVersionContext(announcements) {
  let versionNumber = null;
  let versionName = '';
  let startTime = null;
  let endTime = null;

  // 1) 优先提取带完整日期+时刻的官方开服时间，再回退到月日简写
  let shortStartCandidate = null;
  for (const ann of announcements) {
    const text = htmlToText(ann.content || ann.desc || '');
    const pubYear = getPublishYear(ann);

    if (!startTime) {
      const openFull = text.match(/将于\s*(\d{4}年\d{1,2}月\d{1,2}日\s*\d{1,2}:\d{2}(?::\d{2})?)\s*(?:（[^）]*）|\([^)]*\))?\s*(?:正式开服|正式开启|多平台同步上线)/);
      if (openFull) {
        startTime = parseDateTime(openFull[1], { isEnd: false, defaultYear: pubYear });
      }
    }
    if (!shortStartCandidate) {
      const openShort = text.match(/公测(?:预计在|将于)\s*(\d{1,2}月\d{1,2}日\s*(?:\d{1,2}:\d{2})?)\s*(?:（[^）]*）|\([^)]*\))?\s*(?:正式开服|正式开启|多平台同步上线)/);
      if (openShort) {
        shortStartCandidate = parseDateTime(openShort[1], { isEnd: false, defaultYear: pubYear });
      }
    }

    if (!versionName && /全球公测/.test(text)) {
      versionName = '全球公测';
    } else if (!versionName && /公测/.test(ann.title)) {
      versionName = '公测';
    }

    if (!versionNumber) {
      const vm = text.match(/(\d+\.\d+)\s*版本(?:中|更新后)/);
      if (vm) versionNumber = vm[1];
    }
  }
  if (!startTime && shortStartCandidate) {
    startTime = shortStartCandidate;
  }

  // 2) 从带有 “X.X版本更新后 ~ 日期” 的活动/礼包公告推断当前版本结束时间（排除跨版本通行证）
  if (versionNumber) {
    const endCandidates = [];
    for (const ann of announcements) {
      if (/侦探行令|通行证/.test(ann.title)) continue;
      const text = htmlToText(ann.content || '');
      const re = new RegExp(`${versionNumber.replace('.', '\\.')}\\s*版本更新后\\s*[~～–—至-]\\s*([^\\n（(]+)`);
      const m = text.match(re);
      if (m) {
        const parsed = parseDateTime(m[1], { isEnd: true, defaultYear: getPublishYear(ann) });
        if (parsed) endCandidates.push(parsed);
      }
      // 邮件领取条件中的截止日期也与版本更新维护前一致
      if (/版本更新维护前/.test(text)) {
        const cond = text.match(/发放条件[：:]\s*([^\n]+?)前[，,]/);
        if (cond) {
          const parsed = parseDateTime(cond[1], { isEnd: true, defaultYear: getPublishYear(ann) });
          if (parsed) endCandidates.push(parsed);
        }
      }
    }
    if (endCandidates.length > 0) {
      // 取出现次数最多（众数）且较早的官方截止时间
      const counts = new Map();
      for (const iso of endCandidates) {
        counts.set(iso, (counts.get(iso) || 0) + 1);
      }
      endTime = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    }
  }

  if (!versionNumber && !startTime && !endTime) {
    return null;
  }

  const title = versionNumber
    ? `${versionNumber}版本${versionName ? `「${versionName}」` : ''}`
    : versionName || '当前版本';

  return {
    number: versionNumber,
    name: versionName,
    title,
    startTime,
    endTime,
  };
}

function classifyCategory(title, text) {
  if (/修复与优化说明/.test(title)) {
    return 'login';
  }
  if (/独白|剧目|限时UP|卡池/i.test(title)) {
    return 'banner';
  }
  if (/侦探行令|通行证|礼包|时装|商店/.test(title)) {
    return 'bp';
  }
  if (/补给|见面礼|签到|福利/.test(title)) {
    return 'login';
  }
  if (/信笺|前瞻|征集|社区|招募|二创|创作|见闻|资格公示/.test(title)) {
    return 'community';
  }
  if (/版本日历|公测|版本/.test(title)) {
    return 'version';
  }
  if (/侦探实战手册|万物研究|充值返还/.test(title)) {
    return 'other';
  }
  if (/活动/.test(title)) {
    return 'event';
  }
  if (/长期开放|长期有效/.test(text.slice(0, 200))) {
    return 'other';
  }
  return 'other';
}

function extractTimeFromDetail(lines, fullText, ann, versionCtx) {
  const defaultYear = getPublishYear(ann);
  const fallbackStart = getFallbackStart(ann);

  // 1) 显式时间段标签行
  const sectionLabels = [
    /^◇?\s*【?(?:开放时间|活动时间|开启时间|上架时间|招募时间|测试时间)】?\s*$/,
    /^[▍■◇◆]\s*(?:开放时间|活动时间|开启时间|上架时间|招募时间|测试时间)\s*$/,
  ];
  for (let i = 0; i < lines.length; i++) {
    if (sectionLabels.some((re) => re.test(lines[i])) && lines[i + 1]) {
      const candidate = lines[i + 1].replace(/^[◆◇■▍※]\s*/, '').trim();
      const tr = parseTimeRange(candidate, versionCtx, defaultYear);
      if (tr.startTime || tr.endTime || tr.isPermanent) {
        return {
          startTime: tr.startTime || fallbackStart,
          endTime: tr.endTime || null,
          timeNote: tr.timeNote,
          isLongTerm: tr.isPermanent ? true : isLongTermEvent(tr.startTime || fallbackStart, tr.endTime),
        };
      }
    }
  }

  // 2) 行内 “发放时间：...” + 可选 “发放条件：YYYY/...前”
  const inlineMatch = fullText.match(/(?:开放时间|活动时间|开启时间|上架时间|发放时间|招募时间)[：:]\s*([^\n。]+)/);
  if (inlineMatch) {
    const rawRange = inlineMatch[1].trim();
    const tr = parseTimeRange(rawRange, versionCtx, defaultYear);
    let endTime = tr.endTime;
    let timeNote = rawRange;

    // 针对 “发放时间：... - 版本更新维护前” + “发放条件：2027/1/25 5:59:59前，创建角色”
    if (!endTime && /版本更新维护前/.test(rawRange)) {
      const condMatch = fullText.match(/发放条件[：:]\s*([^\n]+?)前[，,]/);
      if (condMatch) {
        endTime = parseDateTime(condMatch[1], { isEnd: true, defaultYear });
        if (endTime) {
          timeNote = `${rawRange}（领取截止：${condMatch[1].trim()}）`;
        }
      }
    }

    return {
      startTime: tr.startTime || fallbackStart,
      endTime: endTime || null,
      timeNote,
      isLongTerm: tr.isPermanent && !endTime ? true : isLongTermEvent(tr.startTime || fallbackStart, endTime),
    };
  }

  // 3) 邮件发放时间句（如工作室信笺：“将于2026/12/19 18:00（UTC+8）通过游戏内邮件”）
  const mailMatch = fullText.match(/将于\s*(\d{4}[\/\-.年]\d{1,2}[\/\-.月]\d{1,2}日?\s*\d{1,2}:\d{2}(?::\d{2})?)\s*(?:（[^）]*）|\([^)]*\))?\s*通过游戏内邮件/);
  if (mailMatch) {
    const startTime = parseDateTime(mailMatch[1], { isEnd: false, defaultYear }) || fallbackStart;
    return {
      startTime,
      endTime: null,
      timeNote: `发放时间：${mailMatch[1].trim()}`,
      isLongTerm: true,
    };
  }

  // 4) 全文标注长期开放 / 长期招募
  if (/招募长期开放|招募长期有效|长期开放/.test(fullText)) {
    return {
      startTime: fallbackStart,
      endTime: null,
      timeNote: '长期开放',
      isLongTerm: true,
    };
  }

  // 5) 充值返还等仅说明 “公测开启后的365天内”
  const rebateMatch = fullText.match(/公测开启后的\s*(\d+天内)/);
  if (rebateMatch) {
    return {
      startTime: versionCtx?.startTime || fallbackStart,
      endTime: null,
      timeNote: `公测开启后的${rebateMatch[1]}`,
      isLongTerm: true,
    };
  }

  // 6) 回退：无明确结束时间时绝不编造 endTime
  return {
    startTime: fallbackStart,
    endTime: null,
    timeNote: null,
    isLongTerm: true,
  };
}

function buildSubtitle(title, category, fullText, ann, rewards) {
  if (category === 'banner') {
    const fiveStar = fullText.match(/限定\s*5\s*星(角色|动机)「([^」]+)」/);
    if (fiveStar) return `限定5星${fiveStar[1]}「${fiveStar[2]}」`;
  }
  if (/侦探行令/.test(title)) {
    const buyClose = fullText.match(/(\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?)\s*(?:\([^)]*\)|（[^）]*）)?\s*将关闭本次活动/);
    if (buyClose) return `侦探行令（购买截止：${buyClose[1]}）`;
    return '侦探行令';
  }
  if (/特惠礼包/.test(title)) {
    const packs = [...fullText.matchAll(/^◇【([^】]+)】$/gm)]
      .map((m) => m[1])
      .filter((name) => name !== '上架时间');
    if (packs.length > 0) return `包含：${packs.join('、')}`;
  }
  if (/修复与优化说明/.test(title) && rewards) {
    const blocks = fullText.split(/(?=■\d{1,2}月\d{1,2}日更新内容)/);
    const dates = [];
    for (const blk of blocks) {
      const dm = blk.match(/^■(\d{1,2}月\d{1,2}日)更新内容/);
      if (dm && /补偿[：:]/.test(blk)) dates.push(dm[1]);
    }
    if (dates.length > 0) return `邮件补偿：${rewards}（${dates.slice(0, 3).join('、')}）`;
    return `邮件补偿：${rewards}`;
  }
  if (/版本日历/.test(title)) {
    return '版本活动日程一览';
  }
  if (ann.desc && stripEmoji(ann.desc) !== stripEmoji(title)) {
    return stripEmoji(ann.desc).slice(0, 120);
  }
  if (rewards) return `奖励：${rewards}`;
  return '';
}

function buildTags(title, category, fullText, ann) {
  const tags = [];
  if (ann.tag === 'new') tags.push('最新');
  if (category === 'banner') {
    tags.push('破幕');
    if (/独白/.test(title)) tags.push('限时独白', '动机池');
    else if (/剧目/.test(title)) tags.push('限时剧目', '角色池');
    else tags.push('限时卡池');
  } else if (category === 'version') {
    tags.push('版本更新');
    if (/公测/.test(`${title} ${fullText.slice(0, 120)}`)) tags.push('公测');
  } else if (category === 'bp') {
    if (/侦探行令/.test(title)) tags.push('侦探行令', '通行证');
    else if (/礼包/.test(title)) tags.push('特惠礼包', '商店上新');
    else tags.push('商店上新');
  } else if (category === 'login') {
    if (/修复与优化说明/.test(title)) tags.push('补偿', '邮件领取');
    else if (/补给/.test(title)) tags.push('特殊补给', '邮件领取');
    else if (/见面礼/.test(title)) tags.push('见面礼', '邮件领取');
    else tags.push('福利');
  } else if (category === 'community') {
    if (/信笺/.test(title)) tags.push('官方信笺');
    if (/招募/.test(title)) tags.push('招募');
    if (/二创|创作/.test(title)) tags.push('二次创作');
    if (/见闻/.test(title)) tags.push('开发见闻');
    if (/资格公示/.test(title)) tags.push('资格公示');
  } else if (category === 'other') {
    if (/实战手册/.test(title)) tags.push('攻略指南');
    if (/万物研究/.test(title)) tags.push('玩法介绍');
    if (/充值返还/.test(title)) tags.push('充值返还');
  } else if (category === 'event') {
    tags.push('限时活动');
  }
  return [...new Set(tags)];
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
    ? links.filter((l) => l && isValidExternalLink(l.url))
    : [];

  const ev = {
    id,
    gameId: 'silverpalace',
    region,
    title: stripEmoji(title),
    category: normalizeCategory(category),
    startTime: safeStart,
    endTime: safeEnd,
    isLongTerm: computedLongTerm,
    isManual: false,
    subtitle: stripEmoji(subtitle),
    description: stripEmoji(description),
    bannerImage: bannerImage || null,
    sourceUrl: sourceUrl || (safeLinks[0]?.url ?? null),
    sourceId: sourceId != null ? String(sourceId) : null,
    tags: [...new Set(tags.map((t) => stripEmoji(t)).filter(Boolean))],
    timeNote: timeNote ? stripEmoji(timeNote) : null,
    rewards: rewards ? stripEmoji(rewards) : null,
  };
  if (safeLinks.length > 0) {
    ev.links = safeLinks;
  }
  return ev;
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
 * 去重并合并同标题公告（保留更丰富的描述、时间、封面、奖励与链接）。
 */
export function deduplicateEvents(events) {
  const result = [];
  const keyToIdx = new Map();

  for (const ev of events) {
    const normTitle = normalizeTitleKey(ev.title);
    const key = `${ev.category}:${normTitle}`;
    const idx = keyToIdx.has(key) ? keyToIdx.get(key) : -1;

    if (idx === -1) {
      keyToIdx.set(key, result.length);
      result.push(ev);
      continue;
    }

    const prev = result[idx];
    const preferNext = !prev.endTime && Boolean(ev.endTime);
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
      isLongTerm:
        base.endTime || extra.endTime
          ? isLongTermEvent(base.startTime || extra.startTime, base.endTime || extra.endTime)
          : base.isLongTerm && extra.isLongTerm,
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
    if (mergedLinks.length > 0) merged.links = mergedLinks;
    result[idx] = merged;
  }

  return result;
}

/**
 * 解析白银之城官方公告数据为统一的 GameEvent 列表。
 * @param {{ listData: object, contentData?: object, region?: 'cn'|'global', warnings?: string[] }} input
 * @returns {{ events: object[], version: object|null, warnings: string[] }}
 */
export function parseSilverPalaceAnnouncements({ listData, contentData, region = 'cn', warnings: extraWarnings = [] }) {
  const safeRegion = region === 'global' ? 'global' : 'cn';
  const warnings = Array.isArray(extraWarnings) ? [...extraWarnings] : [];

  if (!listData?.data && !contentData?.data) {
    warnings.push('公告数据为空，未能解析出任何活动');
    return { events: [], version: null, warnings };
  }

  const merged = mergeAnnouncements(listData, contentData);
  const version = inferVersionContext(merged);
  const rawEvents = [];

  for (const ann of merged) {
    const title = stripEmoji(ann.title);
    if (isNoiseTitle(title)) continue;

    const lines = htmlToLines(ann.content);
    const fullText = lines.length > 0 ? lines.join('\n') : stripEmoji(ann.desc || '');
    const isPatchNote = /修复与优化说明/.test(title);

    // 纯修复补丁列表（不含任何补偿奖励）直接跳过
    let rewards = null;
    if (isPatchNote) {
      rewards = extractRewards(fullText, { mode: 'compensation' });
      if (!rewards) continue;
    } else if (/工作室信笺/.test(title)) {
      rewards = extractRewards(fullText, { mode: 'letter' });
    } else if (/奖池包含以下奖励/.test(fullText)) {
      rewards = extractRewards(fullText, { mode: 'prizePool' });
    } else if (/独白|剧目/.test(title)) {
      rewards = null;
    } else {
      rewards = extractRewards(fullText, { mode: 'general' });
    }

    const category = classifyCategory(title, fullText);
    const bannerImage = ann.banner_img || ann.cover || extractFirstImage(ann.content) || null;
    const sourceUrl = buildSilverPalaceDetailPageUrl(ann.id, safeRegion);
    const links = extractLinks(ann.content);

    let timeInfo;
    if (/版本日历/.test(title) && version) {
      timeInfo = {
        startTime: version.startTime || getFallbackStart(ann),
        endTime: version.endTime || null,
        timeNote: version.endTime
          ? `${version.title}（持续至 ${version.endTime.slice(0, 10)}）`
          : `${version.title}`,
        isLongTerm: isLongTermEvent(version.startTime || getFallbackStart(ann), version.endTime),
      };
    } else {
      timeInfo = extractTimeFromDetail(lines, fullText, ann, version);
    }

    // 列表级描述优先取详情纯文本前 10 行，避免空白
    const description =
      lines.length > 0
        ? lines.slice(0, 10).join('\n').slice(0, 800)
        : stripEmoji(ann.desc || '');

    rawEvents.push(
      makeEvent({
        id: `silverpalace:${safeRegion}:news:${ann.id}`,
        region: safeRegion,
        title: /版本日历/.test(title) && version?.number ? `${version.title}·${title}` : title,
        category,
        startTime: timeInfo.startTime,
        endTime: timeInfo.endTime,
        isLongTerm: timeInfo.isLongTerm,
        subtitle: buildSubtitle(title, category, fullText, ann, rewards),
        description,
        bannerImage,
        sourceUrl,
        sourceId: ann.id,
        links,
        tags: buildTags(title, category, fullText, ann),
        timeNote: timeInfo.timeNote,
        rewards,
      }),
    );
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
