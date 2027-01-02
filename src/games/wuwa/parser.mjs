/**
 * 鸣潮 (Wuthering Waves) 官方公告与库洛 Wiki 活动解析器。
 * - 国服 (cn): 融合官网「版本内容说明」与库洛官方 Wiki 结构化唤取/活动看板
 * - 国际服 (global): 解析繁体官网「版本內容說明」与唤取/活动公告详情
 * - 诚实提取日期与奖励，不编造未知结束时间，严格零 emoji 输出
 */
import { isLongTermEvent, normalizeCategory } from '../../schema.mjs';

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{260E}\u{2611}\u{2614}-\u{2615}\u{2618}\u{261D}\u{2620}\u{2622}-\u{2623}\u{2626}\u{262A}\u{262E}-\u{262F}\u{2638}-\u{263A}\u{2640}\u{2642}\u{2648}-\u{2653}\u{2660}\u{2663}\u{2665}-\u{2666}\u{2668}\u{267B}\u{267E}-\u{267F}\u{2692}-\u{2697}\u{2699}\u{269B}-\u{269C}\u{26A0}-\u{26A1}\u{26A7}\u{26AA}-\u{26AB}\u{26B0}-\u{26B1}\u{26BD}-\u{26BE}\u{26C4}-\u{26C5}\u{26C8}\u{26CE}-\u{26CF}\u{26D1}\u{26D3}-\u{26D4}\u{26E9}-\u{26EA}\u{26F0}-\u{26F5}\u{26F7}-\u{26FA}\u{26FD}\u{2702}\u{2705}\u{2708}-\u{270D}\u{270F}\u{2712}\u{2714}\u{2716}\u{271D}\u{2721}\u{2728}\u{2733}-\u{2734}\u{2744}\u{2747}\u{274C}\u{274E}\u{2753}-\u{2755}\u{2757}\u{2763}-\u{2764}\u{2795}-\u{2797}\u{27A1}\u{27B0}\u{27BF}\u{2934}-\u{2935}\u{2B05}-\u{2B07}\u{2B1B}-\u{2B1C}\u{2B50}\u{2B55}\u{3030}\u{303D}\u{3297}\u{3299}\u{FE0F}]/gu;

export function stripEmoji(str) {
  return String(str || '').replace(EMOJI_RE, '').trim();
}

export function decodeHtmlEntities(input) {
  if (!input) return '';
  const named = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    hellip: '...',
    ldquo: '“',
    rdquo: '”',
    lsquo: '‘',
    rsquo: '’',
    mdash: '—',
    ndash: '–',
    middot: '·',
    times: '*',
  };
  let s = String(input);
  for (let pass = 0; pass < 2; pass++) {
    const next = s
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
        const code = parseInt(hex, 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : '';
      })
      .replace(/&#(\d+);/g, (_, dec) => {
        const code = parseInt(dec, 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : '';
      })
      .replace(/&([a-z]+);/gi, (full, name) => (name.toLowerCase() in named ? named[name.toLowerCase()] : full));
    if (next === s) break;
    s = next;
  }
  return s;
}

export function htmlToLines(html) {
  if (!html) return [];
  const raw = String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeHtmlEntities(raw)
    .split('\n')
    .map((line) => stripEmoji(line.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()))
    .filter(Boolean);
}

export function extractImages(html) {
  if (!html) return [];
  const out = [];
  const seen = new Set();
  for (const m of String(html).matchAll(/<img[^>]+src=["']([^"']+)["']/gi)) {
    const url = decodeHtmlEntities(m[1]).trim();
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

export function parseWuwaDateTime(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  // YYYY年MM月DD日HH:mm[:ss]
  let m = s.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    const [, y, mo, d, hh, mm, ss = '00'] = m;
    return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}T${hh.padStart(2, '0')}:${mm}:${ss}+08:00`;
  }
  // YYYY-MM-DD HH:mm[:ss] or YYYY/MM/DD HH:mm[:ss]
  m = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    const [, y, mo, d, hh, mm, ss = '00'] = m;
    return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}T${hh.padStart(2, '0')}:${mm}:${ss}+08:00`;
  }
  return null;
}

