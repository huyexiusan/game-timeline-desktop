import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildSilverPalaceAnnouncementUrls,
  buildSilverPalaceDetailPageUrl,
  fetchSilverPalaceAnnouncements,
  shouldSkipDetailFetch,
} from '../src/games/silverpalace/fetcher.mjs';
import {
  deduplicateEvents,
  extractLinks,
  extractRewards,
  htmlToText,
  parseDateTime,
  parseSilverPalaceAnnouncements,
  stripEmoji,
} from '../src/games/silverpalace/parser.mjs';
import { CATEGORY_KEYS } from '../src/schema.mjs';

function makeFixture() {
  const listItems = [
    {
      id: '55',
      title: '违规账号处罚公示-2026/12/29',
      cover: 'https://img.example/ban.jpg',
      banner_img: 'https://img.example/ban.jpg',
      desc: '违规账号处罚公示',
      category: 'announcements',
      show_time: 1798545359,
      tag: '',
      publish_date: '2026-12-29',
    },
    {
      id: '54',
      title: '修复与优化说明',
      cover: 'https://img.example/fix.jpg',
      banner_img: '',
      desc: '修复与优化说明',
      category: 'announcements',
      show_time: 1798096131,
      tag: '',
      publish_date: '2026-12-24',
    },
    {
      id: '17',
      title: '修复与优化说明',
      cover: 'https://img.example/fix-old.jpg',
      banner_img: 'https://img.example/fix-old.jpg',
      desc: '纯修复说明',
      category: 'announcements',
      show_time: 1784808000,
      tag: '',
      publish_date: '2026-07-23',
    },
    {
      id: '53',
      title: '《白银之城》工作室信笺',
      cover: 'https://img.example/letter.png',
      banner_img: 'https://img.example/letter.png',
      desc: '开发团队回应',
      category: 'news',
      show_time: 1797661560,
      tag: '',
      publish_date: '2026-12-19',
    },
    {
      id: '50',
      title: '稳定剂特殊补给',
      cover: 'https://img.example/stab.png',
      banner_img: 'https://img.example/stab.png',
      desc: '来自斜角诊所的包裹',
      category: 'announcements',
      show_time: 1797422400,
      tag: '',
      publish_date: '2026-12-16',
    },
    {
      id: '37',
      title: '致侦探的见面礼',
      cover: 'https://img.example/gift.jpg',
      banner_img: 'https://img.example/gift.jpg',
      desc: '连续3天邮件送达',
      category: 'news',
      show_time: 1797249600,
      tag: '',
      publish_date: '2026-12-14',
    },
    {
      id: '35',
      title: '「她心、炉芯」限时独白开场',
      cover: 'https://img.example/mono.jpg',
      banner_img: 'https://img.example/mono.jpg',
      desc: '限定5星动机「石中流火之谜」限时登场！',
      category: 'events',
      show_time: 1797213600,
      tag: '',
      publish_date: '2026-12-14',
    },
    {
      id: '33',
      title: '「蝼蚁的复仇」限时剧目开场',
      cover: 'https://img.example/drama.png',
      banner_img: 'https://img.example/drama.png',
      desc: '限定5星角色「灰姑娘」限时登场！',
      category: 'events',
      show_time: 1797213600,
      tag: '',
      publish_date: '2026-12-14',
    },
    {
      id: '36',
      title: '「拾星入夜」活动说明',
      cover: 'https://img.example/star.png',
      banner_img: 'https://img.example/star.png',
      desc: '拾星入夜有限奖池',
      category: 'events',
      show_time: 1797048000,
      tag: '',
      publish_date: '2026-12-12',
    },
    {
      id: '26',
      title: '版本日历',
      cover: 'https://img.example/cal.png',
      banner_img: 'https://img.example/cal.png',
      desc: '版本日历',
      category: 'events',
      show_time: 1797046200,
      tag: '',
      publish_date: '2026-12-12',
    },
    {
      id: '32',
      title: '特惠礼包上新一览',
      cover: 'https://img.example/pack.png',
      banner_img: 'https://img.example/pack-banner.jpg',
      desc: '商店上新',
      category: 'events',
      show_time: 1796979600,
      tag: '',
      publish_date: '2026-12-11',
    },
    {
      id: '34',
      title: '「侦探行令」说明',
      cover: 'https://img.example/bp.png',
      banner_img: 'https://img.example/bp.png',
      desc: '通行证说明',
      category: 'events',
      show_time: 1796961600,
      tag: '',
      publish_date: '2026-12-11',
    },
    {
      id: '24',
      title: '充值返还领取说明',
      cover: 'https://img.example/rebate.png',
      banner_img: 'https://img.example/rebate.png',
      desc: '充值返还',
      category: 'events',
      show_time: 1796959800,
      tag: '',
      publish_date: '2026-12-11',
    },
    {
      id: '28',
      title: '《白银之城》公测常见问题',
      cover: 'https://img.example/faq.png',
      banner_img: 'https://img.example/faq.png',
      desc: '公测FAQ',
      category: 'announcements',
      show_time: 1796954400,
      tag: '',
      publish_date: '2026-12-11',
    },
    {
      id: '27',
      title: '防沉迷系统说明',
      cover: 'https://img.example/anti.png',
      banner_img: 'https://img.example/anti.png',
      desc: '防沉迷',
      category: 'announcements',
      show_time: 1797217200,
      tag: '',
      publish_date: '2026-12-14',
    },
    {
      id: '25',
      title: '公平运营声明',
      cover: 'https://img.example/fair.png',
      banner_img: 'https://img.example/fair.png',
      desc: '公平运营',
      category: 'announcements',
      show_time: 1796954400,
      tag: '',
      publish_date: '2026-12-11',
    },
    {
      id: '20',
      title: '「秘密调查员」计划招募开启',
      cover: 'https://img.example/recruit.jpg',
      banner_img: 'https://img.example/recruit-banner.jpg',
      desc: '长期招募测试',
      category: 'announcements',
      show_time: 1791509400,
      tag: 'new',
      publish_date: '2026-10-09',
    },
  ];

  const details = [
    {
      id: '54',
      title: '修复与优化说明',
      content:
        '<h1>修复与优化说明</h1><p>■12月24日更新内容</p><p>I.修复了使用反应釜晶体购买精力时弹窗异常。</p><p>对于此次给侦探带来的不便，我们深表歉意，并为侦探准备了如下补偿：</p><p>「反应釜晶体」× 100</p><p>补偿将在问题修复后24小时内以游戏内邮件形式发放。</p><p>■12月19日更新内容</p><p>I.优化战斗手感。</p><p>■12月18日更新内容</p><p>对于此次给侦探带来的不便，我们深表歉意，并为侦探准备了如下补偿：</p><p>「反应釜晶体」× 100</p><p>补偿将在问题修复后24小时内以游戏内邮件形式发放。</p>',
    },
    {
      id: '17',
      title: '修复与优化说明',
      content: '<p>▍2026/7/23更新内容</p><p>修复了调研问卷中部分语言无法正常输入文本的问题。</p>',
    },
    {
      id: '53',
      title: '《白银之城》工作室信笺',
      content:
        '<p>※ 发放时间及内容</p><p>我们将于2026/12/19 18:00（UTC+8）通过游戏内邮件，向满足领取条件的侦探发放【助手简历集·5星】、【无心谜题集·5星】。</p><p>※ 邮件有效期</p><p>邮件自收到之日起180天内有效。</p><p>· 我们将在「旧愿与新雪」版本追加赠送「审视弹」*5 及「解谜弹」*5。</p>',
    },
    {
      id: '50',
      title: '稳定剂特殊补给',
      content:
        '<h1>【领取规则】</h1><p>发放时间：2026/12/16 20:00（UTC+8）- 版本更新维护前</p><p><br>发放条件：2027/1/25 5:59:59（UTC+8）前，创建游戏角色并解锁【邮件】功能。</p><p>发放内容：「稳定剂」×10</p>',
    },
    {
      id: '37',
      title: '致侦探的见面礼',
      content:
        '<h1>【领取规则】</h1><p>总计发放内容：【审视弹】×20、【解谜弹】×10。</p><p>发放时间：2026/12/15 10:00（服务器时间）- 版本更新维护前。</p><p>发放条件：2027年1月25日5:59:59（UTC+8）前，创建游戏角色并解锁【邮件】功能。</p><p>第一封：【审视弹】×10。</p><p>第二封：【解谜弹】×10。</p><p>第三封：【审视弹】×10。</p>',
    },
    {
      id: '35',
      title: '「她心、炉芯」限时独白开场',
      content:
        '<p>限定5星动机「石中流火之谜」限时登场！</p><h1>◇【开放时间】</h1><p>◆ 服务器开放后 ~ 2027年1月4日 11:59:59（服务器时间）</p>',
    },
    {
      id: '33',
      title: '「蝼蚁的复仇」限时剧目开场',
      content:
        '<p>限定5星角色「灰姑娘」限时登场！</p><h1>◇【开放时间】</h1><p>◆ 服务器开放后 ~ 2027年1月4日 11:59:59（服务器时间）</p>',
    },
    {
      id: '36',
      title: '「拾星入夜」活动说明',
      content:
        '<p>◇【活动时间】</p><p>◆ 1.0版本更新后 ~ 2027年1月25日5:59:59（UTC+8）</p><p>◆ 「哲人石」*90可兑换「流光之钥」*1。</p><p>◆ 奖池包含以下奖励：马匹「夜驰」、角色外观「魔法一夜」、审视弹*10、演绎弹*5、解谜弹*5、事务所名片「少女的心愿」、荣誉头衔「新衣照旧影」、画框「难忘之夜」</p>',
    },
    {
      id: '26',
      title: '版本日历',
      content: '<p>《白银之城》全球公测将于12月14日正式开启！以下为版本日历。</p>',
    },
    {
      id: '32',
      title: '特惠礼包上新一览',
      content:
        '<p>1.0版本中，游戏内商店将会上架「启幕珍赏」。</p><p>◇【上架时间】</p><p>◆ 1.0版本更新后 ~ 2027年1月25日 05:59:59（UTC+8）</p><p>◇【启幕珍赏】</p><p>◆ 登录3日总计可获得「反应釜晶体」*160、5星动机「镜中你我之谜」*1、「演绎弹」*1</p><p>◇【真相审视之匣】</p><p>◆ 购买礼包可获得「审视弹」*10及「盎司」*10000</p>',
    },
    {
      id: '34',
      title: '「侦探行令」说明',
      content:
        '<p>◇【开启时间】</p><p>◆ 1.0版本更新后 ~ 2027/2/17 3:59:59(服务器时间)</p><p>◆ 2027/2/17 2:59:59(服务器时间)将关闭本次活动中「真理的信标」和「真理的蓝图」的购买</p><p>◆ 可获得「演绎弹」*5、「反应釜晶体」*680、「审视弹」*5、肖像「真理寻索者」</p>',
    },
    {
      id: '24',
      title: '充值返还领取说明',
      content:
        '<p><a href="https://pay.leyuansu.com/store/silver/charge-reward.html?t=1">&gt;充值返还查询页面&lt;</a></p><p>邮件收取期限为公测开启后的365天内（含第365天）。</p><p><a href="mailto:silverpalace_kf@happyelements.com">联系客服</a></p>',
    },
    {
      id: '28',
      title: '《白银之城》公测常见问题',
      content: '<p>并将于2026年12月14日11:00(UTC+8)正式开服。</p>',
    },
    {
      id: '20',
      title: '「秘密调查员」计划招募开启',
      content:
        '<p>▍招募时间</p><p>「秘密调查员」计划的招募长期开放</p><p><a href="https://survey.leyuansu.com/s2/10117/2572/">https://survey.leyuansu.com/s2/10117/2572/</a></p>',
    },
  ];

  return {
    listData: { code: 0, data: { list: listItems, total_page: 1, current_page: 1 } },
    contentData: { code: 0, data: { list: details } },
  };
}

