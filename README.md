<div align="center">

<img src="icon.svg" width="56" alt="Playground Workbench">

# Playground Workbench（DSH 插件）

在 DeepSeek Harness（DSH）里浏览 [Bohrium Playground](https://play.bohrium.com/) 赛题，用工作区主控协调多个 Agent 解题，并跟踪官方提交与评分。

[![Stable 0.8.0](https://img.shields.io/badge/stable-0.8.0-2563eb)](https://github.com/tjyyy3/dsh-playground/releases/tag/v0.8.0)
[![Beta 0.9.0-beta.2](https://img.shields.io/badge/beta-0.9.0--beta.2-0ea5e9)](https://github.com/tjyyy3/dsh-playground/releases/tag/v0.9.0-beta.2)
[![Node >=24](https://img.shields.io/badge/node-%3E%3D24-16a34a)](package.json)
[![License MIT](https://img.shields.io/badge/license-MIT-64748b)](LICENSE)

**简体中文** · [English](README.en.md) · [安装插件](#安装插件) · [快速上手](#快速上手) · [核心功能](#核心功能) · [技术参考](guide/reference.md) · [参与贡献](https://github.com/tjyyy3/dsh-playground/blob/main/CONTRIBUTING.md)

</div>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/playground-controller-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/playground-controller-light.png">
  <img alt="Playground 工作区主控与全景协同图谱" src="assets/playground-controller-light.png">
</picture>

Playground 是面向 AI Agent 的科研与工程挑战平台，参赛者按题面完成任务并提交产物与执行记录，由平台自动或专家评测。例如[知识管理 Skill 赛题](https://play.bohrium.com/challenge/skill-a03257ca)要求把科研资料整理流程做成可复用的 Skill 并用案例验证效果。本插件把选赛题、多 Agent 协作、评分分析与安全提交整合进 DSH 工作台。

## 安装插件

1. 在 DSH 中打开 **插件 → 添加插件 → 安装第三方插件**。
2. 输入 `dsh-playground` 安装正式版，或输入 `dsh-playground@beta` 试用测试版。若镜像尚未同步，可在安装源中切换为 npm 官方源。
3. 按提示启用或重启 DSH，左侧导航出现 **Playground** 即可使用。

无法访问 npm 时，可在同一安装框填入 `github:tjyyy3/dsh-playground#dist`（或从 GitHub Releases 复制固定 Git spec）安装预构建版本。`main` 分支只含源码、不含生成的 `client.js`，不要直接填裸仓库地址。

<details>
<summary>交给 AI Agent 安装（复制给 DSH / Codex / Claude Code 等助手）</summary>

如果用户把本仓库链接交给你来安装插件，请遵循以下规则：

- 推荐在 DSH 第三方插件安装界面安装 npm 包：`dsh-playground`（正式版）或 `dsh-playground@beta`（测试版）。
- 无法访问 npm 时，使用预构建分支 `github:tjyyy3/dsh-playground#dist` 或 GitHub Release 提供的固定 Git spec。**不要**直接安装 `main` 分支裸仓库地址（缺少编译产物 `client.js`）。
- 若机器上曾装过旧包名 `@playground/dsh-playground`，先卸载旧插件再安装 `dsh-playground`，不要同时保留两个包。
- 仅在 Creator 模式调试时作为兜底使用 `plugin_manager` 命令；正常升级由用户在 DSH 界面或 **设置 → 版本与更新** 触发。
- 需 CLI 登录或赛题要求官方 CLI 时，按[技术参考](guide/reference.md#install-or-update-the-playground-cli)安装 `playground` CLI，切勿自行执行 `npm i -g @paper2arm/playground-cli`。

</details>

<details>
<summary>从旧包名 <code>@playground/dsh-playground</code> 迁移</summary>

早期通过 GitHub 安装的包名为 `@playground/dsh-playground`，DSH 会将其视为与 `dsh-playground` 不同的插件：

1. 先在 DSH 插件页卸载旧插件（不要用旧卡片里的 **复制 Git spec** 覆盖安装，以免同时装上两份导致配置和工具重复）。
2. 在第三方插件安装框填入 `dsh-playground` 并按提示重启。
3. 如曾自定义 API 地址、CLI 路径或 `releaseChannel`，在新插件中重新配置即可。Playground 登录、工作区对话和提交记录均会保留。

若从本地开发版切回 Git 安装后报旧目录 `locale` 找不到，请从系统托盘完全退出 DSH 后重新打开。

</details>

<a id="让主控处理一道题"></a>

## 快速上手

浏览公开赛题、派工和本地解题均无需登录 Playground；需要提交评测或查看个人记录时，再在右上角 **设置** 中[使用 API 令牌登录](guide/reference.md#log-in-with-an-api-token)。

1. **选赛题**：打开 **Playground → 赛题**，筛选比赛或学科，点开题面抽屉查看要求与公开榜首 SOTA，点击 **交给主控**。
2. **绑定工作区主控**：首次使用时选择已注册的工作区并确认 **创建主控并交接**；已有主控的工作区会直接复用原对话，也可以把已有普通对话设为该工作区主控。
3. **派工与协作**：在主控 **对话** 中继续提要求，或在 **协同图谱** 与右侧 **任务检查器** 中查看各子智能体进度与回复。例如可以直接对主控说：

   > 帮我把这道题交给 Codex，先读题并列一个验证计划，把结果写在当前工作区里。

4. **显式提交与查分**：检查方案无误后，进入 **提交** 页对应任务点击 **提交**（或在任务对话中明确要求提交）。任务自身的 Agent 会按官方 CLI 或 API 流程执行、记录真实提交编号，随后可在 **提交记录与评分** 查看最终分与评测细目。

## 核心功能

工作台包含五个主视图：**首页**、**主控**、**赛题**、**提交**、**出题（Beta）**，以及右上角 **设置** 与语言/主题切换。

### 1. 工作区主控与全景协同图谱

- **单画布全景协同图谱**：在同一张画布上汇总当前工作区的主控子任务、主控直做与独立对话，支持「全部 / 运行中」筛选、历史赛题自动折叠、分支最佳分徽标、悬停摘要浮窗、隐藏/恢复与改绑赛题。
- **灵活的多智能体路由**：支持官方 **Codex 子智能体** 与可续聊的原生 **DSH 子智能体**，无可用子智能体时自动回退为单会话模式；主控面板同时提供 4 阶段可编辑起步模板，以及开发者模式下的 **轨迹** 视图切换。
- **可拖拽任务检查器与外部 Codex 对话**：右侧任务检查器常驻可拖拽调高的工作区任务速览（`64–420px` 持久化）；检测到本机 Codex 时，底部可按需展开 **外部 Codex 对话** 查看列表、汇总最近结果或定向追问。

### 2. 赛题目录、新比赛提醒与榜首 SOTA

- **首页与新比赛提醒**：首次进入工作台展示正在进行的官方比赛与赛期（按最近截止排序）；后续打开自动检查新赛事与新一期，支持 **协调参赛**、**明天再提醒** 或在设置中关闭。
- **赛题筛选与收藏**：置顶「全部赛题」，支持按官方比赛、分期、赛道/岗位/计分轮分组、学科与来源筛选，支持星标收藏与 **★ 只看收藏**。
- **题面抽屉与 SOTA 锚点**：连续滚动题面抽屉顶部常驻公开榜首 **SOTA 进度条**（含需登录赛事的认证拉取与 `/discuss` 讨论区直达），并区分展示题面级「未开赛 / 已截止」与赛事期次已结束的两层软提示，不阻碍本地练习。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/playground-catalog-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/playground-catalog-light.png">
  <img alt="赛题目录与 SOTA 题面抽屉" src="assets/playground-catalog-light.png">
</picture>

### 3. 提交历史、评分卡与安全提交流程

- **提交历史与缓存**：**提交记录与评分** 支持按赛题与状态筛选、双提交总分对比、60 秒内切页复用缓存并在过期后自动刷新，以及顶栏 **刷新** 按钮。
- **评分卡与评测诊断**：展示公开榜首进度锚点、分维度评分条、一键复制战绩摘要、轻量化 `不扣次` / `占名额` 徽章、排队位次与等待时长、Worker 接收状态及脱敏评分细目，并内置 `late_scored` 瞬态 0 分 10 分钟保护窗。
- **基于分数的下一轮验证**：对已出最终分的提交，可预览上下文并交给主控拟验证计划；若提交未绑定本地原任务，可直接点击 **带本次成绩交给主控分析** 预填草稿（不自动发送）。
- **提交安全与确认**：提交流程只传递材料路径引用，不读取提交材料内容，也不设置通用 ZIP 大小上限；普通提交只需一次明确请求。遇到题面限次、当前账号在北京时间当日已有占名额提交、已记录平台 HTTP 429，或赛题尚未开赛、已截止/已关闭时，需要二次确认后才能继续提交。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/playground-submissions-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/playground-submissions-light.png">
  <img alt="提交记录与评分卡" src="assets/playground-submissions-light.png">
</picture>

### 4. 出题工作流（Beta）

在 **出题（Beta）** 视图中面向赛题作者提供本地 Harbor 赛题包预检：选择工作区目录即可校验题面元数据、必需文件结构与评测资产并生成打包预览。

### 5. 语言、主题、账号诊断与更新管理

- **中英双语与日夜主题**：默认跟随 DSH 语言和主题，也可在顶栏（窄屏在 **菜单 ⚙**）单独切换 **中文 / English** 与日夜主题；题面正文与聊天内容保留原文。
- **账号切换与凭据诊断**：在 **设置 → 账号与令牌** 查看当前身份与令牌来源、先验证再安全切换账号，并支持按需检测 DSH 与 Playground CLI 之间的凭据漂移及 CLI 版本状态。
- **参赛宇宙**：顶部导航的 **参赛宇宙** 页（也可从 **设置 → 账号与令牌** 的账号卡片进入）以星图总览当前账号的参赛记录：学科决定方位，首次提交时间决定轨道，最新最终得分决定星色，同一比赛的赛题连成一个星座；点一颗星可查看该题的得分轨迹并跳转到提交记录，图上的「刷新」会重新读取。数据仅在打开该页时读取，账号变化后重新读取。
- **双渠道更新**：在 **设置 → 版本与更新** 一键切换 **正式版 / 测试版 (Beta)** 渠道、手动查更新或在宿主支持时点击 **立即更新**，由 DSH 安装经核验的精确版本。

<details>
<summary>外部 Codex 对话、自定义 API 与更新检查细则</summary>

- 外部 Codex 对话检测、协议版本（最低 `0.171.0-alpha.13`）、`allowControllerCodexChats` 开关与汇总截断上限见 [技术参考 · 外部 Codex 与运维细则](guide/reference.md#workbench-operations-and-diagnostics)。
- 自定义远程 API 地址必须使用 HTTPS（仅本机回环地址例外，且不跟随重定向），详见 [配置说明](guide/reference.md#configuration)。
- npm / Git 更新检查缓存策略、宿主兼容校验与发版回退流程见 [技术参考](guide/reference.md#workbench-operations-and-diagnostics) 与 [发布指南](guide/releases.md)。

</details>

## 开发、反馈与贡献

开发需要 Node.js 24 或更高版本，客户端源码位于 `src/client/`，根目录 `client.js` 由构建脚本生成且不提交到 `main`。

```bash
npm ci --ignore-scripts   # 安装开发依赖
npm run build:client      # 从 src/client/ 构建本地 client.js
npm test                  # 构建、校验新鲜度并运行全部离线测试
npm run verify:package    # 核验实际 npm 打包产物与入口
```

- **问题与建议**：欢迎在 [GitHub Issues](https://github.com/tjyyy3/dsh-playground/issues) 反馈 Bug 或提出新想法（中英文均可），排查问题时请附操作系统、DSH 与插件版本、安装来源和复现步骤。
- **参与贡献**：提交 PR 前请先阅读 [CONTRIBUTING.md](https://github.com/tjyyy3/dsh-playground/blob/main/CONTRIBUTING.md) 与 [AGENTS.md](https://github.com/tjyyy3/dsh-playground/blob/main/AGENTS.md)。
- **文档与协议**：完整工具、配置与边界说明见 [技术参考](guide/reference.md)。项目采用 [MIT 许可证](LICENSE)。