function parseRange(rawText, { versionStart = null, versionEnd = null } = {}) {
  const s = String(rawText || '').trim();
  if (/永久[開开]放/.test(s)) {
    const start = /版本更新[後后]/.test(s) ? versionStart : parseWuwaDateTime(s);
    return { startTime: start, endTime: null, isLongTerm: true, timeNote: '永久开放' };
  }
  const parts = s.split(/\s*[~～—–]\s*/);
  if (parts.length < 2) {
    const single = parseWuwaDateTime(s);
    return { startTime: single, endTime: null, isLongTerm: !single, timeNote: null };
  }
  const left = parts[0];
  const right = parts[1];
  let startTime = parseWuwaDateTime(left);
  if (!startTime && /版本更新[後后]/.test(left)) {
    startTime = versionStart;
  }
  let endTime = parseWuwaDateTime(right);
  let timeNote = null;
  if (!endTime && /下[個个]版本/.test(right)) {
    endTime = versionEnd;
    if (!endTime) timeNote = '至下个版本维护前';
  }
  return {
    startTime,
    endTime,
    isLongTerm: isLongTermEvent(startTime, endTime),
    timeNote,
  };
}

function normalizeTitleKey(title) {
  return stripEmoji(title)
    .toLowerCase()
    .replace(/[·・•\-—:：\s\[\]【】「」『』《》<>()（）]/g, '')
    .trim();
}

function classifyWuwaActivity(title, kindText = '') {
  const combo = `${title} ${kindText}`;
  if (/喚取|唤取/.test(combo)) return 'banner';
  if (/[簽签]到|贈禮|赠礼|郵件|邮件|[補补][償偿]|邀約|邀约/.test(combo)) return 'login';
  if (/終焉矩陣|终焉矩阵|全息[戰战]略|逆境深塔|冥歌海墟/.test(combo)) return 'endgame';
  if (/更新[維维][護护]|版本[內内]容/.test(combo)) return 'version';
  if (/商[城店]|禮包|礼包|電臺|电台/.test(combo)) return 'bp';
  if (/網[頁页]|创作|創作|徵集|征集/.test(combo)) return 'community';
  return 'event';
}

function cleanRewardLine(raw) {
  const s = stripEmoji(String(raw || '').replace(/^[✦●※\-\s]+/, '').trim());
  if (!s || /售價|售价|價格|价格|消耗|需花費|需花费|元|CNY|USD|購買|购买/.test(s)) return null;
  const cleaned = s.replace(/[。！!；;]+$/, '').trim();
  return cleaned.length > 0 && cleaned.length <= 140 ? cleaned : cleaned.slice(0, 140);
}

function extractInlineRewards(lines) {
  const items = [];
  const seen = new Set();
  const push = (val) => {
    const c = cleanRewardLine(val);
    if (!c || seen.has(c)) return;
    seen.add(c);
    items.push(c);
  };
  for (const line of lines) {
    const m = line.match(/(?:[獎奖][勵励][內内]容|[補补][償偿][內内]容|活動[獎奖][勵励]|活动奖励|[更新维护更新維護問題修復问题修复]+[補补][償偿])\s*[:：]\s*(.+)/);
    if (m) push(m[1]);
  }
  return items.length ? items.join('、') : null;
}