describe('silverpalace fetcher', () => {
  it('构造国服与国际服官方列表及详情页 URL', () => {
    const cn = buildSilverPalaceAnnouncementUrls('cn');
    assert.equal(cn.region, 'cn');
    assert.match(cn.listUrl, /^https:\/\/silverpalace\.leyuansu\.com\/server\/index\.php\/home\/news_list\?/);
    assert.equal(buildSilverPalaceDetailPageUrl(35, 'cn'), 'https://silverpalace.leyuansu.com/zh-cn/newsDetail?id=35');

    const gl = buildSilverPalaceAnnouncementUrls('global');
    assert.equal(gl.region, 'global');
    assert.match(gl.listUrl, /^https:\/\/silverpalace\.elementagames\.com\/server\/index\.php\/home\/news_list\?/);
    assert.equal(buildSilverPalaceDetailPageUrl(290, 'global'), 'https://silverpalace.elementagames.com/zh-cn/newsDetail?id=290');
  });

  it('过滤噪音标题，不拉取处罚公示/防沉迷详情', () => {
    assert.equal(shouldSkipDetailFetch('违规账号处罚公示-2026/12/29'), true);
    assert.equal(shouldSkipDetailFetch('防沉迷系统说明'), true);
    assert.equal(shouldSkipDetailFetch('公平运营声明'), true);
    assert.equal(shouldSkipDetailFetch('修复与优化说明'), false);
    assert.equal(shouldSkipDetailFetch('「她心、炉芯」限时独白开场'), false);
  });

  it('支持分页、最多3页上限、噪音跳过与并发详情抓取（含单条失败容错）', async () => {
    const requestedUrls = [];
    let activeDetails = 0;
    let peakDetails = 0;

    const mockFetch = async (url) => {
      requestedUrls.push(url);
      if (url.includes('news_list')) {
        const page = Number(new URL(url).searchParams.get('page'));
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              total_page: 5,
              current_page: page,
              server_time: 1798635281,
              list: [
                { id: `${page}01`, title: `违规账号处罚公示-p${page}` },
                { id: `${page}02`, title: `活动p${page}A` },
                { id: `${page}03`, title: `活动p${page}B` },
              ],
            },
          }),
          { status: 200 },
        );
      }

      activeDetails++;
      peakDetails = Math.max(peakDetails, activeDetails);
      await new Promise((r) => setTimeout(r, 10));
      activeDetails--;

      const id = new URL(url).searchParams.get('id');
      if (id === '203') {
        return new Response(JSON.stringify({ code: 500, msg: 'not found' }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          code: 0,
          data: { id, title: `活动${id}`, content: `<p>detail ${id}</p>` },
        }),
        { status: 200 },
      );
    };

    const res = await fetchSilverPalaceAnnouncements('cn', {
      maxPages: 3,
      concurrency: 5,
      timeoutMs: 8000,
      fetchImpl: mockFetch,
    });

    const listCalls = requestedUrls.filter((u) => u.includes('news_list'));
    assert.equal(listCalls.length, 3);
    assert.equal(res.listData.data.list.length, 9);
    assert.equal(res.contentData.data.list.length, 5);
    assert.equal(requestedUrls.some((u) => u.includes('id=101')), false);
    assert.ok(peakDetails <= 5);
    assert.equal(res.warnings.length, 1);
    assert.match(res.warnings[0], /id=203/);
  });
});

