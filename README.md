<p align="center">
  <img src="electron/icon.png" width="84" height="84" alt="Game Timeline Desktop Icon" />
</p>

<h1 align="center">Game Timeline Desktop（游戏活动排期）</h1>

<p align="center">
  开箱即用的多游戏实时活动排期桌面版 · Lark Meego 风格甘特图 · 米家实时兑换码 · 零运行时依赖
</p>

<p align="center">
  <a href="../../releases/latest"><img alt="Release" src="https://img.shields.io/badge/Release-v1.2.5-4c82ff?style=flat-square" /></a>
  <img alt="Platform" src="https://img.shields.io/badge/Platform-Windows%20x64-1f2937?style=flat-square" />
  <img alt="License" src="https://img.shields.io/badge/License-MIT-34b89a?style=flat-square" />
  <img alt="Tests" src="https://img.shields.io/badge/Tests-84%20passed-10b981?style=flat-square" />
</p>

![六游戏总览与排期甘特](docs/preview-overview.png)

## 为什么做这个工具

实时抓取多款游戏官方公开公告，并排列为 **Lark Meego 风格排期甘特 / 月历 / 清单表格** 的本地桌面与网页工具。零前端构建依赖、零运行时第三方 npm 包，基于 Node.js 原生 HTTP 服务、ES Module 与 Electron 便携打包。

- **双击 `.exe` 即用**：无需安装 Node.js、Docker 或配置数据库，关闭窗口最小化到系统托盘后台定时刷新与提醒。
- **覆盖 7 款主流二游（含《鸣潮》《白银之城》）**：国服 / 国际服双区服实时跟进，未来版本更新后打开或刷新即可自动同步。
- **内置米家实时兑换码**：国服直连米游社前瞻直播接口，国际服合并社区聚合源，支持一键复制与已用标记。
- **克制且顺手的多游戏体验**：首次启动先选关注的游戏防止无关弹窗刷屏，左侧栏 `+` 可随时隐藏不需要的游戏，总视图自动记住组合筛选。

## 已接入游戏（国服 / 国际服双区服）

| 游戏 | ID | 配色 | 公告数据源 | 兑换码 |
| --- | --- | --- | --- | --- |
| 崩坏：星穹铁道 | `hsr` | `#7c6cf0` | 米哈游官方公告 API | 支持（国服 / 国际服） |
| 原神 | `genshin` | `#2ea7d6` | 米哈游官方公告 API | 支持（国服 / 国际服） |
| 绝区零 | `zzz` | `#e69b27` | 米哈游官方公告 API | 支持（国服 / 国际服） |
| 明日方舟：终末地 | `endfield` | `#34b89a` | 鹰角官方聚合公告 API | — |
| 明日方舟 | `arknights` | `#e05b5b` | 鹰角官网公告 API / Yostar meta JSON | — |
| 白银之城 | `silverpalace` | `#b4c2d8` | 官方新闻列表与详情 API | — |
| 鸣潮 | `wuwa` | `#6fc07a` | 库洛官方公告、Wiki 与 1080p 官图 | — |

> 扩展新游戏只需在 `src/games/<gameId>/` 实现适配器并在 `src/games/index.mjs` 注册，即可自动接入左侧导轨、首次引导与汇总排期。

## 界面预览

| 首次启动选游戏引导 | 米家实时兑换码弹窗 |
| :---: | :---: |
| ![首次启动选游戏引导](docs/preview-onboarding.png) | ![米家兑换码弹窗](docs/preview-codes.png) |

## 核心特性

- **实时解析（免登录 / 免 Cookie）**：自动提取版本周期、角色与武器卡池、限时活动、签到福利、高难轮换、商店特惠、社区活动、真实奖励摘要与官方直达外链；公告原文未公布截止时间或奖励时诚实留空，不编造数据。
- **防杂乱多游戏排期**：
  - 左侧可滚动游戏导轨与 `+` 展示管理（取消勾选后同步从左侧栏、「全部游戏」与提醒中隐藏）
  - 「全部游戏」默认按游戏分组并折叠为汇总括号条，提供顶部组合对比条、`72h 临期` 跳转与**组合筛选记忆**
  - 多游戏默认按距结束由近到远排序，单游戏默认按开始时间排列（独立记忆）
  - 顶部可收起的大图活动立绘展台、深色 / 浅色双主题、Wallhaven SFW 榜单背景图与毛玻璃调节