function parsePatchNotes(article, region) {
  const lines = htmlToLines(article.articleContent);
  const title = stripEmoji(article.articleTitle || '');
  const verMatch = title.match(/(\d+\.\d+)\s*版本/) || lines.slice(0, 5).join(' ').match(/(\d+\.\d+)\s*版本/);
  const version = verMatch ? verMatch[1] : null;
  const verNameMatch = title.match(/[「《]([^」》]+)[」》]/);
  const versionName = verNameMatch ? verNameMatch[1] : '';

  let versionStart = parseWuwaDateTime(article.startTime) || null;
  let maintStart = null;
  let maintEnd = null;
  let maintReward = null;
  let fixReward = null;
  let specialMail = null;
  const poolCharMap = new Map();
  const events = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/更新[維维][護护][時时][間间]\s*[:：]/.test(line)) {
      const r = parseRange(line.replace(/^.*?[:：]\s*/, ''));
      if (r.startTime) maintStart = r.startTime;
      if (r.endTime) {
        maintEnd = r.endTime;
        versionStart = r.endTime;
      }
      continue;
    }
    if (/更新[維维][護护][補补][償偿]\s*[:：]/.test(line)) {
      maintReward = cleanRewardLine(line.replace(/^.*?[:：]\s*/, ''));
      continue;
    }
    if (/[問问][題题][修][復复][補补][償偿]\s*[:：]/.test(line)) {
      fixReward = cleanRewardLine(line.replace(/^.*?[:：]\s*/, ''));
      continue;
    }
    if (/^【特[別别][郵邮]件】/.test(line)) {
      const mailTitle = line.replace(/^【特[別别][郵邮]件】/, '').trim() || '特别邮件';
      let mailRew = null;
      let mailNote = null;
      for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
        if (/^【/.test(lines[j])) break;
        if (/[獎奖][勵励][內内]容\s*[:：]/.test(lines[j])) mailRew = cleanRewardLine(lines[j].replace(/^.*?[:：]\s*/, ''));
        if (/[領领]取[條条]件\s*[:：]/.test(lines[j]) && /下[個个]版本/.test(lines[j])) mailNote = '至下个版本维护前';
      }
      specialMail = { title: mailTitle, rewards: mailRew, timeNote: mailNote };
      continue;
    }

    // 关联 5 星新角色与唤取池名称：※可通过[池名]角色活动唤取获得
    const charMatch = line.match(/^(\d)星共[鳴鸣]者[「『]([^」』]+)[」』](?:[（(]([^）)]+)[）)])?/);
    if (charMatch) {
      const desc = `${charMatch[1]}★${charMatch[2]}${charMatch[3] ? `（${charMatch[3]}）` : ''}`;
      for (let j = i + 1; j < Math.min(lines.length, i + 5); j++) {
        const pm = lines[j].match(/可(?:通过|透過)\[([^\]]+)\]/);
        if (pm) {
          poolCharMap.set(normalizeTitleKey(pm[1]), desc);
          break;
        }
      }
    }
  }

  // 版本活动区块解析
  const evStartIdx = lines.findIndex((l) => /^【版本活[動动]】/.test(l));
  if (evStartIdx !== -1) {
    const endIdx = lines.findIndex((l, idx) => idx > evStartIdx && /^(【版本[調调]整|【[問问][題题]修|✦商城全新|✦其他全新)/.test(l));
    const slice = lines.slice(evStartIdx + 1, endIdx === -1 ? lines.length : endIdx);

    let current = null;
    const flush = () => {
      if (!current) return;
      const range = current.timeLine ? parseRange(current.timeLine, { versionStart }) : { startTime: versionStart, endTime: null, isLongTerm: true, timeNote: null };
      const category = normalizeCategory(classifyWuwaActivity(current.title, current.kind));
      events.push({
        id: `wuwa:${region}:patch-${normalizeTitleKey(current.title)}`,
        gameId: 'wuwa',
        region,
        title: current.title,
        category,
        startTime: range.startTime,
        endTime: range.endTime,
        isLongTerm: range.isLongTerm,
        isManual: false,
        subtitle: current.kind || '',
        description: current.descLines.join(' ').trim(),
        bannerImage: null,
        sourceUrl: article.articleUrl || null,
        sourceId: String(article.articleId || ''),
        tags: [version ? `v${version}` : '', current.kind || ''].filter(Boolean),
        timeNote: range.timeNote,
        rewards: extractInlineRewards(current.descLines),
      });
      current = null;
    };

    for (const l of slice) {
      const hm = l.match(/^\[([^\]]+)\]\s*(.+)?$/);
      if (hm) {
        flush();
        current = { title: hm[1].trim(), kind: (hm[2] || '').trim(), descLines: [], timeLine: null };
        continue;
      }
      if (!current) continue;
      if (/^[✦●]?(?:活[動动][時时][間间]|[開开]放[時时][間间])\s*[:：]/.test(l)) {
        current.timeLine = l.replace(/^.*?[:：]\s*/, '');
      } else if (!/^✦/.test(l)) {
        current.descLines.push(l);
      }
    }
    flush();
  }

  // 推断版本结束时间（取限时活动里出现最多的有效 endTime，绝不凭空编造）
  const endCounts = new Map();
  for (const e of events) {
    if (e.endTime) endCounts.set(e.endTime, (endCounts.get(e.endTime) || 0) + 1);
  }
  const versionEnd = endCounts.size
    ? [...endCounts.entries()].sort((a, b) => b[1] - a[1] || String(b[0]).localeCompare(String(a[0])))[0][0]
    : null;

  // 若版本维护信息完整，加入版本主条目 + 补偿说明
  const patchRewards = [maintReward, fixReward].filter(Boolean).join('；') || null;
  if (version) {
    events.unshift({
      id: `wuwa:${region}:version-${version}`,
      gameId: 'wuwa',
      region,
      title: versionName ? `${version}版本「${versionName}」` : `${version}版本更新说明`,
      category: 'version',
      startTime: maintStart || versionStart,
      endTime: versionEnd,
      isLongTerm: isLongTermEvent(maintStart || versionStart, versionEnd),
      isManual: false,
      subtitle: maintStart && maintEnd ? '含更新维护补偿与版本说明' : '版本内容说明',
      description: [
        maintStart && maintEnd ? `维护时间：${maintStart.slice(0, 16).replace('T', ' ')} ~ ${maintEnd.slice(11, 16)}` : '',
        maintReward ? `更新维护补偿：${maintReward}` : '',
        fixReward ? `问题修复补偿：${fixReward}` : '',
      ].filter(Boolean).join('。'),
      bannerImage: extractImages(article.articleContent)[0] || null,
      sourceUrl: article.articleUrl || null,
      sourceId: String(article.articleId || ''),
      tags: [`v${version}`, '版本'],
      timeNote: versionEnd ? null : '结束时间待定',
      rewards: patchRewards,
    });
  }

  if (specialMail) {
    events.push({
      id: `wuwa:${region}:mail-${normalizeTitleKey(specialMail.title)}`,
      gameId: 'wuwa',
      region,
      title: `特别邮件：${specialMail.title}`,
      category: 'login',
      startTime: maintEnd || versionStart,
      endTime: versionEnd,
      isLongTerm: isLongTermEvent(maintEnd || versionStart, versionEnd),
      isManual: false,
      subtitle: '登录游戏通过邮件领取',
      description: specialMail.rewards ? `奖励内容：${specialMail.rewards}` : '',
      bannerImage: null,
      sourceUrl: article.articleUrl || null,
      sourceId: String(article.articleId || ''),
      tags: [version ? `v${version}` : '', '邮件'].filter(Boolean),
      timeNote: versionEnd ? null : specialMail.timeNote,
      rewards: specialMail.rewards,
    });
  }

  return { version, versionStart: maintEnd || versionStart, versionEnd, poolCharMap, events };
}

