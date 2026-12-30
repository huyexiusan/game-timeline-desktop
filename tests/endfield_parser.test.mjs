import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ENDFIELD_USER_AGENT,
  buildEndfieldAnnouncementUrls,
  fetchEndfieldAnnouncements,
} from '../src/games/endfield/fetcher.mjs';
import {
  extractLinks,
  extractRewards,
  parseDateTime,
  parseEndfieldAnnouncements,
  stripEmoji,
  stripHtmlInline,
  unwrapExternalUrl,
} from '../src/games/endfield/parser.mjs';
import { CATEGORY_KEYS } from '../src/schema.mjs';

const EMOJI_CHECK_RE = /(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)/u;

function makeCnFixture() {
  const versionHtml = [
    '<p>亲爱的管理员：</p>',
    '<p>欢迎来到全新版本「穿越甚大蘑境与你相逢」！🎉</p>',
    '<p>▼//更新维护及补偿说明</p>',
    '<p>■ 更新维护时间</p>',
    '<p>2026/11/25 06:00 - 2026/11/25 12:00（UTC+8）</p>',
    '<p>■ 更新维护及问题修复补偿说明</p>',
    '<p>· 更新维护补偿内容：【嵌晶玉】×900</p>',
    '<p>· 问题修复补偿内容：【嵌晶玉】×900</p>',
    '<p>· 发放时间：2026/11/25更新维护后 - 下次版本更新维护前</p>',
    '<p>▼//版本全新内容</p>',
    '<p>■ 全新寻访及申领</p>',
    '<p>1.「锻砧、行囊与蜜糖」特许寻访</p>',
    '<p>· 开放时间：「穿越甚大蘑境与你相逢」版本更新后 - 2026/12/23 11:59（服务器时间）</p>',
    '<p>· 寻访说明：「锻砧、行囊与蜜糖」特许寻访中，6星干员【小刻】获取概率提升。</p>',
    '<p>2.「绯红瑰宝」重构寻访1</p>',
    '<p>· 开放时间：2026/12/16 12:00（服务器时间） - 版本更新维护前</p>',
    '<p>· 寻访说明：「绯红瑰宝」重构寻访1中，6星干员【洛茜】获取概率提升。</p>',
    '<p>3.「赤獠申领」重构申领1开放</p>',
    '<p>· 开放时间：2026/12/16 12:00（服务器时间） - 版本更新维护前</p>',
    '<p>· 申领说明：「赤獠申领」重构申领1中，概率提升的6星武器为【狼之绯（单手剑）】。</p>',
    '<p>■ 全新活动</p>',
    '<p>1.「蜜饼是我的祈愿」叙事活动</p>',
    '<p>· 活动时间：「穿越甚大蘑境与你相逢」版本期间</p>',
    '<p>· 活动说明：完成支线任务「蜜饼是我的祈愿」，可获得【嵌晶玉】×600、【初级认知载体】等奖励。</p>',
    '<p>2.「理智补给」限时活动</p>',
    '<p>· 活动时间：</p>',
    '<p>2026/12/09 04:00 - 2026/12/16 04:00（服务器时间）</p>',
    '<p>2026/12/31 04:00 - 2027/01/07 04:00（服务器时间）</p>',
    '<p>· 活动说明：每日完成指定任务即可领取理智补给奖励【理智消耗许可】及【应急理智加强剂】。</p>',
    '<p>3.「方兴！竞技大会！」挑战活动</p>',
    '<p>· 活动时间：2026/12/16 12:00（服务器时间） - 版本更新维护前</p>',
    '<p>· 活动说明：可领取【嵌晶玉】×1200、【头像框·摘冠者的耀星】等奖励。</p>',
    '<p>■ 活动及玩法更新</p>',
    '<p>1.「战争回响」常驻挑战玩法更新</p>',
    '<p>○「游离赛季」</p>',
    '<p>· 赛季更新：「穿越甚大蘑境与你相逢」版本更新后 - 2026/12/16 11:59（服务器时间）</p>',
    '<p>· 更新说明：完成所有新增关卡的普通难度即可领取【嵌晶玉】×300等奖励。</p>',
    '<p>○「警觉赛季」</p>',
    '<p>· 赛季更新：2026/12/16 12:00（服务器时间） - 版本更新维护前</p>',
    '<p>· 更新说明：完成所有新增关卡的普通难度即可领取【嵌晶玉】×300等奖励。</p>',
    '<p>2.「影拓丰碑」挑战玩法更新，开放「暴君武装」特殊系列关卡</p>',
    '<p>· 开放时间：2026/12/02 12:00（服务器时间）</p>',
    '<p>· 更新说明：累计可获得【存续的痕迹】【高阶培养自选箱Ⅱ】等奖励。</p>',
    '<p>同时，玩法更新后还将同步开放「丰碑揭示·暴虐」限时挑战活动</p>',
    '<p>· 活动时间：2026/12/02 12:00 - 2026/12/23 04:00（服务器时间）</p>',
    '<p>· 活动说明：即可领取【嵌晶玉】×1200、【高阶培养自选箱Ⅱ】等活动奖励。</p>',
    '<p>3.「密境行者」特别篇 空间组更新</p>',
    '<p>· 更新时间：2026/12/27 12:00（服务器时间）</p>',
    '<p>· 更新说明：新空间组「菌类秘事」，累计可领取【嵌晶玉】×600、【存续的痕迹】等活动奖励。</p>',
  ].join('');

  return {
    code: 0,
    msg: '',
    data: {
      list: [
        {
          cid: '5402',
          type: 0,
          tab: 'updates',
          startAt: 1795568400,
          title: '版本更新说明',
          header: '「穿越甚大蘑境与你相逢」版本更新说明',
          data: { html: `<img src="https://example.com/ver.jpg">${versionHtml}`, linkType: 1 },
        },
        {
          cid: '5401',
          type: 0,
          tab: 'events',
          startAt: 1795561200,
          title: '新版本\n日历',
          header: '「穿越甚大蘑境与你相逢」版本日历',
          data: { html: '<img src="https://example.com/cal.png">', linkType: 1 },
        },
        {
          cid: '7174',
          type: 0,
          tab: 'events',
          startAt: 1797330600,
          title: '重构寻访\n重构申领',
          header: '「绯红瑰宝」重构寻访1与「赤獠申领」重构申领1开放',
          data: {
            html: [
              '<img src="https://example.com/rossi.jpg">',
              '<img src="https://example.com/sword.jpg">',
              '<p>「绯红瑰宝」重构寻访1开放期间，6星干员【洛茜】获取概率提升！</p>',
              '<p>「赤獠申领」重构申领1开放期间，6星武器【狼之绯（单手剑）】获取概率提升！</p>',
              '<p>▼//开放时间</p><p>2026/12/16 12:00（服务器时间） - 版本更新维护前</p>',
            ].join(''),
            linkType: 1,
          },
        },
        {
          cid: '2015',
          type: 0,
          tab: 'events',
          startAt: 1796947200,
          title: '感恩答谢\n致管理员',
          header: '感恩答谢 | 致管理员的谢礼',
          data: {
            html: [
              '<p>▼//感恩答谢 | 致管理员的谢礼</p>',
              '<p>· 谢礼内容：总计【嵌晶玉】×3000</p>',
              '<p>· 发放时间：2026/12/12 12:00（服务器时间）- 版本更新维护前</p>',
              '<p>· 发放说明：2026/12/12 - 2026/12/14 每日发放【嵌晶玉】×1000，总计【嵌晶玉】×3000。</p>',
              '<p>此外，特别答谢 | 致管理员的谢礼也仍在发放时间内，包含【嵌晶玉】×3000。</p>',
            ].join(''),
            linkType: 1,
          },
        },
        {
          cid: '0671',
          type: 0,
          tab: 'events',
          startAt: 1798548900,
          title: '周年庆典月卡',
          header: '「周年庆典月卡」赠礼活动',
          data: {
            html: [
              '<p>▼//活动时间</p><p>2026/12/29 闪断更新后 - 2027/02/01 04:00（服务器时间）</p>',
              '<p>▼//活动奖励</p><p>累计最多可获得【嵌晶玉】×6000、【应急理智加强剂】×30及【理智消耗许可】×120。</p>',
              '<p>▼//活动说明</p><p>每日登录即可获得【嵌晶玉】×200。</p>',
            ].join(''),
            linkType: 1,
          },
        },
        {
          cid: '4590',
          type: 0,
          tab: 'events',
          startAt: 1797220800,
          title: '行军者的报到',
          header: '「行军者的报到」馈赠活动',
          data: {
            html: [
              '<p>▼//活动时间</p><p>2026/12/16 12:00（服务器时间） - 版本更新维护前</p>',
              '<p>▼//活动说明</p><p>· 共可获得全新5星干员【米米诺】、【米米诺的信物】×5及全新5星武器【明日之星（手铳）】×6。</p>',
            ].join(''),
            linkType: 1,
          },
        },
        {
          cid: '8831',
          type: 0,
          tab: 'events',
          startAt: 1798601400,
          title: '苍白异动',
          header: '「苍白异动」限时签到活动说明',
          data: {
            html: [
              '<p>▼//活动时间</p><p>2026/12/31 12:00（服务器时间） - 版本更新维护前</p>',
              '<p>· 完成3日签到累计可领取【基础寻访凭证】×2及【嵌晶玉】×500等奖励。</p>',
            ].join(''),
            linkType: 1,
          },
        },
        {
          cid: '2014',
          type: 0,
          tab: 'events',
          startAt: 1798601400,
          title: '理智补给',
          header: '「理智补给」限时活动说明',
          data: {
            html: [
              '<p>▼//活动时间</p><p>2026/12/31 04:00 - 2027/01/07 04:00（服务器时间）</p>',
              '<p>▼//活动奖励</p><p>可获得【应急理智加强剂】×4、【理智消耗许可】×8。</p>',
            ].join(''),
            linkType: 1,
          },
        },
        {
          cid: '2006',
          type: 0,
          tab: 'events',
          startAt: 1798548900,
          title: '新版本导览',
          header: '「苍白的终结者」新版本导览上线丨预约并浏览即可领嵌晶玉×2000！✨',
          data: {
            html: [
              '<p>共可领取【嵌晶玉】×2000、【折金票】×10000、【初级认知载体】×8、【武器检查套组】×4。</p>',
              '<p>预约及奖励领取时间：2026/12/29 - 2027/01/07 04:00（UTC+8）</p>',
              '<p><a href="https://endfield.hypergryph.com/version_briefing/latest?u8_token={u8_token}&amp;server={server}">点击前往</a></p>',
            ].join(''),
            linkType: 1,
          },
        },
        {
          cid: '5409',
          type: 0,
          tab: 'events',
          startAt: 1797310800,
          title: '方兴！\n竞技大会！',
          header: '「方兴！竞技大会！」挑战活动说明',
          data: {
            html: [
              '<img src="https://example.com/arena.jpg">',
              '<p>▼//活动时间</p><p>2026/12/16 12:00（服务器时间） - 版本更新维护前</p>',
              '<p>▼//活动奖励</p><p>可领取【嵌晶玉】【头像框·摘冠者的耀星】等奖励。</p>',
            ].join(''),
            linkType: 1,
          },
        },
        {
          cid: '8835',
          type: 0,
          tab: 'events',
          startAt: 1795561200,
          title: '蜜饼是我的祈愿',
          header: '「蜜饼是我的祈愿」小刻叙事活动说明',
          data: {
            html: [
              '<img src="https://example.com/honey.jpg">',
              '<p>▼//活动时间</p><p>「穿越甚大蘑境与你相逢」版本期间</p>',
              '<p>· 可获得【嵌晶玉】【初级认知载体】【协议棱柱组】。</p>',
            ].join(''),
            linkType: 1,
          },
        },
        {
          cid: '1245',
          type: 0,
          tab: 'news',
          startAt: 1798614000,
          title: '华法琳的工作日\n活动开启！',
          header: '',
          data: {
            url: 'https://example.com/workday.jpg',
            link: 'https://bbs.hycdn.cn/u-link/download.html?schema=skland%3A%2F%2Fweb%3Furl%3Dhttps%253A%252F%252Fact.skland.com%252Fmini-game%252Fworkday%253Fheader%253D0',
            linkType: 1,
            html: '',
          },
        },
        {
          cid: '1250',
          type: 0,
          tab: 'updates',
          startAt: 1795561200,
          title: '新版本\n组合包',
          header: '「穿越甚大蘑境与你相逢」组合包说明',
          data: {
            html: [
              '<img src="https://example.com/bundle.jpg">',
              '<p>■ 协议源流组合包</p>',
              '<p>· 组合包价格：198元</p>',
              '<p>· 可购买时间：「穿越甚大蘑境与你相逢」版本期间</p>',
              '<p>· 组合包内容：【特许寻访凭证】×10、【武库配额】×2000、【存续的痕迹】×10</p>',
              '<p>■ 漫野寻访组合包</p>',
              '<p>· 组合包价格：98元</p>',
              '<p>· 可购买时间：「穿越甚大蘑境与你相逢」版本更新后 - 2026/12/23 11:59（服务器时间）</p>',
              '<p>· 组合包内容：【漫野探奇寻访凭证】×10、【折金票】×80000</p>',
            ].join(''),
            linkType: 1,
          },
        },
        {
          cid: '9769',
          type: 0,
          tab: 'updates',
          startAt: 1795561200,
          title: '协议通行证\n蘑境',
          header: '「协议通行证·蘑境」说明',
          data: {
            html: [
              '<p>▼//开放时间</p><p>「穿越甚大蘑境与你相逢」版本期间</p>',
              '<p>使用【衍质源石】解锁「源石配给」后，可获得【基础寻访凭证】【武器补给·蘑境】【协议化武器原型】。</p>',
            ].join(''),
            linkType: 1,
          },
        },
        {
          cid: '3923',
          type: 0,
          tab: 'updates',
          startAt: 1797328800,
          title: '战争回响\n警觉赛季',
          header: '「战争回响 - 警觉赛季」赛季更新说明',
          data: {
            html: '<p>▼//赛季时间</p><p>2026/12/16 12:00（服务器时间） - 版本更新维护前</p><p>新增3个全新关卡。</p>',
            linkType: 1,
          },
        },
        {
          cid: '3921',
          type: 0,
          tab: 'updates',
          startAt: 1797994800,
          title: '版本调研问卷',
          header: '「穿越甚大蘑境与你相逢」版本调研问卷',
          data: {
            html: '<p>成功提交问卷后，送上【嵌晶玉】×300的问卷答谢礼。</p><p>▼//问卷发放时间</p><p>2026/12/24 12:00（UTC+8）</p>',
            linkType: 1,
          },
        },
        {
          cid: '9999',
          type: 0,
          tab: 'updates',
          startAt: 1797994800,
          title: '无奖励反馈问卷',
          header: '体验反馈问卷',
          data: {
            html: '<p>诚邀填写问卷提供建议，感谢支持！</p>',
            linkType: 1,
          },
        },
        {
          cid: '0682',
          type: 0,
          tab: 'news',
          startAt: 1796184000,
          title: '森空岛\n12月签到开启',
          header: '',
          data: { url: 'https://example.com/skd.png', link: 'https://game.skland.com/endfield/sign-in', linkType: 1, html: '' },
        },
        {
          cid: '3925',
          type: 0,
          tab: 'news',
          startAt: 1795579200,
          title: '完成高校认证\n领专属福利',
          header: '',
          data: { url: 'https://example.com/campus.png', link: 'https://endfield.hypergryph.com/activity/campus-auth/?u8_token={u8_token}', linkType: 1, html: '' },
        },
        {
          cid: '1392',
          type: 0,
          tab: 'news',
          startAt: 1769040000,
          title: '关注社媒领奖励',
          header: '',
          data: { url: 'https://example.com/social.jpg', link: 'https://ef-webview.hypergryph.com/act/social-media', linkType: 2, html: '' },
        },
        {
          cid: '8977',
          type: 0,
          tab: 'updates',
          startAt: 1769036400,
          title: '公平运营声明',
          header: '《明日方舟：终末地》公平运营声明',
          data: { html: '<p>禁止外挂</p>', linkType: 1 },
        },
        {
          cid: '7201',
          type: 0,
          tab: 'updates',
          startAt: 1769036400,
          title: '未成年人\n成长护航指引',
          header: '《明日方舟：终末地》未成年人成长护航指引',
          data: { html: '<p>防沉迷</p>', linkType: 1 },
        },
        {
          cid: '8976',
          type: 0,
          tab: 'updates',
          startAt: 1769036400,
          title: '集成工业\n使用说明',
          header: '集成工业系统及蓝图功能使用声明',
          data: { html: '<p>用户协议</p>', linkType: 1 },
        },
        {
          cid: '1386',
          type: 1,
          tab: 'updates',
          startAt: 1773279000,
          title: '风险提示',
          header: '风险提示',
          data: { html: '<p>谨防诈骗</p>', linkType: 1 },
        },
        {
          cid: '1303',
          type: 1,
          tab: 'updates',
          startAt: 1770778800,
          title: '账号安全提醒',
          header: '账号安全提醒',
          data: { html: '<p>注意账号安全</p>', linkType: 1 },
        },
        {
          cid: '8834',
          type: 0,
          tab: 'updates',
          startAt: 1795662000,
          title: '更新修复说明',
          header: '更新修复说明',
          data: { html: '<p>修复若干问题</p>', linkType: 1 },
        },
        {
          cid: '6340',
          type: 0,
          tab: 'updates',
          startAt: 1795573800,
          title: '已知问题说明',
          header: '已知问题说明',
          data: { html: '<p>已知问题</p>', linkType: 1 },
        },
        {
          cid: '6472',
          type: 0,
          tab: 'updates',
          startAt: 1769011200,
          title: '功能使用说明',
          header: '集成工业系统及蓝图功能使用声明',
          data: { html: '<p>说明</p>', linkType: 1 },
        },
        {
          cid: '3927',
          type: 0,
          tab: 'news',
          startAt: 1795320000,
          title: '智能推荐\n功能上线',
          header: '',
          data: { html: '', linkType: 1 },
        },
        {
          cid: '3068',
          type: 0,
          tab: 'news',
          startAt: 1769036400,
          title: '游戏工具指南',
          header: '《明日方舟：终末地》游戏工具指南',
          data: { html: '<p>工具指南</p>', linkType: 1 },
        },
        {
          cid: '1353',
          type: 0,
          tab: 'news',
          startAt: 1795579200,
          title: '官方充值网站\n现已上线',
          header: '',
          data: { html: '', link: 'https://topup.gryphline.com/endfield', linkType: 1 },
        },
        {
          cid: '0000',
          type: 0,
          tab: 'news',
          startAt: 1795579200,
          title: '   ',
          header: '',
          data: { html: '', linkType: 1 },
        },
      ],
    },
  };
}

