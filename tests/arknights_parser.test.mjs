import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ARKNIGHTS_ENDPOINTS,
  buildArknightsAnnouncementUrls,
  fetchArknightsAnnouncements,
  inferGlobalDisplayTimeMs,
} from '../src/games/arknights/fetcher.mjs';
import {
  classifyCategory,
  deduplicateEvents,
  extractCnArticleHtml,
  extractRewards,
  isNoiseTitle,
  parseArknightsAnnouncements,
  parseDateTimeRange,
  stripEmoji,
} from '../src/games/arknights/parser.mjs';
import { CATEGORY_KEYS } from '../src/schema.mjs';

const FIXED_NOW_MS = Date.parse('2026-12-30T08:00:00Z');

function assertValidEventShape(ev) {
  assert.equal(ev.gameId, 'arknights');
  assert.ok(ev.region === 'cn' || ev.region === 'global');
  assert.ok(ev.title && !ev.title.includes('\n'), `invalid title: ${JSON.stringify(ev.title)}`);
  assert.ok(CATEGORY_KEYS.includes(ev.category), `invalid category: ${ev.category}`);
  assert.equal(typeof ev.isLongTerm, 'boolean');
  assert.equal(ev.isManual, false);
  assert.ok(Array.isArray(ev.tags));
  assert.ok(!/\p{Extended_Pictographic}/u.test(ev.title), `emoji leaked in title: ${ev.title}`);
  if (ev.rewards) {
    assert.ok(!ev.rewards.includes('\n'));
    assert.ok(!/\p{Extended_Pictographic}/u.test(ev.rewards));
  }
  if (ev.sourceUrl) {
    assert.match(ev.sourceUrl, /^https?:\/\//);
  }
  if (ev.links) {
    assert.ok(Array.isArray(ev.links));
    for (const l of ev.links) {
      assert.ok(typeof l.label === 'string' && l.label.length > 0);
      assert.match(l.url, /^https?:\/\//);
    }
  }
}

describe('arknights fetcher', () => {
  it('builds CN URLs starting from page=1 (never page=0) and Global meta URL', () => {
    const cn = buildArknightsAnnouncementUrls('cn');
    assert.equal(cn.region, 'cn');
    assert.ok(cn.listUrls.every((u) => !u.includes('page=0')));
    assert.deepEqual(cn.listUrls, [
      'https://ak.hypergryph.com/api/news?page=1&category=ACTIVITY',
      'https://ak.hypergryph.com/api/news?page=2&category=ACTIVITY',
      'https://ak.hypergryph.com/api/news?page=3&category=ACTIVITY',
      'https://ak.hypergryph.com/api/news?page=1&category=ANNOUNCEMENT',
    ]);
    assert.equal(ARKNIGHTS_ENDPOINTS.cn.apiBase, 'https://ak.hypergryph.com/api/news');

    const gl = buildArknightsAnnouncementUrls('global');
    assert.equal(gl.region, 'global');
    assert.equal(
      gl.metaUrl,
      'https://ark-us-static-online.yo-star.com/announce/Android/announcement.meta.json',
    );
  });

  it('infers Global display year correctly across Dec/Jan rollover', () => {
    const janNow = Date.parse('2027-01-05T08:00:00Z');
    const decMs = inferGlobalDisplayTimeMs(12, 26, janNow);
    const janMs = inferGlobalDisplayTimeMs(1, 3, janNow);
    assert.equal(new Date(decMs).getUTCFullYear(), 2026);
    assert.equal(new Date(janMs).getUTCFullYear(), 2027);
    assert.equal(inferGlobalDisplayTimeMs(13, 1, janNow), null);
  });

  it('fetches CN list pages, skips noise/old detail pages, and keeps warnings on detail failure', async () => {
    const requestedUrls = [];
    const mockFetch = async (url) => {
      requestedUrls.push(url);
      if (url.includes('category=ACTIVITY&') || url.endsWith('category=ACTIVITY')) {
        if (url.includes('page=1')) {
          return {
            ok: true,
            json: async () => ({
              code: 0,
              data: {
                list: [
                  { cid: '101', title: '[活动预告]测试活动', displayTime: Math.floor(Date.parse('2026-12-23T12:00:00Z') / 1000), brief: '活动时间' },
                  { cid: '102', title: '旧活动预告', displayTime: Math.floor(Date.parse('2026-09-01T12:00:00Z') / 1000), brief: '很久以前' },
                ],
              },
            }),
          };
        }
        return { ok: true, json: async () => ({ code: 0, data: { list: [] } }) };
      }
      if (url.includes('category=ANNOUNCEMENT')) {
        return {
          ok: true,
          json: async () => ({
            code: 0,
            data: {
              list: [
                { cid: '201', title: '《明日方舟》关于元旦假期未成年人游戏限时通知', displayTime: Math.floor(Date.parse('2026-12-28T12:00:00Z') / 1000), brief: '未成年人' },
                { cid: '202', title: '[明日方舟]12月24日04:20闪断更新公告', displayTime: Math.floor(Date.parse('2026-12-24T12:00:00Z') / 1000), brief: '闪断更新' },
                { cid: '203', title: '[明日方舟]12月02日06:00版本更新停机维护公告', displayTime: Math.floor(Date.parse('2026-12-01T12:00:00Z') / 1000), brief: '维护时间' },
              ],
            },
          }),
        };
      }
      if (url.endsWith('/news/101')) {
        return { ok: true, text: async () => '<p>活动时间：12月23日 20:30 - 2027年01月02日 03:59</p>' };
      }
      if (url.endsWith('/news/203')) {
        return { ok: false, status: 500, text: async () => 'err' };
      }
      return { ok: false, status: 404, text: async () => '' };
    };

    const res = await fetchArknightsAnnouncements('cn', { fetchImpl: mockFetch, now: FIXED_NOW_MS });
    assert.equal(res.region, 'cn');
    assert.ok(requestedUrls.includes('https://ak.hypergryph.com/news/101'));
    assert.ok(requestedUrls.includes('https://ak.hypergryph.com/news/203'));
    assert.ok(!requestedUrls.includes('https://ak.hypergryph.com/news/102'));
    assert.ok(!requestedUrls.includes('https://ak.hypergryph.com/news/201'));
    assert.ok(!requestedUrls.includes('https://ak.hypergryph.com/news/202'));
    const item101 = res.items.find((x) => x.id === '101');
    assert.ok(item101.html.includes('12月23日'));
    assert.equal(res.warnings.length, 1);
    assert.match(res.warnings[0], /news\/203/);
  });

  it('fetches Global meta JSON and skips SYSTEM Fair Play noise', async () => {
    const requestedUrls = [];
    const mockFetch = async (url) => {
      requestedUrls.push(url);
      if (url.endsWith('announcement.meta.json')) {
        return {
          ok: true,
          json: async () => ({
            focusAnnounceId: '1702',
            announceList: [
              { announceId: '1702', title: 'Act or Die Rerun', webUrl: 'https://example.com/1702.html', day: 23, month: 12, group: 'ACTIVITY' },
              { announceId: '1090', title: 'Official Statement on Fair Play', webUrl: 'https://example.com/1090.html', day: 25, month: 12, group: 'SYSTEM' },
            ],
          }),
        };
      }
      if (url.endsWith('1702.html')) {
        return { ok: true, text: async () => '<div class="content"><p>01 SIDESTORY: ACT OR DIE RERUN</p></div>' };
      }
      return { ok: false, status: 404 };
    };

    const res = await fetchArknightsAnnouncements('global', { fetchImpl: mockFetch, now: FIXED_NOW_MS });
    assert.equal(res.region, 'global');
    assert.ok(requestedUrls.includes('https://example.com/1702.html'));
    assert.ok(!requestedUrls.includes('https://example.com/1090.html'));
    assert.equal(res.items.find((x) => x.id === '1702').isFocus, true);
  });
});

describe('arknights parser helpers', () => {
  it('strips emoji while preserving Arknights star and bullet glyphs', () => {
    assert.equal(stripEmoji('🎉活动干员【★★★★★：天空盒】✨'), '活动干员【★★★★★：天空盒】');
    assert.equal(stripEmoji('◆限时福利🔥'), '◆限时福利');
  });

  it('infers missing years and handles cross-year ranges accurately', () => {
    const decRef = Date.parse('2026-12-23T12:00:00Z');
    const r1 = parseDateTimeRange('12月23日 20:30 - 2027年01月02日 03:59', { region: 'cn', refTimeMs: decRef });
    assert.equal(r1.startTime, '2026-12-23T20:30:00+08:00');
    assert.equal(r1.endTime, '2027-01-02T03:59:00+08:00');

    const r2 = parseDateTimeRange('12月23日20:00~1月23日03:59', { region: 'cn', refTimeMs: decRef });
    assert.equal(r2.startTime, '2026-12-23T20:00:00+08:00');
    assert.equal(r2.endTime, '2027-01-23T03:59:00+08:00');

    const r3 = parseDateTimeRange('2027年01月01日 00:00 - 01月15日 03:59', { region: 'cn', refTimeMs: decRef });
    assert.equal(r3.startTime, '2027-01-01T00:00:00+08:00');
    assert.equal(r3.endTime, '2027-01-15T03:59:00+08:00');

    const r4 = parseDateTimeRange('2026年11月01日06:00 ~ 12:00', { region: 'cn', refTimeMs: Date.parse('2026-11-01T00:00:00Z') });
    assert.equal(r4.startTime, '2026-11-01T06:00:00+08:00');
    assert.equal(r4.endTime, '2026-11-01T12:00:00+08:00');

    const rGl = parseDateTimeRange('December 26, 2026, 04:00 – January 9, 2027, 03:59 (UTC-7)', { region: 'global', refTimeMs: decRef });
    assert.equal(rGl.startTime, '2026-12-26T04:00:00-07:00');
    assert.equal(rGl.endTime, '2027-01-09T03:59:00-07:00');
  });

  it('filters noise titles while keeping flash maintenance that mentions compensation', () => {
    assert.equal(isNoiseTitle('《明日方舟》关于元旦假期未成年人游戏限时通知', { region: 'cn' }), true);
    assert.equal(isNoiseTitle('防沉迷系统调整公告', { region: 'cn' }), true);
    assert.equal(isNoiseTitle('公平运营声明', { region: 'cn' }), true);
    assert.equal(isNoiseTitle('违规账号封禁公示', { region: 'cn' }), true);
    assert.equal(isNoiseTitle('[明日方舟]12月24日04:20闪断更新公告', { region: 'cn', brief: '强制掉线' }), true);
    assert.equal(isNoiseTitle('[明日方舟]12月24日04:20闪断更新公告', { region: 'cn', brief: '补偿合成玉*200' }), false);
    assert.equal(isNoiseTitle('Official Statement on Fair Play', { region: 'global', group: 'SYSTEM' }), true);
  });

  it('classifies categories accurately including tricky overlaps', () => {
    assert.equal(classifyCategory('12月02日06:00版本更新停机维护公告'), 'version');
    assert.equal(classifyCategory('【跨年欢庆·同心】限时寻访'), 'banner');
    assert.equal(classifyCategory('新年寻访组合包'), 'bp');
    assert.equal(classifyCategory('复刻时装限时上架'), 'bp');
    assert.equal(classifyCategory('【忒斯特收藏】系列，新装限时上架'), 'bp');
    assert.equal(classifyCategory('「玲珑心愿」纪念活动'), 'login');
    assert.equal(classifyCategory('跨年纪念，限时签到活动'), 'login');
    assert.equal(classifyCategory('《星愿入笺》网页活动开启'), 'community');
    assert.equal(classifyCategory('「星星不愿入睡」创作征集活动开启'), 'community');
    assert.equal(classifyCategory('《明日方舟》制作组通讯#72期'), 'community');
    assert.equal(classifyCategory('矢量突破#3「拟生态」限时活动'), 'endgame');
    assert.equal(classifyCategory('危机合约新赛季'), 'endgame');
    assert.equal(classifyCategory('SideStory「未许之地」限时复刻'), 'event');
    assert.equal(classifyCategory('New Story Collection Event: BOLÍVAR Diagnosed', '', 'global'), 'event');
    assert.equal(classifyCategory('[Arknights × My Little Pony] Collab Outfits Now Available', '', 'global'), 'bp');
    assert.equal(classifyCategory('New Furniture Set – Originium Applications Lab', '', 'global'), 'bp');
    assert.equal(classifyCategory('Kernel Headhunting', '', 'global'), 'banner');
    assert.equal(classifyCategory('Tragodia Rate Up !!!', '', 'global'), 'banner');
  });

  it('never mistakes outfit prices for rewards and avoids substring duplicate counts', () => {
    assert.equal(extractRewards(['贩售价格调整为：至纯源石*27']), null);
    assert.equal(
      extractRewards(['组合包内容：至纯源石*51、十连寻访凭证*1、合成玉*2100、模组数据块*4'], { isPack: true }),
      '十连寻访凭证*1、合成玉*2100、至纯源石*51、模组数据块*4',
    );
    assert.equal(
      extractRewards(['组合包内容：资深干员特训邀请函*2、高级资深干员特训邀请函*1'], { isPack: true }),
      '高级资深干员特训邀请函*1、资深干员特训邀请函*2',
    );
  });

  it('extracts CN article HTML ignoring header/footer tags without relying on CSS hash', () => {
    const full = '<html><body><header><p>导航</p></header><div class="_wrap"><div class="_hash"><img src="https://web.hycdn.cn/upload/image/a.jpg"><p>一、测试活动</p><p>活动时间：12月23日 20:30 - 2027年01月02日 03:59</p></div></div><footer><p>版权所有</p></footer></body></html>';
    const article = extractCnArticleHtml(full, '一、测试活动');
    assert.ok(article.includes('一、测试活动'));
    assert.ok(!article.includes('导航'));
    assert.ok(!article.includes('版权所有'));
  });
});

describe('arknights end-to-end parsing', () => {
  it('splits CN multi-event preview posts, packs, keeps outfit new vs rerun separate, and deduplicates standalone banner', () => {
    const items = [
      {
        id: '0782',
        title: '[活动预告]「玲珑心愿」纪念活动即将开启',
        group: 'ACTIVITY',
        displayTimeMs: Date.parse('2026-12-23T12:00:00Z'),
        url: 'https://ak.hypergryph.com/news/0782',
        html: [
          '<div class="article">',
          '<img src="https://web.hycdn.cn/upload/image/wish.jpg">',
          '<p>一、「玲珑心愿」纪念活动开启🎉</p>',
          '<p>活动时间：12月23日 20:30 - 2027年01月02日 03:59</p>',
          '<p>活动说明：全平台PV播放量达到特定值可解锁特辑/吉时溶月、可交互家具等奖励</p>',
          '<p>◆12月23日21:00，玩家将收到阿米娅的邮件赠礼</p>',
          '<img src="https://web.hycdn.cn/upload/image/skin1.jpg">',
          '<p>二、【忒斯特收藏】系列，新装限时上架</p>',
          '<p>活动时间：12月23日 20:30 - 2027年01月20日 03:59</p>',
          '<p>◆【忒斯特收藏系列 - 溶溶月】首次发售期间购买该时装将赠送头像：“兔兔桂花糖”*1</p>',
          '<img src="https://web.hycdn.cn/upload/image/skin2.jpg">',
          '<p>三、【忒斯特收藏】系列，限时复刻上架</p>',
          '<p>活动时间：12月23日 20:30 - 2027年01月20日 03:59</p>',
          '<p>◆贩售价格调整为：至纯源石*27</p>',
          '</div>',
        ].join(''),
      },
      {
        id: '7359',
        title: '[活动预告]跨年纪念限时活动即将开启',
        group: 'ACTIVITY',
        displayTimeMs: Date.parse('2026-12-21T12:00:00Z'),
        url: 'https://ak.hypergryph.com/news/7359',
        html: [
          '<div class="article">',
          '<p>一、跨年纪念，限时签到活动开启</p>',
          '<p>活动时间：12月30日 04:00 - 2027年01月09日 03:59</p>',
          '<p>累计签到第三日：技巧概要·卷1*30、合成玉*200</p>',
          '<p>二、【跨年欢庆·中坚】限时寻访开启</p>',
          '<p>活动时间：12月24日 04:00 - 2027年01月07日 03:59</p>',
          '<p>三、跨年纪念，【跨年欢庆·同心】限时寻访开启</p>',
          '<p>活动时间：2027年01月01日 00:00 - 01月15日 03:59</p>',
          '<p>四、跨年纪念，新年组合包限时上架</p>',
          '<p>[新年寻访组合包·中坚]（限购两次）</p>',
          '<p>售卖时间：12月24日 04:00 - 2027年01月07日 03:59</p>',
          '<p>组合包内容：十连中坚寻访凭证*1</p>',
          '<p>[罗德岛新年组合包]</p>',
          '<p>售卖时间：2027年01月01日 00:00 - 01月15日 03:59</p>',
          '<p>组合包内容：至纯源石*51、十连寻访凭证*1、合成玉*2100</p>',
          '</div>',
        ].join(''),
      },
      {
        id: '9670',
        title: '[跨年欢庆寻访]【跨年欢庆·同心】限时寻访即将开启',
        group: 'ACTIVITY',
        displayTimeMs: Date.parse('2026-12-21T12:00:00Z'),
        url: 'https://ak.hypergryph.com/news/9670',
        html: [
          '<div class="article">',
          '<img src="https://web.hycdn.cn/upload/image/tongxin.jpg">',
          '<p>活动时间：2027年01月01日 00:00 - 01月15日 03:59</p>',
          '<p>活动说明：【跨年欢庆·同心】限时寻访开启，首次招募到的六星干员必定未获得过。</p>',
          '</div>',
        ].join(''),
      },
      {
        id: '6239',
        title: '[明日方舟]12月02日06:00版本更新停机维护公告',
        group: 'ANNOUNCEMENT',
        displayTimeMs: Date.parse('2026-12-01T12:00:00Z'),
        url: 'https://ak.hypergryph.com/news/6239',
        html: '<p>维护时间：</p><p>2026年12月02日06:00 ~ 12:00</p><p>维护补偿：至纯源石*5</p>',
      },
      {
        id: '1446',
        title: '《明日方舟》关于元旦假期未成年人游戏限时通知',
        group: 'ANNOUNCEMENT',
        displayTimeMs: Date.parse('2026-12-28T12:00:00Z'),
        url: 'https://ak.hypergryph.com/news/1446',
        html: '<p>未成年人防沉迷</p>',
      },
    ];

    const parsed = parseArknightsAnnouncements({ items, region: 'cn', now: FIXED_NOW_MS });
    assert.equal(parsed.warnings.length, 0);
    assert.ok(parsed.version);
    assert.equal(parsed.version.startTime, '2026-12-02T06:00:00+08:00');
    assert.equal(parsed.version.endTime, '2026-12-02T12:00:00+08:00');

    for (const ev of parsed.events) assertValidEventShape(ev);

    // 噪音已过滤
    assert.equal(parsed.events.some((e) => e.title.includes('未成年人')), false);

    // 0782 新装与复刻分开，且复刻无至纯源石*27误判奖励
    const skinNew = parsed.events.find((e) => e.title.includes('新装限时上架'));
    const skinRerun = parsed.events.find((e) => e.title.includes('限时复刻上架'));
    assert.ok(skinNew && skinRerun);
    assert.equal(skinNew.category, 'bp');
    assert.equal(skinRerun.category, 'bp');
    assert.equal(skinNew.rewards, '头像「兔兔桂花糖」');
    assert.equal(skinRerun.rewards, null);

    // 7359 组合包拆分成 2 个独立商品
    const pack1 = parsed.events.find((e) => e.title === '新年寻访组合包·中坚');
    const pack2 = parsed.events.find((e) => e.title === '罗德岛新年组合包');
    assert.ok(pack1 && pack2);
    assert.equal(pack1.startTime, '2026-12-24T04:00:00+08:00');
    assert.equal(pack2.startTime, '2027-01-01T00:00:00+08:00');
    assert.equal(pack1.rewards, '十连中坚寻访凭证*1');
    assert.equal(pack2.rewards, '十连寻访凭证*1、合成玉*2100、至纯源石*51');

    // 9670 与 7359 s3 的「跨年欢庆·同心」去重合并，保留封面图和两条来源链接
    const tongxin = parsed.events.filter((e) => e.title.includes('跨年欢庆·同心'));
    assert.equal(tongxin.length, 1);
    assert.equal(tongxin[0].category, 'banner');
    assert.equal(tongxin[0].bannerImage, 'https://web.hycdn.cn/upload/image/tongxin.jpg');
    assert.equal(tongxin[0].links.length, 2);
  });

  it('parses Global text announcements, strips title newlines, drops QoL stubs, and merges image-only banner duplicates', () => {
    const items = [
      {
        id: '1687',
        title: 'Bolívar Diagnosed Open',
        group: 'ACTIVITY',
        displayTimeMs: Date.UTC(2026, 11, 13, 12, 0, 0),
        url: 'https://ark-us-static-online.yo-star.com/announce/Android/announcement/1687.html',
        html: [
          '<div class="standerd-container">',
          '<div class="head-title-container"><span class="head-title">BOLÍVAR DIAGNOSED OPEN</span></div>',
          '<div class="content">',
          '<p><strong>01 NEW STORY COLLECTION EVENT: BOLÍVAR DIAGNOSED</strong><br/>EVENT STAGES DURATION: December 17, 2026, 08:00 – December 24, 2026, 03:59 (UTC-7)</p>',
          '<p><strong>02 LIMITED-TIME HEADHUNTING OPEN – DETERMINISTIC CHAOS</strong><br/>DURATION: December 17, 2026, 08:00 – December 31, 2026, 03:59 (UTC-7)</p>',
          '<p><strong>03 AUTO OPERATION OPTIMIZATION</strong><br/>DETAILS: QoL improvements.</p>',
          '</div></div>',
        ].join(''),
      },
      {
        id: '1672',
        title: 'Deterministic\nChaos',
        group: 'ACTIVITY',
        displayTimeMs: Date.UTC(2026, 11, 17, 12, 0, 0),
        url: 'https://ark-us-static-online.yo-star.com/announce/Android/announcement/1672.html',
        html: '<div class="banner-image-container cover"><a href="uniwebview://move?target=recruit"><img class="banner-image" src="https://ark-us-static-online.yo-star.com/announce/images/dc.jpg"/></a></div>',
      },
      {
        id: '1702',
        title: 'Act or Die Rerun',
        group: 'ACTIVITY',
        displayTimeMs: Date.UTC(2026, 11, 23, 12, 0, 0),
        url: 'https://ark-us-static-online.yo-star.com/announce/Android/announcement/1702.html',
        html: '<div class="content"><p><strong>01 SIDESTORY: ACT OR DIE RERUN</strong><br/>DURATION: December 26, 2026, 04:00 – January 9, 2027, 03:59 (UTC-7)<br/>REWARDS: [★★★★★: Miss.Christine], Module Materials</p></div>',
      },
      {
        id: '1090',
        title: 'Official Statement on Fair Play',
        group: 'SYSTEM',
        displayTimeMs: Date.UTC(2026, 6, 31, 12, 0, 0),
        url: 'https://ark-us-static-online.yo-star.com/announce/Android/announcement/1090.html',
        html: '<div class="content"><p>Fair play notice</p></div>',
      },
    ];

    const parsed = parseArknightsAnnouncements({ items, region: 'global', now: FIXED_NOW_MS });
    for (const ev of parsed.events) assertValidEventShape(ev);

    assert.equal(parsed.events.some((e) => /fair play/i.test(e.title)), false);
    assert.equal(parsed.events.some((e) => /auto operation optimization/i.test(e.title)), false);

    // 1672 纯图横幅已并入 1687 s2
    const dc = parsed.events.filter((e) => /deterministic chaos/i.test(e.title));
    assert.equal(dc.length, 1);
    assert.equal(dc[0].category, 'banner');
    assert.equal(dc[0].bannerImage, 'https://ark-us-static-online.yo-star.com/announce/images/dc.jpg');
    assert.equal(dc[0].startTime, '2026-12-17T08:00:00-07:00');
    assert.equal(dc[0].endTime, '2026-12-31T03:59:00-07:00');
    assert.equal(dc[0].links.length, 2);
    assert.ok(dc[0].links.every((l) => !l.url.startsWith('uniwebview:')));

    const actOrDie = parsed.events.find((e) => /act or die/i.test(e.title));
    assert.ok(actOrDie);
    assert.equal(actOrDie.category, 'event');
    assert.equal(actOrDie.rewards, '★★★★★: Miss.Christine');
  });

  it('deduplicateEvents keeps distinct series new-arrival vs rerun events apart', () => {
    const out = deduplicateEvents([
      {
        id: 'a',
        gameId: 'arknights',
        region: 'global',
        title: 'Test Collection New Arrival at the Outfit Store',
        category: 'bp',
        startTime: '2026-12-23T05:30:00-07:00',
        endTime: '2027-01-20T03:59:00-07:00',
        isLongTerm: false,
        tags: [],
      },
      {
        id: 'b',
        gameId: 'arknights',
        region: 'global',
        title: 'Test Collection Re-Edition at the Outfit Store',
        category: 'bp',
        startTime: '2026-12-23T05:30:00-07:00',
        endTime: '2027-01-20T03:59:00-07:00',
        isLongTerm: false,
        tags: [],
      },
    ]);
    assert.equal(out.length, 2);
  });

  it('returns warning on empty input', () => {
    const parsed = parseArknightsAnnouncements({ items: [], region: 'cn' });
    assert.deepEqual(parsed.events, []);
    assert.equal(parsed.version, null);
    assert.equal(parsed.warnings.length, 1);
  });
});
