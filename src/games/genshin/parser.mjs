/**
 * 原神 (Genshin Impact) 官方公告智能解析器。
 * 合并 getAnnList 与 getAnnContent，覆盖 游戏公告、活动公告 与 千星奇域，
 * 提取版本周期、停服补偿、祈愿卡池、限时活动、高难玩法（幽境危战/幻想真境剧诗/深境螺旋）、
 * 纪行/礼包/奇域纪游、签到福利与社区网页活动等结构化 GameEvent。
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
  /防沉迷系统说明/,
  /防沉迷系统公告/,
  /公平运营声明/,
  /玩家社区一览/,
  /游戏常用FAQ/,
  /游戏更新修复与优化说明/,
  /游戏优化及已知问题说明/,
  /已修复问题/,
  /千星奇域声明/,
  /千星奇域游玩规则/,
  /官方网页充值通道/,
];

const SURVEY_TITLE_RE = /(?:游戏调研|调查问卷|有奖问卷|问卷)/;
const REAL_REWARD_KEYWORD_RE = /(?:原石|摩拉|纠缠之缘|相遇之缘|智识之冕|脆弱树脂|精锻用魔矿|大英雄的经验|启圣之尘|美德分享包)/;

const EMOJI_RE = /(?:\p{Extended_Pictographic}|\uFE0F|\u200D|\u20E3|[\u{1F1E6}-\u{1F1FF}])/gu;

/**
 * 去除 Emoji 与零宽连接符/变体选择符（保留 ★、※、◆、◇、●、® 等排版符号）。
 */