describe('终末地 fetcher', () => {
  it('构建国服与国际服官方聚合公告地址', () => {
    const cn = buildEndfieldAnnouncementUrls('cn');
    const os = buildEndfieldAnnouncementUrls('global');
    assert.match(cn.listUrl, /^https:\/\/game-hub\.hypergryph\.com\/bulletin\/v2\/aggregate\?/);
    assert.match(cn.listUrl, /code=endfield_5SD9TN/);
    assert.match(cn.listUrl, /channel=1/);
    assert.match(os.listUrl, /^https:\/\/game-hub\.gryphline\.com\/bulletin\/v2\/aggregate\?/);
    assert.match(os.listUrl, /code=endfield_U35PW8/);
    assert.match(os.listUrl, /channel=6/);
    assert.match(os.listUrl, /server=3/);
  });

  it('fetchEndfieldAnnouncements 携带 HGSDK UA 并校验业务错误与 HTTP 错误', async () => {
    let seenHeaders = null;
    const res = await fetchEndfieldAnnouncements('cn', {
      fetchImpl: async (_url, init) => {
        seenHeaders = init.headers;
        return { ok: true, status: 200, async json() { return { code: 0, msg: '', data: { list: [] } }; } };
      },
    });
    assert.equal(seenHeaders['User-Agent'], ENDFIELD_USER_AGENT);
    assert.equal(res.region, 'cn');
    assert.ok(res.fetchedAt);

    await assert.rejects(
      () => fetchEndfieldAnnouncements('global', {
        fetchImpl: async () => ({ ok: true, status: 200, async json() { return { code: 1001, msg: 'bad' }; } }),
      }),
      /业务错误/,
    );
    await assert.rejects(
      () => fetchEndfieldAnnouncements('cn', {
        fetchImpl: async () => ({ ok: false, status: 502, async json() { return {}; } }),
      }),
      /HTTP 502/,
    );
  });
});