describe('silverpalace parser helpers', () => {
  it('清理 HTML 标签与 Emoji，保留 ® 符号', () => {
    assert.equal(stripEmoji('🎉 「拾星入夜」PlayStation®5 ✨'), '「拾星入夜」PlayStation®5');
    assert.equal(htmlToText('<p>第一行🎉</p><p>第二行&times;10</p>'), '第一行\n第二行×10');
  });

  it('解析中文与斜杠日期时间（含无空格时刻）', () => {
    assert.equal(parseDateTime('2027年1月25日5:59:59（UTC+8）', { isEnd: true }), '2027-01-25T05:59:59+08:00');
    assert.equal(parseDateTime('2026/12/15 10:00（服务器时间）'), '2026-12-15T10:00:00+08:00');
    assert.equal(parseDateTime('12月14日正式开启', { defaultYear: 2026 }), '2026-12-14T00:00:00+08:00');
  });

  it('提取安全链接并排除图片与 mailto', () => {
    const links = extractLinks(
      '<a href="https://pay.leyuansu.com/store/silver/charge-reward.html?t=1">&gt;充值返还查询页面&lt;</a>' +
        '<a href="https://img.example/a.png">图</a>' +
        '<a href="mailto:test@example.com">邮箱</a>' +
        '<a href="https://survey.leyuansu.com/s2/10117/2572/">https://survey.leyuansu.com/s2/10117/2572/</a>',
    );
    assert.deepEqual(links, [
      { label: '充值返还查询页面', url: 'https://pay.leyuansu.com/store/silver/charge-reward.html?t=1' },
      { label: '招募问卷', url: 'https://survey.leyuansu.com/s2/10117/2572/' },
    ]);
  });

  it('奖励提取过滤兑换消耗与非补偿条目', () => {
    assert.equal(extractRewards('「哲人石」*90可兑换「流光之钥」*1。审视弹*10、马匹「夜驰」'), '审视弹*10、马匹「夜驰」');
    assert.equal(extractRewards('修复了使用反应釜晶体购买精力弹窗异常。', { mode: 'compensation' }), null);
    assert.equal(
      extractRewards('准备了如下补偿：「反应釜晶体」× 100\n补偿将在24小时内发放。', { mode: 'compensation' }),
      '反应釜晶体*100',
    );
  });
});