export function stripEmoji(input) {
  if (!input || typeof input !== 'string') return '';
  return input
    .replace(EMOJI_RE, (ch) => {
      // 保留版权/注册/商标及常用纯符号字符，仅剔除彩色 Emoji
      if (ch === '\u00A9' || ch === '\u00AE' || ch === '\u2122') return ch;
      return '';
    })
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function cleanPlainText(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return stripEmoji(
    decodeHtmlEntities(raw)
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

function htmlToLines(html) {
  return htmlToText(html)
    .split('\n')
    .map((line) => stripEmoji(line.trim()))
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

function lastDayOfMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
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

function refineGenshinLinkLabel(link) {
  const url = String(link?.url || '').trim();
  const rawLabel = cleanPlainText(link?.label || '').replace(/^[>＞\s]+|[<＜\s]+$/g, '').trim();
  const isGeneric =
    !rawLabel ||
    /^(?:点击前往|点击查看|点击参与活动|点击此处前往活动|点击此处填写|前往|查看详情|详情|链接)/.test(rawLabel);

  let host = '';
  let pathAndQuery = '';
  try {
    const parsed = new URL(url);
    host = parsed.hostname.toLowerCase();
    pathAndQuery = `${parsed.pathname}${parsed.search}`.toLowerCase();
  } catch {
    return rawLabel.slice(0, 16) || '相关链接';
  }

  if (!isGeneric && rawLabel.length <= 12) return rawLabel;

  if (host.includes('v2ig.cn') || host.includes('douyin.com') || host.includes('amemv.com')) return '抖音';
  if (host.includes('bilibili.com')) return 'B站';
  if (host.includes('xiaohongshu.com')) return '小红书';
  if (pathAndQuery.includes('survey-user')) return '有奖问卷';
  if (pathAndQuery.includes('signin')) return '每日签到';
  if (pathAndQuery.includes('album')) return '纪念站';
  if (pathAndQuery.includes('creator')) return '创作赛';
  if (pathAndQuery.includes('community-content-collection')) return '社区展示页';
  if (host.includes('bbs.mihoyo.com') || host.includes('miyoushe.com')) return '米游社';
  if (host.includes('hoyolab.com')) return 'HoYoLAB';
  if (host.includes('ys.mihoyo.com') || host.includes('genshin.hoyoverse.com')) return '原神官网';
  if (host.includes('act.mihoyo.com') || host.includes('act.hoyoverse.com')) return '活动页';
  return rawLabel ? rawLabel.slice(0, 16) : host.replace(/^www\./, '');
}

function getAnnouncementLinks(ann) {
  const out = [];
  const seen = new Set();
  const add = (item) => {
    if (!item || !isValidExternalLink(item.url) || seen.has(item.url)) return;
    seen.add(item.url);
    out.push({
      label: refineGenshinLinkLabel(item),
      url: item.url.trim(),
    });
  };
  if (ann?.href && isValidExternalLink(ann.href)) {
    add({ label: ann.title, url: ann.href });
  }
  for (const link of extractLinks(ann?.content)) {
    add(link);
  }
  return out.slice(0, 8);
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
    if (/版本上线起|版本更新后|版本期间/.test(text)) {
      return versionCtx.updateEndTime || versionCtx.startTime || null;
    }
  } else {
    const m = text.match(/(\d+\.\d+)\s*版本结束(?:前)?/);
    if (m) {
      if (versionCtx.number && m[1] === versionCtx.number) {
        return versionCtx.endTime || null;
      }
      return null;
    }
    if (/版本结束(?:前)?|版本期间/.test(text)) {
      return versionCtx.endTime || null;
    }
  }
  return null;
}

/**
 * 解析时间表达式（支持“X.X版本更新后”、“X.X版本结束”、“永久/长期”、无空格“至”与绝对区间）。
 */
function parseTimeRange(raw, versionCtx = null, fallback = null) {
  const cleaned = cleanPlainText(raw);
  if (!cleaned) {
    return {
      startTime: fallback?.startTime || null,
      endTime: fallback?.endTime || null,
      timeNote: null,
      isPermanent: false,
    };
  }

  if (/^(?:永久|长期)$|永久开放|长期有效|常驻开放/.test(cleaned)) {
    const startAfter = resolveVersionAnchor(cleaned, versionCtx, 'start');
    return {
      startTime: startAfter || fallback?.startTime || null,
      endTime: null,
      timeNote: cleaned,
      isPermanent: true,
    };
  }

  // 切分起止时间（兼容无空格“2026/12/16至2026/12/29 23:59”，避免误切 YYYY-MM-DD）
  const parts = cleaned.split(/\s*(?:[~～至–—]|\s+-\s+)\s*/).filter(Boolean);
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

    const hasFutureVersionEnd = /\d+\.(?:\d+|x)\s*版本结束/i.test(rightRaw) && !endTime;
    return {
      startTime,
      endTime: hasFutureVersionEnd ? (fallback?.endTime || null) : (endTime ?? fallback?.endTime ?? null),
      timeNote: cleaned,
      isPermanent: hasFutureVersionEnd && !fallback?.endTime,
    };
  }

  // “7.3版本期间持续开放”
  if (/^\d+\.\d+\s*版本期间/.test(cleaned)) {
    return {
      startTime: resolveVersionAnchor(cleaned, versionCtx, 'start') || fallback?.startTime || null,
      endTime: resolveVersionAnchor(cleaned, versionCtx, 'end') || fallback?.endTime || null,
      timeNote: cleaned,
      isPermanent: false,
    };
  }

  // 单点截止：“2026/12/19 06:00前” 或 “7.3版本结束前”
  if (/前(?:上线|领取|完成|分享|截止|生效)?/.test(cleaned) || /截至/.test(cleaned)) {
    const endTime =
      parseDateTime(cleaned, { isEnd: true }) ||
      resolveVersionAnchor(cleaned, versionCtx, 'end');
    return {
      startTime: fallback?.startTime || versionCtx?.updateEndTime || null,
      endTime: endTime || null,
      timeNote: cleaned,
      isPermanent: !endTime && /\d+\.\d+\s*版本结束/.test(cleaned),
    };
  }

  // 单点开始：“2026/12/04起” 或 “7.3版本更新后”
  const startOnly =
    parseDateTime(cleaned, { isEnd: false }) ||
    resolveVersionAnchor(cleaned, versionCtx, 'start');
  if (startOnly) {
    return {
      startTime: startOnly,
      endTime: fallback?.endTime || null,
      timeNote: cleaned,
      isPermanent: false,
    };
  }

  return {
    startTime: fallback?.startTime || null,
    endTime: fallback?.endTime || null,
    timeNote: cleaned,
    isPermanent: false,
  };
}

function getSectionLines(lines, sectionTitle) {
  const startIdx = lines.findIndex((l) => l.includes(`〓${sectionTitle}〓`));
  if (startIdx === -1) return [];
  const out = [];
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^〓[^〓]+〓/.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out;
}

/**
 * 判断某一行是否属于商店售价/消耗/限购等非奖励信息，避免误把价格当作奖励。
 */
function isPriceOrCostLine(line) {
  return /(?:【礼包价格】|折后售价|限时售价|原石售价|售价为|组合售价|恢复原价|原价|购买要求|限购\d+次|每小时补偿|创世结晶|事象凝核)/.test(
    line,
  );
}

function sanitizeRewardSourceText(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .split('\n')
    .filter((line) => !isPriceOrCostLine(line))
    .map((line) =>
      // 剔除单句内的“消耗X原石/售价X原石”片段，避免误抓为奖励
      line
        .replace(/(?:售价|价格|原价|消耗)[^。；;\n]{0,16}(?:原石|创世结晶|事象凝核|摩拉)/g, '')
        .replace(/[\d]+(?:原石|摩拉)\s*(?:即可|可)?(?:购买|兑换)/g, ''),
    )
    .join('\n');
}

/**
 * 从原神公告正文提取真实奖励（跳过商店价格与消耗描述，不捏造未提及的奖励）。
 */
export function extractGenshinRewards(text, { title = '', lines = null } = {}) {
  if (!text && !title) return null;
  const found = [];
  const pushUnique = (val) => {
    const v = stripEmoji(String(val || '').trim());
    if (v && !found.includes(v)) found.push(v);
  };

  // 1) 若存在显式 〓活动奖励〓 文本段落（如 千星奇域 活动），优先读取
  const lineArr = lines || String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const explicitRewardLines = getSectionLines(lineArr, '活动奖励').filter(
    (l) => l && !isPriceOrCostLine(l) && !/^※/.test(l),
  );
  if (explicitRewardLines.length > 0) {
    const explicit = explicitRewardLines.join('、').replace(/[。！!]+$/, '').trim();
    if (explicit) {
      return stripEmoji(explicit.slice(0, 120));
    }
  }

  const safeText = sanitizeRewardSourceText(`${title}\n${text || ''}`);

  // 2) 活动专属武器 / 自选常驻5星 / 免费邀请角色 / 装扮 / 名片 / 摆设 / 大厅 / 食谱
  const weaponMatch = safeText.match(/(?:获取|获得)[^。\n；;]{0,12}武器「([^」]+)」/);
  if (weaponMatch) pushUnique(`武器「${weaponMatch[1]}」`);

  if (/新手自选邀请「奔行世间」常驻祈愿5星角色|自选邀请一名「奔行世间」常驻祈愿5星角色/.test(safeText)) {
    pushUnique('自选常驻5星角色');
  }
  const inviteChar = safeText.match(/邀请「([^」]+\((?:冰|火|水|雷|风|岩|草)\))」/);
  if (inviteChar) pushUnique(`角色「${inviteChar[1]}」`);

  if (/兑换命星奖励/.test(safeText)) {
    pushUnique('自选角色命星');
  }

  const outfitMatch = safeText.match(/(?:可获得|更可获得)限定[（(]?\d+星[）)]?装扮「([^」]+)」/);
  if (outfitMatch) pushUnique(`限定装扮「${outfitMatch[1]}」`);

  for (const mm of safeText.matchAll(/名片「([^」]+)」/g)) {
    // 跳过“完成所有任务可获得武器外观、名片”之外的成就/好感名片
    pushUnique(`名片「${mm[1]}」`);
  }
  for (const fm of safeText.matchAll(/摆设图纸「([^」]+)」/g)) {
    pushUnique(`摆设图纸「${fm[1]}」`);
  }
  for (const hm of safeText.matchAll(/大厅「([^」]+)」/g)) {
    pushUnique(`大厅「${hm[1]}」`);
  }
  const taskGift = safeText.match(/特殊任务奖励[：:]\s*(「[^」]+」(?:[，,、]\s*食谱「[^」]+」)?)/);
  if (taskGift) pushUnique(taskGift[1].replace(/[，,]/g, '、'));

  // 3) 精确数值奖励（先提取带数量项）
  const numericPatterns = [
    /原石\*\d+/g,
    /\d+原石/g,
    /纠缠之缘\*\d+/g,
    /\d+纠缠之缘/g,
    /相遇之缘\*\d+/g,
    /\d+相遇之缘/g,
    /智识之冕\*\d+/g,
    /脆弱树脂\*\d+/g,
    /摩拉\*\d+/g,
    /\d+摩拉/g,
    /精锻用魔矿\*\d+/g,
    /大英雄的经验\*\d+/g,
    /美德分享包\*\d+/g,
  ];
  for (const re of numericPatterns) {
    const matches = safeText.match(re);
    if (matches) {
      for (const m of matches) pushUnique(m);
    }
  }

  // 4) 仅在句子明确表达“奖励/获得/获取/领取/兑换/赢取/竞逐”语义时提取无数量道具词
  const rewardClauses = safeText
    .split(/[\n。！!；;]/)
    .filter((s) => /(?:可(?:额外)?(?:获得|获取|领取)|奖励|赢取|竞逐|更可获得|兑换)/.test(s))
    .join('\n');

  const hasNumPrimo = found.some((x) => x.includes('原石'));
  const hasNumMora = found.some((x) => x.includes('摩拉'));
  const itemKeywords = [
    { re: /「一号创作票券」/, label: '「一号创作票券」' },
    { re: /「?补给券」?/, label: '补给券' },
    { re: /原石/, label: '原石', skip: hasNumPrimo },
    { re: /纠缠之缘/, label: '纠缠之缘', skip: found.some((x) => x.includes('纠缠之缘')) },
    { re: /相遇之缘/, label: '相遇之缘', skip: found.some((x) => x.includes('相遇之缘')) },
    { re: /智识之冕/, label: '智识之冕', skip: found.some((x) => x.includes('智识之冕')) },
    { re: /启圣之尘/, label: '启圣之尘' },
    { re: /指定4星武器/, label: '指定4星武器' },
    { re: /活动专属武器精炼材料/, label: '活动专属武器精炼材料' },
    { re: /角色突破素材/, label: '角色突破素材' },
    { re: /创作激励金/, label: '创作激励金' },
    { re: /大英雄的经验/, label: '大英雄的经验', skip: found.some((x) => x.includes('大英雄的经验')) },
    { re: /摩拉/, label: '摩拉', skip: hasNumMora },
  ];
  for (const kw of itemKeywords) {
    if (!kw.skip && kw.re.test(rewardClauses)) {
      pushUnique(kw.label);
    }
  }

  return found.length > 0 ? found.slice(0, 8).join('、') : null;
}

/**
 * 仅从【礼包内容】行提取礼包道具（严格跳过【礼包价格】/创世结晶/事象凝核）。
 */
function extractShopPackContents(lines) {
  const found = [];
  const pushUnique = (val) => {
    const v = stripEmoji(String(val || '').trim());
    if (v && !found.includes(v)) found.push(v);
  };
  for (const line of lines) {
    const m = line.match(/^【礼包内容】\s*(.+)$/);
    if (!m) continue;
    for (const part of m[1].split(/[、，,]/)) {
      const item = part.trim();
      if (item && !isPriceOrCostLine(item)) {
        pushUnique(item);
      }
    }
  }
  return found.length > 0 ? found.slice(0, 8).join('、') : null;
}

function isNoiseAnnouncement(ann) {
  const title = cleanPlainText(ann?.title);
  if (!title) return true;
  if (NOISE_TITLE_PATTERNS.some((re) => re.test(title))) return true;
  // 调研问卷：仅在包含真实奖励（如原石/摩拉）时保留
  if (SURVEY_TITLE_RE.test(title)) {
    const bodyText = htmlToText(ann?.content || '');
    const combined = `${title}\n${cleanPlainText(ann?.subtitle)}\n${bodyText}`;
    if (!REAL_REWARD_KEYWORD_RE.test(sanitizeRewardSourceText(combined))) {
      return true;
    }
  }
  return false;
}

function normalizeTitleKey(title) {
  return cleanPlainText(title)
    .toLowerCase()
    .replace(/[「」『』《》【】\[\]()（）"'“”‘’•·:：!！?？,，、\s\-–—~～]/g, '')
    .replace(/(?:活动说明|任务说明|公告说明|说明|公告|现已开启|正式开启)$/g, '')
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
        .map((l) => ({ label: stripEmoji(l.label || '').trim() || '相关链接', url: l.url.trim() }))
    : [];

  const ev = {
    id,
    gameId: 'genshin',
    region,
    title: cleanPlainText(title),
    category: normalizeCategory(category),
    startTime: safeStart,
    endTime: safeEnd,
    isLongTerm: computedLongTerm,
    isManual: false,
    subtitle: cleanPlainText(subtitle),
    description: stripEmoji(String(description || '').trim()),
    bannerImage: bannerImage || null,
    sourceUrl: sourceUrl || (safeLinks[0]?.url ?? null),
    sourceId: sourceId != null ? String(sourceId) : null,
    tags: [...new Set(tags.map((t) => cleanPlainText(t)).filter(Boolean))],
    timeNote: timeNote ? cleanPlainText(timeNote) : null,
    rewards: rewards ? stripEmoji(String(rewards).trim()) : null,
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
        group_label: '',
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

  const absorbMeta = (item, isPic, groupLabel = '') => {
    const entry = ensure(item);
    if (!entry) return;
    if (item.title) entry.title = item.title;
    if (item.subtitle) entry.subtitle = item.subtitle;
    if (item.type_label) entry.type_label = item.type_label;
    if (groupLabel && !entry.group_label) entry.group_label = groupLabel;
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
    const grpLabel = grp?.type_label || '';
    for (const item of grp?.list || []) absorbMeta(item, false, grpLabel);
  }
  for (const grp of listData?.data?.pic_list || []) {
    const grpLabel = grp?.type_label || '';
    for (const tl of grp?.type_list || []) {
      for (const item of tl?.list || []) absorbMeta(item, true, grpLabel);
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
    ? 'https://www.hoyolab.com/circles/2/27/official'
    : 'https://www.miyoushe.com/ys/';
}

function isThousandStarsAnn(ann) {
  return ann.type_label === '千星奇域' || ann.group_label === '千星奇域';
}

function resolveMonthDayIso(month, day, refIso, { isEnd = false } = {}) {
  const m = Number(month);
  const d = Number(day);
  if (!Number.isFinite(m) || m < 1 || m > 12 || !Number.isFinite(d) || d < 1 || d > 31) return null;
  let refYear = new Date().getUTCFullYear();
  let refMonth = new Date().getUTCMonth() + 1;
  if (refIso) {
    const rm = refIso.match(/^(\d{4})-(\d{2})-/);
    if (rm) {
      refYear = Number(rm[1]);
      refMonth = Number(rm[2]);
    }
  }
  const year = m < refMonth ? refYear + 1 : refYear;
  return isEnd ? toOffsetIso(year, m, d, 23, 59, 59) : toOffsetIso(year, m, d, 0, 0, 0);
}

/**
 * 解析原神版本更新说明：提取版本周期、停服/修复补偿、幻想真境剧诗与深境螺旋更新节点。
 */
function parseVersionAnnouncement(ann, region) {
  const title = cleanPlainText(ann.title);
  const lines = htmlToLines(ann.content);

  const m1 = title.match(/[「《]([^」》]+)[」》]\s*(\d+\.\d+)\s*版本/);
  const m2 = title.match(/(\d+\.\d+)\s*版本[「《]([^」》]+)[」》]/);
  const versionNumber = m1 ? m1[2] : (m2 ? m2[1] : null);
  const versionName = m1 ? m1[1].trim() : (m2 ? m2[2].trim() : '');

  const fallbackStart = parseDateTime(ann.start_time, { isEnd: false });
  const fallbackEnd = parseDateTime(ann.end_time, { isEnd: true });

  // 更新维护时间
  let updateStartTime = null;
  let updateEndTime = null;
  let maintenanceHours = DEFAULT_MAINTENANCE_HOURS;
  const maintLines = getSectionLines(lines, '更新时间');
  if (maintLines.length > 0) {
    const maintLine = maintLines[0];
    updateStartTime = parseDateTime(maintLine, { isEnd: false });
    const hMatch = maintLine.match(/预计\s*(\d+(?:\.\d+)?)\s*个?小时/);
    if (hMatch) maintenanceHours = Number(hMatch[1]);
    if (updateStartTime) {
      updateEndTime = addHoursOffsetIso(updateStartTime, maintenanceHours);
    }
  }

  // 版本结束时间优先使用维护公告窗口 end_time；国服为 06:00，国际服接口可能存在时区显示偏移
  const versionStartTime = updateEndTime || updateStartTime || fallbackStart;
  const versionEndTime = fallbackEnd;

  const versionCtx = {
    number: versionNumber,
    name: versionName,
    title: versionName || title,
    startTime: versionStartTime,
    endTime: versionEndTime,
    updateStartTime,
    updateEndTime: updateEndTime || fallbackStart,
  };

  const bannerImage = getAnnouncementImage(ann);
  const annLinks = getAnnouncementLinks(ann);
  const sourceUrl = getAnnouncementUrl(ann, region, annLinks);
  const baseId = `genshin:${region}:ann:${ann.ann_id}`;
  const events = [];

  // 统计补偿原石合计（从正文动态读取，不写死）
  const compContentLines = getSectionLines(lines, '补偿内容');
  const compScopeLines = getSectionLines(lines, '补偿范围');
  let totalCompPrimo = 0;
  for (const cl of compContentLines) {
    const pm = cl.match(/原石\*(\d+)/);
    if (pm) totalCompPrimo += Number(pm[1]);
  }

  // 1) 版本周期主事件
  const versionTags = ['版本更新'];
  if (versionNumber) versionTags.push(`${versionNumber}版本`);
  events.push(
    makeEvent({
      id: `${baseId}:version`,
      region,
      title: versionNumber ? `${versionNumber}版本「${versionName}」` : title,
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
      links: annLinks,
      tags: versionTags,
      timeNote: versionCtx.endTime ? `版本持续至 ${versionCtx.endTime.slice(0, 16).replace('T', ' ')}` : null,
      rewards: totalCompPrimo > 0 ? `停服更新及修复补偿合计原石*${totalCompPrimo}` : null,
    }),
  );

  // 2) 停服更新补偿与问题修复补偿
  const compDefs = [
    { marker: '停服更新补偿', key: 'maint-comp' },
    { marker: '问题修复补偿', key: 'bugfix-comp' },
  ];
  for (const { marker, key } of compDefs) {
    const contentLine = compContentLines.find((l) => l.startsWith(marker));
    if (!contentLine) continue;
    const rewardMatch = contentLine.match(/原石\*(\d+)/);
    const reward = rewardMatch ? `原石*${rewardMatch[1]}` : null;

    const scopeIdx = compScopeLines.findIndex((l) => l.startsWith(marker));
    const scopeBlock = [];
    if (scopeIdx !== -1) {
      scopeBlock.push(compScopeLines[scopeIdx]);
      for (let i = scopeIdx + 1; i < compScopeLines.length; i++) {
        if (/^(?:停服更新补偿|问题修复补偿|制作组将在)/.test(compScopeLines[i])) break;
        scopeBlock.push(compScopeLines[i]);
      }
    }
    const deadlineLine = scopeBlock.find((l) => /领取时间|上线收取邮件|截至/.test(l)) || '';
    const tr = parseTimeRange(deadlineLine, versionCtx, {
      startTime: versionCtx.updateEndTime,
      endTime: versionCtx.endTime,
    });
    events.push(
      makeEvent({
        id: `${baseId}:${key}`,
        region,
        title: `${versionNumber ? `${versionNumber} ` : ''}${marker}`,
        category: 'login',
        startTime: versionCtx.updateEndTime,
        endTime: tr.endTime || versionCtx.endTime,
        isLongTerm: false,
        subtitle: reward ? `邮件领取：${reward}` : '游戏内邮件领取',
        description: [contentLine, ...scopeBlock].join('\n'),
        bannerImage,
        sourceUrl,
        sourceId: ann.ann_id,
        links: annLinks,
        tags: ['补偿', '邮件领取', ...(versionNumber ? [`${versionNumber}版本`] : [])],
        timeNote: deadlineLine || (versionNumber ? `截至${versionNumber}版本结束前` : null),
        rewards: reward,
      }),
    );
  }

  // 3) 幻想真境剧诗更新节点
  const theaterIdx = lines.findIndex((l) => /^[一二三四五六七八九十]+、\s*幻想真境剧诗/.test(l));
  if (theaterIdx !== -1) {
    const block = [];
    for (let i = theaterIdx + 1; i < lines.length; i++) {
      if (/^[一二三四五六七八九十]+、|^〓/.test(lines[i])) break;
      block.push(lines[i]);
    }
    const blockText = block.join('\n');
    const mdMatch = blockText.match(/(\d{1,2})月(\d{1,2})日更新/);
    if (mdMatch) {
      const startIso = resolveMonthDayIso(mdMatch[1], mdMatch[2], versionCtx.startTime, { isEnd: false });
      const sParts = startIso ? startIso.match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
      const endIso = sParts
        ? toOffsetIso(Number(sParts[1]), Number(sParts[2]), lastDayOfMonth(Number(sParts[1]), Number(sParts[2])), 23, 59, 59)
        : null;
      const elemLine = block.find((l) => /^限定元素[：:]/.test(l)) || '';
      events.push(
        makeEvent({
          id: `${baseId}:theater:${pad2(mdMatch[1])}${pad2(mdMatch[2])}`,
          region,
          title: `幻想真境剧诗（${Number(mdMatch[1])}月期）`,
          category: 'endgame',
          startTime: startIso,
          endTime: endIso,
          isLongTerm: false,
          subtitle: elemLine || '月度高难挑战更新',
          description: blockText,
          bannerImage,
          sourceUrl,
          sourceId: ann.ann_id,
          links: annLinks,
          tags: ['幻想真境剧诗', '高难挑战', ...(versionNumber ? [`${versionNumber}版本`] : [])],
          timeNote: `${Number(mdMatch[1])}月${Number(mdMatch[2])}日更新`,
          rewards: null,
        }),
      );
    }
  }

  // 4) 深境螺旋更新节点
  const abyssIdx = lines.findIndex((l) => /^[一二三四五六七八九十]+、\s*深境螺旋/.test(l));
  if (abyssIdx !== -1) {
    const block = [];
    for (let i = abyssIdx + 1; i < lines.length; i++) {
      if (/^[一二三四五六七八九十]+、|^〓/.test(lines[i])) break;
      block.push(lines[i]);
    }
    const blockText = block.join('\n');
    const mdMatch = blockText.match(/(\d{1,2})月(\d{1,2})日更新/);
    if (mdMatch) {
      const startIso = resolveMonthDayIso(mdMatch[1], mdMatch[2], versionCtx.startTime, { isEnd: false });
      const sParts = startIso ? startIso.match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
      let endIso = null;
      if (sParts) {
        const y = Number(sParts[1]);
        const mo = Number(sParts[2]);
        const nextY = mo === 12 ? y + 1 : y;
        const nextMo = mo === 12 ? 1 : mo + 1;
        endIso = toOffsetIso(nextY, nextMo, Math.max(1, Number(sParts[3]) - 1), 23, 59, 59);
      }
      const blessingIdx = block.findIndex((l) => /渊月祝福/.test(l));
      const blessingName = blessingIdx !== -1 && block[blessingIdx + 1] ? block[blessingIdx + 1] : '';
      events.push(
        makeEvent({
          id: `${baseId}:abyss:${pad2(mdMatch[1])}${pad2(mdMatch[2])}`,
          region,
          title: blessingName ? `深境螺旋：${blessingName}` : `深境螺旋（${Number(mdMatch[1])}月期）`,
          category: 'endgame',
          startTime: startIso,
          endTime: endIso,
          isLongTerm: false,
          subtitle: blessingName ? `渊月祝福：${blessingName}` : '月度高难挑战更新',
          description: blockText,
          bannerImage,
          sourceUrl,
          sourceId: ann.ann_id,
          links: annLinks,
          tags: ['深境螺旋', '高难挑战', ...(versionNumber ? [`${versionNumber}版本`] : [])],
          timeNote: `${Number(mdMatch[1])}月${Number(mdMatch[2])}日更新`,
          rewards: null,
        }),
      );
    }
  }

  return { version: versionCtx, events };
}

/**
 * 从祈愿/奇域秘藏公告正文提取更精准的起止时间（兼容表格跨行 `~`）。
 */
function extractBannerTimeRange(lines, fallbackStart, fallbackEnd, versionCtx) {
  const joined = lines.join('\n');
  const m = joined.match(
    /((?:\d+\.\d+\s*版本更新后|\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?))\s*(?:\|\s*)?[~～至–—]\s*(?:\|\s*)?((?:\d+\.\d+\s*版本结束(?:前)?|\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?))/,
  );
  if (m) {
    return parseTimeRange(`${m[1].trim()} ~ ${m[2].trim()}`, versionCtx, {
      startTime: fallbackStart,
      endTime: fallbackEnd,
    });
  }
  return {
    startTime: fallbackStart,
    endTime: fallbackEnd,
    timeNote: null,
    isPermanent: false,
  };
}

/**
 * 解析祈愿 / 奇域秘藏（扭蛋）公告；若内含「XX纪游」则额外拆分一条 bp 事件。
 */
function parseBannerAnnouncement(ann, region, versionCtx) {
  const title = cleanPlainText(ann.title);
  const lines = htmlToLines(ann.content);
  const fullText = lines.join('\n');
  const bannerImage = getAnnouncementImage(ann);
  const annLinks = getAnnouncementLinks(ann);
  const sourceUrl = getAnnouncementUrl(ann, region, annLinks);
  const fallbackStart = parseDateTime(ann.start_time, { isEnd: false });
  const fallbackEnd = parseDateTime(ann.end_time, { isEnd: true });
  const tr = extractBannerTimeRange(lines, fallbackStart, fallbackEnd, versionCtx);
  const baseId = `genshin:${region}:ann:${ann.ann_id}`;
  const isThousandStars = isThousandStarsAnn(ann);
  const isQiyu = /奇域秘藏/.test(title);
  const isWeapon = /神铸赋形/.test(title);

  const tags = [];
  if (isThousandStars) tags.push('千星奇域');
  if (isQiyu) {
    tags.push('奇域秘藏', '颂愿');
  } else {
    tags.push('祈愿', isWeapon ? '武器池' : '角色池');
  }

  let subtitle = cleanPlainText(ann.subtitle);
  const fiveStarTargets = [];
  const star5Char = title.match(/祈愿[：:]\s*「([^」]+)」/);
  const weaponPairs = [...title.matchAll(/「([^」]+)」/g)].map((m) => m[1]);
  if (isWeapon && weaponPairs.length >= 2) {
    fiveStarTargets.push(...weaponPairs.slice(1, 3));
    subtitle = `5★武器UP：${fiveStarTargets.join('、')}`;
  } else if (star5Char && !isQiyu) {
    fiveStarTargets.push(star5Char[1]);
    subtitle = `5★角色UP：${star5Char[1]}`;
  } else if (isQiyu) {
    const q5 = fullText.match(/限定传说[（(]5星[）)]装扮「([^」]+)」/);
    if (q5) subtitle = `限定5★装扮「${q5[1]}」`;
  }

  // 奇域秘藏仅从正文前段提取活动奖励（如试穿得60原石），避开商城价格表
  const rewardSource = isQiyu ? lines.slice(0, 4).join('\n') : '';
  const rewards = isQiyu ? extractGenshinRewards(rewardSource, { title: '', lines: lines.slice(0, 4) }) : null;

  const events = [
    makeEvent({
      id: baseId,
      region,
      title,
      category: 'banner',
      startTime: tr.startTime,
      endTime: tr.endTime,
      isLongTerm: isLongTermEvent(tr.startTime, tr.endTime),
      subtitle: subtitle || (isQiyu ? '奇域秘藏颂愿' : '活动祈愿'),
      description: lines.slice(0, 12).join('\n'),
      bannerImage,
      sourceUrl,
      sourceId: ann.ann_id,
      links: annLinks,
      tags,
      timeNote: tr.timeNote,
      rewards,
    }),
  ];

  // 若奇域秘藏内含「XX纪游」段落（诸界纪游/诸界史诗），拆分独立 bp 事件
  const jiyouHeading = lines.find((l) => /^〓[^〓]*纪游〓$/.test(l));
  if (jiyouHeading) {
    const jiyouName = jiyouHeading.replace(/〓/g, '').trim();
    const jiyouLines = getSectionLines(lines, jiyouName);
    const jiyouTimeLine = jiyouLines.find((l) => /活动时间[：:]/.test(l)) || '';
    const jiyouTimeRaw = jiyouTimeLine.replace(/^.*?活动时间[：:]\s*/, '').trim();
    const jiyouTr = parseTimeRange(jiyouTimeRaw, versionCtx, {
      startTime: versionCtx?.updateEndTime || fallbackStart,
      endTime: fallbackEnd,
    });
    const jiyouText = jiyouLines.join('\n');
    const closeBuyMatch = jiyouText.match(/(\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?)\s*将关闭本次纪游/);
    const buyNote = closeBuyMatch ? `购买截止：${closeBuyMatch[1]}` : '';
    const jiyouRewards = extractGenshinRewards(jiyouText, { title: jiyouName, lines: jiyouLines });
    events.push(
      makeEvent({
        id: `${baseId}:jiyou`,
        region,
        title: `「${jiyouName}」活动说明`,
        category: 'bp',
        startTime: jiyouTr.startTime,
        endTime: jiyouTr.endTime,
        isLongTerm: isLongTermEvent(jiyouTr.startTime, jiyouTr.endTime),
        subtitle: buyNote ? `千星奇域纪游 · ${buyNote}` : '千星奇域纪游',
        description: jiyouLines.slice(0, 8).join('\n'),
        bannerImage,
        sourceUrl,
        sourceId: ann.ann_id,
        links: annLinks,
        tags: ['千星奇域', '纪游', '纪行'],
        timeNote: [jiyouTr.timeNote, buyNote].filter(Boolean).join(' · ') || null,
        rewards: jiyouRewards,
      }),
    );
  }

  return events;
}

/**
 * 解析通用公告（限时活动、高难、纪行、礼包、签到、社区/网页活动、常驻任务）。
 */
function parseGenericAnnouncement(ann, region, versionCtx) {
  const title = cleanPlainText(ann.title);
  const lines = htmlToLines(ann.content);
  const fullText = lines.join('\n');
  const bannerImage = getAnnouncementImage(ann);
  const annLinks = getAnnouncementLinks(ann);
  const sourceUrl = getAnnouncementUrl(ann, region, annLinks);
  const isThousandStars = isThousandStarsAnn(ann);

  // 分类映射（按优先级从具体到通用）
  let category = 'event';
  const tags = [];
  if (isThousandStars) tags.push('千星奇域');

  if (/幽境危战|深境螺旋|幻想真境剧诗/.test(title)) {
    category = 'endgame';
    tags.push('高难挑战');
  } else if (/每日签到/.test(title)) {
    category = 'login';
    tags.push('每日签到');
  } else if (/纪行|礼包|装扮上架|商店上新|商城/.test(title)) {
    category = 'bp';
    if (/纪行/.test(title)) tags.push('纪行');
    else if (/礼包/.test(title)) tags.push('礼包');
    else tags.push('商店上新');
  } else if (
    /激励计划|创作赛|纪念站|社区内容展示|网页活动/.test(title) ||
    SURVEY_TITLE_RE.test(title)
  ) {
    category = 'community';
    if (/激励计划/.test(title)) tags.push('创作者激励');
    if (/创作赛/.test(title)) tags.push('创作赛');
    if (/纪念站/.test(title)) tags.push('纪念站');
    if (/社区内容展示/.test(title)) tags.push('社区展示');
    if (/网页活动/.test(title)) tags.push('网页活动');
    if (SURVEY_TITLE_RE.test(title)) tags.push('有奖问卷');
  } else if (/世界任务说明/.test(title) && /永久开放/.test(fullText.slice(0, 300))) {
    category = 'other';
    tags.push('世界任务', '常驻内容');
  } else {
    if (/魔神任务/.test(title)) tags.push('魔神任务', '限时奖励');
    if (/探索任务/.test(title)) tags.push('探索任务', '限时奖励');
    if (/七圣召唤/.test(title)) tags.push('七圣召唤');
    if (/赛季/.test(title)) tags.push('赛季');
    if (/砺行修远/.test(title)) tags.push('常驻活动');
  }

  let startTime = parseDateTime(ann.start_time, { isEnd: false });
  let endTime = parseDateTime(ann.end_time, { isEnd: true });
  let timeNote = null;
  let forceLongTerm = undefined;

  // 优先级 1：多阶段/整体活动时间解析
  const timeSecLines = [
    ...getSectionLines(lines, '活动时间'),
    ...getSectionLines(lines, '获取奖励时限'),
    ...getSectionLines(lines, '任务开放时间'),
    ...getSectionLines(lines, '问卷填写时间'),
    ...getSectionLines(lines, '赛季时间'),
  ];
  const timeSecText = timeSecLines.join('\n');

  const overallMatch = timeSecText.match(/整体活动时间[：:]\s*([^\n]+)/);
  const submitMatch = timeSecText.match(/(?:制作投稿期|作品投稿期)[：:]\s*([^\n]+)/);
  const firstPhaseDates = timeSecText.match(/第一阶段\s*\|\s*(\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?)\s*\|\s*(\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?)/);
  const packTimeMatch = fullText.match(/【上架时间】\s*([^\n]+)/);

  if (overallMatch) {
    const tr = parseTimeRange(overallMatch[1], versionCtx, { startTime, endTime });
    if (tr.startTime) startTime = tr.startTime;
    if (tr.endTime) endTime = tr.endTime;
    const extraLine = timeSecLines.find((l) => /^(?:紊乱爆发期|任务完成时间)[：:]/.test(l));
    timeNote = [overallMatch[0], extraLine].filter(Boolean).join(' · ');
  } else if (submitMatch) {
    const tr = parseTimeRange(submitMatch[1].replace(/[。]+$/, ''), versionCtx, { startTime, endTime });
    if (tr.startTime) startTime = tr.startTime;
    if (tr.endTime) endTime = tr.endTime;
    const reviewLine = timeSecLines.find((l) => /评审期[：:]/.test(l));
    timeNote = [submitMatch[0].replace(/[。]+$/, ''), reviewLine].filter(Boolean).join(' · ');
  } else if (firstPhaseDates) {
    startTime = parseDateTime(firstPhaseDates[1], { isEnd: false }) || startTime;
    endTime = parseDateTime(firstPhaseDates[2], { isEnd: true }) || endTime;
    timeNote = `${firstPhaseDates[1]} ~ ${firstPhaseDates[2]}`;
  } else if (/赛季准备期[：:]/.test(timeSecText)) {
    const prepMatch = timeSecText.match(/赛季准备期[：:]\s*([^\n]+)/);
    const showMatch = timeSecText.match(/赛季展示期[：:]\s*([^\n]+)/);
    const playLine = timeSecLines.find((l) => /赛季游玩期[：:]/.test(l));
    if (prepMatch) {
      const trPrep = parseTimeRange(prepMatch[1], versionCtx, { startTime, endTime });
      if (trPrep.startTime) startTime = trPrep.startTime;
    }
    if (showMatch) {
      const trShow = parseTimeRange(showMatch[1], versionCtx, { startTime, endTime });
      if (trShow.endTime) endTime = trShow.endTime;
    }
    timeNote = playLine || timeSecLines[0] || null;
  } else if (packTimeMatch) {
    const tr = parseTimeRange(packTimeMatch[1], versionCtx, { startTime, endTime });
    if (tr.startTime) startTime = tr.startTime;
    if (tr.endTime) endTime = tr.endTime;
    timeNote = tr.timeNote;
  } else if (timeSecLines.length > 0) {
    const tr = parseTimeRange(timeSecLines[0], versionCtx, { startTime, endTime });
    if (tr.isPermanent) {
      startTime = tr.startTime || startTime;
      endTime = null;
      forceLongTerm = true;
      timeNote = tr.timeNote;
    } else {
      if (tr.startTime) startTime = tr.startTime;
      if (tr.endTime) endTime = tr.endTime;
      timeNote = tr.timeNote;
    }
  }

  // 若是纪行公告，追加购买截止提示
  if (category === 'bp' && /纪行/.test(title)) {
    const closeBuyMatch = fullText.match(/(\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?)\s*将关闭本次纪行/);
    if (closeBuyMatch) {
      const buyNote = `购买截止：${closeBuyMatch[1]}`;
      timeNote = [timeNote, buyNote].filter(Boolean).join(' · ');
    }
  }

  const rewards =
    category === 'bp' && /礼包/.test(title)
      ? extractShopPackContents(lines)
      : extractGenshinRewards(fullText, { title, lines });

  const descLines = lines.filter((l) => l && !/^※/.test(l)).slice(0, 10);

  return makeEvent({
    id: `genshin:${region}:ann:${ann.ann_id}`,
    region,
    title,
    category,
    startTime,
    endTime,
    isLongTerm: forceLongTerm,
    subtitle: cleanPlainText(ann.subtitle) || tags[0] || '',
    description: descLines.join('\n'),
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
 * 合并重复事件，保留字段更完整、分类更具体的一条。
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
      tags: [...new Set([...(base.tags || []), ...(extra.tags || [])])],
    };
    if (mergedLinks.length > 0) mergedEvent.links = mergedLinks;
    result[idx] = mergedEvent;
  }

  return result;
}

/**
 * 解析原神公告数据为统一的 GameEvent 列表。
 * @param {{ listData: object, contentData: object, region?: 'cn'|'global' }} input
 * @returns {{ events: object[], version: object|null, warnings: string[] }}
 */
export function parseGenshinAnnouncements({ listData, contentData, region = 'cn' }) {
  const safeRegion = region === 'global' ? 'global' : 'cn';
  const warnings = [];

  if (!listData?.data && !contentData?.data) {
    warnings.push('公告数据为空，未能解析出任何活动');
    return { events: [], version: null, warnings };
  }

  const merged = mergeAnnouncements(listData, contentData);
  const usable = merged.filter((ann) => !isNoiseAnnouncement(ann));

  // 先解析版本更新说明以取得版本窗口和 “X.X版本更新后” 时间锚点
  const versionAnn = usable.find((ann) => /版本更新说明/.test(cleanPlainText(ann.title)));
  let version = null;
  const rawEvents = [];

  if (versionAnn) {
    const parsedVersion = parseVersionAnnouncement(versionAnn, safeRegion);
    version = parsedVersion.version;
    rawEvents.push(...parsedVersion.events);
  } else {
    warnings.push('未找到版本更新说明公告，相对时间（如“版本更新后”）将回退为公告发布时间');
  }

  for (const ann of usable) {
    if (versionAnn && ann.ann_id === versionAnn.ann_id) continue;
    const title = cleanPlainText(ann.title);
    if (ann.tag_label === '扭蛋' || /祈愿/.test(title) || /奇域秘藏/.test(title)) {
      rawEvents.push(...parseBannerAnnouncement(ann, safeRegion, version));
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