describe('终末地工具函数', () => {
  it('stripEmoji 与 stripHtmlInline 去除 emoji、HTML 与中文多余换行空格', () => {
    assert.equal(stripEmoji('活动开启🎉✨🔥'), '活动开启');
    assert.equal(stripHtmlInline('方兴！\n竞技大会！'), '方兴！竞技大会！');
    assert.equal(stripHtmlInline('“幸运萝卜”\n的妙趣游乐'), '“幸运萝卜”的妙趣游乐');
    assert.equal(stripHtmlInline('WhatsApp\n账号绑定'), 'WhatsApp 账号绑定');
    assert.equal(parseDateTime('2026/12/31 12:00（服务器时间）'), '2026-12-31T12:00:00+08:00');
  });

  it('unwrapExternalUrl 解包嵌套 skport/skland 链接并移除 token 占位符', () => {
    const doubleWrapped =
      'https://static.skport.com/u-link/download.html?schema=skport%3A%2F%2Fweb%3Furl%3Dhttps%253A%252F%252Fstatic.skport.com%252Fu-link%252Fdownload.html%253Fschema%253Dskport%25253A%25252F%25252Fweb%25253Furl%25253Dhttps%2525253A%2525252F%2525252Fgame.skport.com%2525252Fendfield%2525252Fsign-in%2525253Fheader%2525253D0';
    assert.equal(unwrapExternalUrl(doubleWrapped), 'https://game.skport.com/endfield/sign-in?header=0');
    assert.equal(
      unwrapExternalUrl('https://endfield.hypergryph.com/version_briefing/latest?u8_token={u8_token}&amp;server={server}'),
      'https://endfield.hypergryph.com/version_briefing/latest',
    );
    const links = extractLinks('<a href="https://example.com/pic.png">图</a><a href="https://www.bilibili.com/blackboard/era/abc.html">点击前往</a>');
    assert.deepEqual(links, [{ label: 'B站', url: 'https://www.bilibili.com/blackboard/era/abc.html' }]);
  });

  it('extractRewards 保留武器检查套组、避免重复、不把价格或解锁消耗误判为奖励', () => {
    assert.equal(
      extractRewards('【嵌晶玉】×2000、【折金票】×10000、【初级认知载体】×8、【武器检查套组】×4'),
      '嵌晶玉×2000、折金票×10000、初级认知载体×8、武器检查套组×4',
    );
    assert.equal(
      extractRewards('全新5星干员【米米诺】、【米米诺的信物】×5及全新5星武器【明日之星（手铳）】×6'),
      '5星干员「米米诺」、5星武器「明日之星（手铳）」×6、米米诺的信物×5',
    );
    assert.equal(
      extractRewards('· 组合包价格：198元\n· 组合包内容：【特许寻访凭证】×10、【武库配额】×2000'),
      '特许寻访凭证×10、武库配额×2000',
    );
    assert.equal(
      extractRewards('使用【衍质源石】解锁「源石配给」后，可获得【基础寻访凭证】【武器补给·蘑境】【协议化武器原型】。'),
      '基础寻访凭证、武器补给·蘑境、协议化武器原型',
    );
  });
});