describe('parseSilverPalaceAnnouncements', () => {
  it('提取版本上下文、各类活动时间、奖励、封面图、官方详情链接并过滤噪音', () => {
    const { events, version, warnings } = parseSilverPalaceAnnouncements({ ...makeFixture(), region: 'cn' });
    assert.deepEqual(warnings, []);
    assert.ok(version);
    assert.equal(version.number, '1.0');
    assert.equal(version.startTime, '2026-12-14T11:00:00+08:00');
    assert.equal(version.endTime, '2027-01-25T05:59:59+08:00');

    // 噪音与纯补丁被跳过
    for (const forbidden of ['违规账号处罚公示', '防沉迷系统说明', '公平运营声明', '公测常见问题']) {
      assert.equal(events.some((e) => e.title.includes(forbidden)), false, `不应包含: ${forbidden}`);
    }
    assert.equal(events.some((e) => e.sourceId === '17'), false, '纯修复补丁不应入表');

    // 含补偿的修复公告被保留
    const fixComp = events.find((e) => e.sourceId === '54');
    assert.ok(fixComp);
    assert.equal(fixComp.category, 'login');
    assert.equal(fixComp.rewards, '反应釜晶体*100');
    assert.equal(fixComp.subtitle, '邮件补偿：反应釜晶体*100（12月24日、12月18日）');
    assert.equal(fixComp.endTime, null);
    assert.equal(fixComp.isLongTerm, true);
    assert.equal(fixComp.bannerImage, 'https://img.example/fix.jpg');

    // 限时独白与限时剧目均为 banner
    const mono = events.find((e) => e.sourceId === '35');
    assert.ok(mono);
    assert.equal(mono.category, 'banner');
    assert.equal(mono.startTime, '2026-12-14T11:00:00+08:00');
    assert.equal(mono.endTime, '2027-01-04T11:59:59+08:00');
    assert.equal(mono.rewards, null);
    assert.match(mono.subtitle, /石中流火之谜/);

    const drama = events.find((e) => e.sourceId === '33');
    assert.ok(drama);
    assert.equal(drama.category, 'banner');
    assert.match(drama.subtitle, /灰姑娘/);

    // 致侦探的见面礼 & 稳定剂特殊补给
    const gift = events.find((e) => e.sourceId === '37');
    assert.ok(gift);
    assert.equal(gift.category, 'login');
    assert.equal(gift.startTime, '2026-12-15T10:00:00+08:00');
    assert.equal(gift.endTime, '2027-01-25T05:59:59+08:00');
    assert.equal(gift.rewards, '审视弹*20、解谜弹*10');
    assert.equal(gift.isLongTerm, false);

    const stab = events.find((e) => e.sourceId === '50');
    assert.ok(stab);
    assert.equal(stab.category, 'login');
    assert.equal(stab.startTime, '2026-12-16T20:00:00+08:00');
    assert.equal(stab.endTime, '2027-01-25T05:59:59+08:00');
    assert.equal(stab.rewards, '稳定剂*10');

    // 工作室信笺仅取本期邮件奖励，不混入未来版本承诺
    const letter = events.find((e) => e.sourceId === '53');
    assert.ok(letter);
    assert.equal(letter.category, 'community');
    assert.equal(letter.startTime, '2026-12-19T18:00:00+08:00');
    assert.equal(letter.endTime, null);
    assert.equal(letter.rewards, '助手简历集·5星、无心谜题集·5星');

    // 拾星入夜
    const star = events.find((e) => e.sourceId === '36');
    assert.ok(star);
    assert.equal(star.category, 'event');
    assert.equal(star.startTime, '2026-12-14T11:00:00+08:00');
    assert.equal(star.endTime, '2027-01-25T05:59:59+08:00');
    assert.match(star.rewards, /马匹「夜驰」/);
    assert.equal(star.rewards.includes('哲人石'), false);

    // 版本日历 -> version
    const cal = events.find((e) => e.sourceId === '26');
    assert.ok(cal);
    assert.equal(cal.category, 'version');
    assert.equal(cal.startTime, '2026-12-14T11:00:00+08:00');
    assert.equal(cal.endTime, '2027-01-25T05:59:59+08:00');

    // 侦探行令 & 特惠礼包 -> bp
    const bp = events.find((e) => e.sourceId === '34');
    assert.ok(bp);
    assert.equal(bp.category, 'bp');
    assert.equal(bp.endTime, '2027-02-17T03:59:59+08:00');
    assert.match(bp.subtitle, /2027\/2\/17 2:59:59/);

    const pack = events.find((e) => e.sourceId === '32');
    assert.ok(pack);
    assert.equal(pack.category, 'bp');
    assert.equal(pack.bannerImage, 'https://img.example/pack-banner.jpg');
    assert.match(pack.subtitle, /启幕珍赏/);

    // 充值返还 & 招募链接
    const rebate = events.find((e) => e.sourceId === '24');
    assert.ok(rebate);
    assert.equal(rebate.category, 'other');
    assert.equal(rebate.endTime, null);
    assert.equal(rebate.isLongTerm, true);
    assert.deepEqual(rebate.links, [
      { label: '充值返还查询页面', url: 'https://pay.leyuansu.com/store/silver/charge-reward.html?t=1' },
    ]);

    const recruit = events.find((e) => e.sourceId === '20');
    assert.ok(recruit);
    assert.equal(recruit.category, 'community');
    assert.equal(recruit.endTime, null);
    assert.equal(recruit.isLongTerm, true);
    assert.deepEqual(recruit.links, [
      { label: '招募问卷', url: 'https://survey.leyuansu.com/s2/10117/2572/' },
    ]);

    // Schema 校验
    for (const ev of events) {
      assert.equal(ev.gameId, 'silverpalace');
      assert.equal(ev.region, 'cn');
      assert.equal(ev.isManual, false);
      assert.ok(CATEGORY_KEYS.includes(ev.category), `非法分类: ${ev.category}`);
      assert.equal(ev.sourceUrl, `https://silverpalace.leyuansu.com/zh-cn/newsDetail?id=${ev.sourceId}`);
      assert.equal(typeof ev.isLongTerm, 'boolean');
      assert.ok(Array.isArray(ev.tags));
      if (ev.links) {
        assert.ok(ev.links.length > 0);
      }
    }
  });

  it('deduplicateEvents 合并同分类同标题事件并保留更完整字段', () => {
    const out = deduplicateEvents([
      {
        id: 'a',
        category: 'event',
        title: '「拾星入夜」活动说明',
        startTime: '2026-12-14T11:00:00+08:00',
        endTime: null,
        isLongTerm: true,
        description: '短',
        bannerImage: null,
        sourceUrl: 'https://a',
        rewards: null,
        timeNote: null,
        tags: ['t1'],
      },
      {
        id: 'b',
        category: 'event',
        title: '「拾星入夜」',
        startTime: '2026-12-14T11:00:00+08:00',
        endTime: '2027-01-25T05:59:59+08:00',
        isLongTerm: false,
        description: '更长的描述',
        bannerImage: 'https://img/b.png',
        sourceUrl: 'https://b',
        rewards: '审视弹*10',
        timeNote: '2026-12-14 ~ 2027-01-25',
        tags: ['t2'],
        links: [{ label: '活动页', url: 'https://act.example' }],
      },
    ]);
    assert.equal(out.length, 1);
    assert.equal(out[0].endTime, '2027-01-25T05:59:59+08:00');
    assert.equal(out[0].isLongTerm, false);
    assert.equal(out[0].rewards, '审视弹*10');
    assert.deepEqual(out[0].tags, ['t2', 't1']);
    assert.equal(out[0].links.length, 1);
  });
});