export function extractEnConveneHdImages(enConveneArticle) {
  const result = { characterImgs: [], weaponImgs: [] };
  const html = String(enConveneArticle?.articleContent || '');
  if (!html) return result;
  const re = /\[[^\]]+\]\s*Featured\s+(Resonator|Weapon)\s+Convene/gi;
  const marks = [...html.matchAll(re)];
  for (let i = 0; i < marks.length; i++) {
    const start = marks[i].index;
    const end = i + 1 < marks.length ? marks[i + 1].index : html.length;
    const seg = html.slice(start, end);
    const imgs = extractImages(seg);
    if (!imgs[0]) continue;
    if (/Resonator/i.test(marks[i][1])) result.characterImgs.push(imgs[0]);
    else result.weaponImgs.push(imgs[0]);
  }
  return result;
}

function parseKuroWiki(wikiData, region, version, poolCharMap, hdMedia = null) {
  const events = [];
  const cj = wikiData?.contentJson || {};
  const bannerImg = (cj.banner || []).find((b) => /^https?:\/\//i.test(b?.img || b?.url || ''))?.img
    || (cj.banner || []).find((b) => /^https?:\/\//i.test(b?.url || ''))?.url
    || null;
  const hdConvene = extractEnConveneHdImages(hdMedia?.enConveneArticle);
  const hdEndgameImg = extractImages(hdMedia?.twEndgameArticle?.articleContent || '')[0] || null;

  for (const sm of (cj.sideModules || [])) {
    if (sm.title === '角色活动唤取' || sm.title === '武器活动唤取') {
      const isWeapon = sm.title === '武器活动唤取';
      const hdPool = isWeapon ? hdConvene.weaponImgs : hdConvene.characterImgs;
      const tabs = sm.content?.tabs || [];
      tabs.forEach((tab, tabIdx) => {
        const name = stripEmoji(tab.name || '').trim();
        if (!name) return;
        const dr = Array.isArray(tab.countDown?.dateRange) ? tab.countDown.dateRange : [];
        const startTime = parseWuwaDateTime(dr[0]);
        const endTime = parseWuwaDateTime(dr[1]);
        const firstImgObj = (tab.imgs || [])[0] || {};
        // 仅使用官方英文唤取公告的 1920x1080 横版图，放弃 Wiki 的 140x140 方图标与 416x568 竖卡
        const img = hdPool.length === tabs.length ? hdPool[tabIdx] : (hdPool[tabIdx] || null);
        const postUrl = /^https?:\/\//i.test(firstImgObj.linkConfig?.linkUrl || '') ? firstImgObj.linkConfig.linkUrl : null;
        const charNote = poolCharMap.get(normalizeTitleKey(name)) || '';
        const prefix = isWeapon ? '武器池' : '角色池';
        events.push({
          id: `wuwa:${region}:wiki-banner-${isWeapon ? 'w' : 'c'}-${normalizeTitleKey(name)}`,
          gameId: 'wuwa',
          region,
          title: `${prefix}：${name}`,
          category: 'banner',
          startTime,
          endTime,
          isLongTerm: isLongTermEvent(startTime, endTime),
          isManual: false,
          subtitle: charNote || (isWeapon ? '武器活动唤取' : '角色活动唤取'),
          description: charNote ? `${sm.title}「${name}」 · ${charNote}` : `${sm.title}「${name}」`,
          bannerImage: img,
          sourceUrl: postUrl || 'https://wiki.kurobbs.com/mc/home',
          sourceId: firstImgObj.linkConfig?.entryId ? String(firstImgObj.linkConfig.entryId) : null,
          tags: [version ? `v${version}` : '', isWeapon ? '武器唤取' : '角色唤取'].filter(Boolean),
          timeNote: null,
          rewards: charNote || null,
        });
      });
    }

    if (sm.title === '版本活动') {
      for (const it of (sm.content || [])) {
        const name = stripEmoji(it.title || '').trim();
        if (!name) continue;
        const dr = Array.isArray(it.countDown?.dateRange) ? it.countDown.dateRange : [];
        const startTime = parseWuwaDateTime(dr[0]);
        const endTime = parseWuwaDateTime(dr[1]);
        const link = /^https?:\/\//i.test(it.linkConfig?.linkUrl || '') ? it.linkConfig.linkUrl : null;
        const category = normalizeCategory(classifyWuwaActivity(name));
        // Wiki 版本活动图标仅为 120x120 糊图；仅对终焉矩阵回填国际服 1920x1080 官图，其余留空避免拉伸
        const img = /终焉矩阵/.test(name) ? hdEndgameImg : null;
        events.push({
          id: `wuwa:${region}:wiki-ev-${normalizeTitleKey(name)}`,
          gameId: 'wuwa',
          region,
          title: name,
          category,
          startTime,
          endTime,
          isLongTerm: endTime ? isLongTermEvent(startTime, endTime) : true,
          isManual: false,
          subtitle: endTime ? '版本限时活动' : '版本活动',
          description: '',
          bannerImage: img,
          sourceUrl: link || 'https://wiki.kurobbs.com/mc/home',
          sourceId: it.linkConfig?.entryId ? String(it.linkConfig.entryId) : null,
          tags: [version ? `v${version}` : ''].filter(Boolean),
          timeNote: endTime ? null : '永久或结束时间待定',
          rewards: null,
        });
      }
    }
  }

  return { bannerImg, events };
}

function parseConveneArticle(article, region, version, versionStart) {
  const lines = htmlToLines(article.articleContent);
  const imgs = extractImages(article.articleContent);
  const events = [];
  let block = null;
  let blockIdx = 0;

  const flush = () => {
    if (!block) return;
    const isWeapon = /武器/.test(block.kind);
    const range = block.timeLine ? parseRange(block.timeLine, { versionStart }) : { startTime: versionStart, endTime: null, isLongTerm: true, timeNote: null };
    const upMatch = block.descLines.join(' ').match(/5星(?:角色|武器)[「『]([^」』]+)[」』]/);
    const fourMatch = block.descLines.join(' ').match(/4星(?:角色|武器)((?:[「『][^」』]+[」』][、，,\s]*)+)/);
    const subParts = [];
    if (upMatch) subParts.push(`5★${upMatch[1]}`);
    if (fourMatch) {
      const fList = [...fourMatch[1].matchAll(/[「『]([^」』]+)[」』]/g)].map((m) => m[1]).slice(0, 3);
      if (fList.length) subParts.push(`4★${fList.join('、')}`);
    }
    const img = imgs[blockIdx] || imgs[0] || null;
    events.push({
      id: `wuwa:${region}:convene-${article.articleId}-${blockIdx}`,
      gameId: 'wuwa',
      region,
      title: `${isWeapon ? '武器池' : '角色池'}：${block.name}`,
      category: 'banner',
      startTime: range.startTime,
      endTime: range.endTime,
      isLongTerm: range.isLongTerm,
      isManual: false,
      subtitle: subParts.join(' · ') || block.kind,
      description: block.descLines.slice(0, 2).join(' '),
      bannerImage: img,
      sourceUrl: article.articleUrl || null,
      sourceId: String(article.articleId || ''),
      tags: [version ? `v${version}` : '', isWeapon ? '武器唤取' : '角色唤取'].filter(Boolean),
      timeNote: range.timeNote,
      rewards: upMatch ? `5★${upMatch[1]}` : null,
    });
    blockIdx++;
    block = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const hm = l.match(/^[「『\[]([^」』\]]+)[」』\]]\s*(角色活動喚取|武器活動喚取|角色活动唤取|武器活动唤取)/);
    if (hm) {
      flush();
      block = { name: hm[1].trim(), kind: hm[2].trim(), timeLine: null, descLines: [] };
      continue;
    }
    if (!block) continue;
    if (/^[✦●]?(?:活[動动][時时][間间]|喚取[時时][間间]|唤取[時时][間间])/.test(l)) {
      const sameLine = l.replace(/^.*?[:：]\s*/, '').replace(/^[✦●]?(?:活[動动][時时][間间]|喚取[時时][間间]|唤取[時时][間间])✦?\s*/, '');
      block.timeLine = sameLine || lines[i + 1] || null;
      if (!sameLine && lines[i + 1]) i++;
      continue;
    }
    if (!/^[✦※]/.test(l) && block.descLines.length < 4) {
      block.descLines.push(l);
    }
  }
  flush();
  return events;
}

export function deduplicateEvents(events) {
  const CAT_RANK = { banner: 5, endgame: 5, version: 5, bp: 4, login: 4, community: 3, event: 2, other: 1 };
  const byKey = new Map();
  for (const ev of events) {
    if (!ev || !ev.title) continue;
    const key = `${ev.category === 'banner' ? 'b:' : ''}${normalizeTitleKey(ev.title)}`;
    if (!byKey.has(key)) {
      byKey.set(key, { ...ev });
      continue;
    }
    const prev = byKey.get(key);
    const keepEvCat = (CAT_RANK[ev.category] || 0) > (CAT_RANK[prev.category] || 0);
    byKey.set(key, {
      ...prev,
      category: keepEvCat ? ev.category : prev.category,
      startTime: prev.startTime || ev.startTime,
      endTime: prev.endTime || ev.endTime,
      isLongTerm: (prev.endTime || ev.endTime) ? isLongTermEvent(prev.startTime || ev.startTime, prev.endTime || ev.endTime) : Boolean(prev.isLongTerm && ev.isLongTerm),
      bannerImage: prev.bannerImage || ev.bannerImage,
      rewards: prev.rewards || ev.rewards,
      subtitle: (prev.subtitle || '').length >= (ev.subtitle || '').length ? prev.subtitle : ev.subtitle,
      description: (prev.description || '').length >= (ev.description || '').length ? prev.description : ev.description,
      sourceUrl: prev.sourceUrl || ev.sourceUrl,
      tags: [...new Set([...(prev.tags || []), ...(ev.tags || [])])],
    });
  }
  return [...byKey.values()];
}

/**
 * 解析鸣潮国服或国际服公告数据。
 * @param {{ articles?: object[], wikiData?: object|null, region?: 'cn'|'global', warnings?: string[] }} input
 */
export function parseWuwaAnnouncements({ articles = [], wikiData = null, hdMedia = null, region = 'cn', warnings = [] } = {}) {
  const key = region === 'global' ? 'global' : 'cn';
  const outWarnings = [...warnings];
  const collected = [];
  let version = null;
  let versionStart = null;
  let poolCharMap = new Map();
  const coverByKey = new Map();

  // 1) 版本内容说明（核心活动与补偿）
  const patchArticle = articles.find((a) => /版本[內内]容[說说]明/.test(String(a?.articleTitle || '')));
  if (patchArticle) {
    const parsedPatch = parsePatchNotes(patchArticle, key);
    version = parsedPatch.version;
    versionStart = parsedPatch.versionStart;
    poolCharMap = parsedPatch.poolCharMap;
    collected.push(...parsedPatch.events);
  }

  // 2) 库洛官方 Wiki（国服专属结构化唤取 + 版本活动，高清图来自官方 1920x1080 公告）
  let wikiBannerImg = null;
  if (wikiData) {
    const parsedWiki = parseKuroWiki(wikiData, key, version, poolCharMap, hdMedia);
    wikiBannerImg = parsedWiki.bannerImg;
    collected.push(...parsedWiki.events);
  }

  // 3) 独立公告（唤取说明 / 活动预告 / 终焉矩阵 等）
  for (const a of articles) {
    if (patchArticle && a.articleId === patchArticle.articleId) continue;
    const title = stripEmoji(a.articleTitle || '');
    if (!title) continue;
    const imgs = extractImages(a.articleContent);

    if (/喚取|唤取/.test(title)) {
      const convenes = parseConveneArticle(a, key, version, versionStart);
      if (convenes.length > 0) {
        collected.push(...convenes);
        continue;
      }
    }

    // 仅从终焉矩阵等横版公告提取封面图；避免将活动预告里的竖长信息图（如 700x2429）塞进横版 Hero
    const titleMatch = title.match(/[<《「『]([^>》」』]+)[>》」』]/);
    if (/終焉矩陣|终焉矩阵/.test(title) && imgs[0]) {
      const mTitle = titleMatch ? titleMatch[1] : title;
      collected.push({
        id: `wuwa:${key}:endgame-${a.articleId}`,
        gameId: 'wuwa',
        region: key,
        title: /終焉矩陣|终焉矩阵/.test(mTitle) ? mTitle : `终焉矩阵：${mTitle}`,
        category: 'endgame',
        startTime: parseWuwaDateTime(a.startTime) || versionStart,
        endTime: null,
        isLongTerm: true,
        isManual: false,
        subtitle: '常驻高难轮换周期',
        description: '',
        bannerImage: imgs[0],
        sourceUrl: a.articleUrl || null,
        sourceId: String(a.articleId || ''),
        tags: [version ? `v${version}` : '', '高难'].filter(Boolean),
        timeNote: '周期结束时间以游戏内为准',
        rewards: null,
      });
    }
  }

  // 合并去重 + 补齐封面图
  let events = deduplicateEvents(collected);
  for (const ev of events) {
    if (!ev.bannerImage) {
      const matchedCover = coverByKey.get(normalizeTitleKey(ev.title));
      if (matchedCover) ev.bannerImage = matchedCover;
      else if (ev.category === 'version' && wikiBannerImg) ev.bannerImage = wikiBannerImg;
    }
  }

  if (events.length === 0) {
    outWarnings.push(`鸣潮（${key}）未解析出任何有效活动`);
  }

  return { version, events, warnings: outWarnings };
}