describe('终末地解析器 parseEndfieldAnnouncements', () => {
  it('提取真实版本信息（不编造未知结束日期与版本号）并解析补偿时间', () => {
    const { events, version, warnings } = parseEndfieldAnnouncements({ listData: makeCnFixture(), region: 'cn' });
    assert.deepEqual(warnings, []);
    assert.equal(version.number, null);
    assert.equal(version.name, '穿越甚大蘑境与你相逢');
    assert.equal(version.updateStartTime, '2026-11-25T06:00:00+08:00');
    assert.equal(version.updateEndTime, '2026-11-25T12:00:00+08:00');
    assert.equal(version.endTime, null);

    const comp = events.find((e) => e.title.includes('更新维护及修复补偿'));
    assert.ok(comp);
    assert.equal(comp.startTime, '2026-11-25T12:00:00+08:00');
    assert.equal(comp.endTime, null);
    assert.equal(comp.rewards, '嵌晶玉×1800');
    assert.equal(comp.isLongTerm, false);
  });

  it('将双卡池公告拆分为角色池与武器池且保留各自封面并去重', () => {
    const { events } = parseEndfieldAnnouncements({ listData: makeCnFixture(), region: 'cn' });
    const rossi = events.filter((e) => e.title.includes('洛茜'));
    const sword = events.filter((e) => e.title.includes('狼之绯'));
    assert.equal(rossi.length, 1);
    assert.equal(sword.length, 1);
    assert.equal(rossi[0].category, 'banner');
    assert.equal(sword[0].category, 'banner');
    assert.equal(rossi[0].bannerImage, 'https://example.com/rossi.jpg');
    assert.equal(sword[0].bannerImage, 'https://example.com/sword.jpg');
    assert.equal(rossi[0].endTime, null);
    assert.match(rossi[0].timeNote, /至版本更新维护前/);
    assert.equal(rossi[0].rewards, null);
    assert.equal(sword[0].rewards, null);
  });

  it('支持多期活动保留、版本摘要奖励补全、组合包拆分与分类映射', () => {
    const { events } = parseEndfieldAnnouncements({ listData: makeCnFixture(), region: 'cn' });

    const supply = events.filter((e) => e.title === '理智补给');
    assert.equal(supply.length, 2);
    assert.equal(supply[0].startTime, '2026-12-09T04:00:00+08:00');
    assert.equal(supply[1].startTime, '2026-12-31T04:00:00+08:00');
    assert.equal(supply[1].endTime, '2027-01-07T04:00:00+08:00');
    assert.equal(supply[1].rewards, '应急理智加强剂×4、理智消耗许可×8');

    const arena = events.find((e) => e.title === '方兴！竞技大会！');
    assert.ok(arena);
    assert.equal(arena.category, 'event');
    assert.match(arena.rewards, /嵌晶玉×1200/);
    assert.match(arena.rewards, /头像框·摘冠者的耀星/);

    const monthly = events.find((e) => e.title === '周年庆典月卡');
    assert.ok(monthly);
    assert.equal(monthly.category, 'login');
    assert.ok(monthly.tags.includes('月卡'));
    assert.match(monthly.rewards, /嵌晶玉×6000/);

    const bundles = events.filter((e) => e.category === 'bp' && e.title.includes('组合包'));
    assert.equal(bundles.length, 2);
    const proto = bundles.find((b) => b.title === '协议源流组合包');
    assert.equal(proto.subtitle, '组合包价格：198元');
    assert.equal(proto.rewards, '特许寻访凭证×10、武库配额×2000、存续的痕迹×10');

    const bp = events.find((e) => e.title === '协议通行证·蘑境');
    assert.ok(bp);
    assert.equal(bp.category, 'bp');
    assert.match(bp.rewards, /武器补给·蘑境/);
    assert.match(bp.rewards, /协议化武器原型/);
    assert.equal(bp.rewards.includes('衍质源石'), false);

    assert.equal(events.find((e) => e.title === '战争回响 - 警觉赛季').category, 'endgame');
    assert.equal(events.find((e) => e.title === '「穿越甚大蘑境与你相逢」版本日历').category, 'version');
    assert.equal(events.find((e) => e.title === '华法琳的工作日').category, 'event');
    assert.equal(events.find((e) => e.title === '森空岛 12月签到开启').category, 'community');
    assert.equal(events.find((e) => e.title === '完成高校认证领专属福利').category, 'community');
    assert.equal(events.find((e) => e.title === '关注社媒领奖励').category, 'community');

    const thanks = events.find((e) => e.title === '感恩答谢 | 致管理员的谢礼');
    assert.ok(thanks);
    assert.equal(thanks.rewards, '嵌晶玉×3000');
  });

  it('仅保留有奖励的问卷、过滤全部噪声且无 emoji、全部符合 schema', () => {
    const { events } = parseEndfieldAnnouncements({ listData: makeCnFixture(), region: 'cn' });
    assert.ok(events.some((e) => e.title === '版本调研问卷' && e.category === 'community' && e.rewards === '嵌晶玉×300'));
    assert.equal(events.some((e) => e.title.includes('无奖励反馈问卷')), false);

    for (const forbidden of [
      '公平运营声明', '未成年人', '集成工业', '风险提示', '账号安全提醒',
      '更新修复说明', '已知问题说明', '功能使用说明', '智能推荐', '游戏工具指南', '官方充值网站',
    ]) {
      assert.equal(events.some((e) => e.title.includes(forbidden)), false, `不应包含: ${forbidden}`);
    }
    assert.equal(events.some((e) => !e.title.trim()), false);

    for (const ev of events) {
      assert.equal(ev.gameId, 'endfield');
      assert.equal(ev.region, 'cn');
      assert.equal(ev.isManual, false);
      assert.ok(CATEGORY_KEYS.includes(ev.category), `非法分类: ${ev.category}`);
      assert.equal(typeof ev.isLongTerm, 'boolean');
      assert.ok(Array.isArray(ev.tags));
      for (const field of [ev.title, ev.subtitle, ev.description, ev.rewards || '', ev.timeNote || '']) {
        assert.equal(EMOJI_CHECK_RE.test(field), false, `检测到残留 emoji: ${field}`);
      }
    }
  });

  it('处理空数据与缺少版本更新说明的场景', () => {
    const empty = parseEndfieldAnnouncements({ listData: {}, region: 'global' });
    assert.deepEqual(empty.events, []);
    assert.equal(empty.version, null);
    assert.ok(empty.warnings.length > 0);

    const noVer = parseEndfieldAnnouncements({
      listData: {
        code: 0,
        data: {
          list: [
            {
              cid: '1',
              title: '理智补给',
              header: '「理智补给」限时活动说明',
              startAt: 1798601400,
              data: { html: '<p>▼//活动时间</p><p>Asia服务器：</p><p>2026/12/31 04:00 - 2027/01/07 04:00</p>', linkType: 1 },
            },
          ],
        },
      },
      region: 'global',
    });
    assert.equal(noVer.version, null);
    assert.ok(noVer.warnings.some((w) => w.includes('未找到终末地版本更新说明')));
    assert.equal(noVer.events[0].region, 'global');
    assert.equal(noVer.events[0].startTime, '2026-12-31T04:00:00+08:00');
  });
});