- **三大排期视图**：
  - **排期甘特**：`表` / `表+图` / `图` 三态切换、可拖拽分隔条、`日 / 全览 / 月` 缩放、悬停同日衔接线与截止菱形标记
  - **月历视图**：「关键节点」与完整跨天色条模式、`+N 更多` 溢出弹窗
  - **清单表格**：抽屉式展开/收起、缩略图、进度条与快捷状态勾选
- **米家兑换码（星铁 / 原神 / 绝区零）**：
  - 国服直连米游社公开接口（`home/new` + `user_instant/list` 发现 `act_id` → `miyolive/index` → `refreshCode`）
  - 国际服合并 `api.ennead.cc`（主）与 `hoyo-codes.seria.moe`（备/补），附带官方兑换链接
  - 支持顶栏弹窗与前瞻活动详情抽屉快捷复制、已用状态本地持久化；无码或已过期时诚实提示
- **新手友好与日常工具**：
  - 首次启动「选择你的游戏」引导（确认前静默压住右下角通知弹窗）
  - 左侧栏 `?` 内置「快速上手」与「常见问题（FAQ）」弹窗
  - 服务端 JSON 离线缓存与失败自动降级、自定义自动刷新间隔、手动新增/编辑/删除活动
  - 活动详情抽屉支持已参加 / 已领奖 / 静音提醒 / 个人备注、系统通知与一键导出 RFC 5545 `.ics` 日历

## 下载与使用

### 1. Windows 桌面便携版（推荐）

前往 [Releases](../../releases) 页面下载最新的 **`GameEventCalendar-1.2.5-win-portable.exe`**（约 80 MB），双击即可运行，无需安装任何运行环境。

- 首次打开若 Windows SmartScreen 弹出「已保护你的电脑」（未购买商业代码签名），点击「更多信息 → 仍要运行」即可。
- 关闭窗口默认最小化到系统托盘，右键托盘图标可重新打开、立即刷新、设置开机自启或彻底退出。
- 个人数据（缓存、壁纸缓存、领奖标记、备注、手动活动、游戏显示偏好）独立保存在 `%APPDATA%\GameEventCalendar\data\`，分享 `.exe` 给别人不会带上你的记录。

### 2. 本地网页版（需 Node.js 18+）

1. Windows 可双击 `start.bat` 自动启动并打开浏览器 `http://127.0.0.1:3456`。
2. 或命令行运行：
   ```bash
   node server.mjs
   ```
   支持通过环境变量自定义监听地址与端口：
   ```bash
   PORT=3456 HOST=127.0.0.1 node server.mjs
   ```

## 开发、测试与打包

```bash
# 运行全部单元测试与集成测试（84/84 通过）
node --test

# 安装打包依赖（仅开发 Electron 桌面版时需要）
npm install

# 以 Electron 桌面窗口启动
npm run app

# 打包 Windows 便携版 exe 与解压即用目录
npm run dist
```

## 网络说明

- **国服活动与米家国服兑换码**：国内网络可直连各官方公开接口。
- **Wallhaven 榜单壁纸与国际服兑换码**：会自动检测 `HTTPS_PROXY` / `HTTP_PROXY` 环境变量及 Windows 系统代理设置；若无代理，可在「背景」菜单切回「跟随立绘」或「版本图」，不影响排期核心功能。

## 免责声明与致谢

- 本工具仅调用各游戏官方公开公告接口与社区公开只读接口，**不涉及任何账号登录、Cookie 获取、抓包或游戏客户端修改**。
- 所有游戏名称、角色立绘、图标、活动文本与版本素材版权均归各自官方厂商所有。
- 感谢 [`ennead.cc`](https://api.ennead.cc/) 与 [`hoyo-codes.seria.moe`](https://github.com/seriaati/hoyo-codes) 提供国际服兑换码聚合源，感谢 [Wallhaven](https://wallhaven.cc/) 提供背景插画源。
- 本项目以 [MIT License](LICENSE) 开源，仅供个人学习与日常规划使用。
