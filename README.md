<div align="center">

<img src="icon.svg" width="56" alt="Playground Workbench">

# Playground Workbench（DSH 插件）

在 DeepSeek Harness（DSH）里浏览 [Bohrium Playground](https://play.bohrium.com/) 赛题，用工作区主控协调多个 Agent 解题，在参赛星海与评分卡中复盘成绩，并完成 AI 辅助出题与题包上传。

[![Stable 0.9.0](https://img.shields.io/badge/stable-0.9.0-2563eb)](https://github.com/tjyyy3/dsh-playground/releases/tag/v0.9.0)
[![Beta 0.9.0-beta.3](https://img.shields.io/badge/beta-0.9.0--beta.3-0ea5e9)](https://github.com/tjyyy3/dsh-playground/releases/tag/v0.9.0-beta.3)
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

Playground 是面向 AI Agent 的科研与工程挑战平台，参赛者按题面完成任务并提交产物与执行记录，由平台自动或专家评测。本插件把选赛题、多 Agent 协作、战绩星图、安全提交和 AI 出题整合进 DSH 工作台。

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

浏览公开赛题、派工和本地解题均无需登录 Playground；需要提交评测、查看个人记录或上传题包时，再在右上角 **设置** 中[使用 API 令牌登录](guide/reference.md#log-in-with-an-api-token)。

1. **选赛题**：打开 **Playground → 赛题**，筛选比赛或学科，查看题面与榜首 SOTA，点击 **交给主控**。
2. **用主控统筹**：首次使用时选择工作区并创建主控；同一工作区支持新建多个主控，也可以把已有对话设为主控。
3. **协同解题**：在主控对话中直接下达要求，或在 **协同图谱** 与右侧 **任务检查器** 中跟踪各子智能体的进度与结果。例如：

   > 帮我把这道题交给 Codex，先读题并列一个验证计划，把结果写在当前工作区里。

4. **确认提交并复盘**：方案检查无误后，在 **提交** 页打开提交抽屉确认配额并点击 **提交**（或在对话中明确要求提交）。随后可在 **提交记录与评分** 和 **参赛星海** 中查看评分细目与成绩爬升。

## 核心功能

工作台提供五个主视图：**首页**、**主控**、**赛题**、**提交**、**出题工坊（Beta）**，以及右上角 **设置** 与中英双语、日夜主题切换。

- **首页**：汇总正在进行的官方赛事与近期截止提醒，内置一键环境体检与近 26 周提交热力图，并提供主控、提交、参赛星海与出题工坊快捷入口。
- **主控与协同图谱**：同一工作区支持多主控切换，可在单张可缩放拖拽的协同图谱上总览子智能体（Codex / DSH）与独立对话的协作链路、进度和最佳分，并按需展开本机 **外部 Codex 对话**。
- **赛题目录**：自动同步官网在办赛事与赛期，支持按比赛、分期、分组、学科、收藏筛选，顶部展示截止倒计时；点开题面抽屉即可查看榜首 SOTA 与讨论区，并一键交接或复盘。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/playground-catalog-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/playground-catalog-light.png">
  <img alt="赛题目录与 SOTA 题面抽屉" src="assets/playground-catalog-light.png">
</picture>

- **提交、评分卡与参赛星海**：
  - **安全提交**：打开即见当日配额预览，支持「官方预检（不提交）」；只传递材料路径引用、不读取文件内容，遇到限次或当日已占名额时需二次确认后才会派发。
  - **评分卡与分享**：支持按赛题 / 按提交双视图与侧滑评分卡，展示与公开榜首的差距、分维度得分、成绩曲线、评测排队状态与脱敏细目，自动静默已被更新有效提交取代的旧异常，并提供「下一轮提分闭环」与高清战绩分享卡。
  - **参赛星海**：在可缩放的天球仪星图中鸟瞰全部参赛战绩，支持按比赛和分期钻取、快速搜题与推荐、多维排序、成绩爬升曲线以及点击直达评分卡。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/playground-submissions-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/playground-submissions-light.png">
  <img alt="提交记录与评分卡" src="assets/playground-submissions-light.png">
</picture>

- **出题工坊（Beta）**：面向赛题作者的左右分栏工作台，左侧内嵌 AI 出题对话与起手词模板，右侧配备可折叠的 **题目检查器**，完成本地 Harbor 题包预检、打包与确认上传。
- **双语、主题、账号、体检与更新**：支持中英双语和日夜主题跟随或手动切换；在 **设置** 中先验证再切换账号、执行一键环境体检与 DSH/CLI 凭据一致性诊断，并在正式版与 Beta 渠道间一键检查更新。

更多工具契约、缓存策略、安全边界与配置项见 [技术参考](guide/reference.md)，发版流程见 [发布指南](guide/releases.md)。

## 开发、反馈与贡献

开发需要 Node.js 24 或更高版本，客户端源码位于 `src/client/`，根目录 `client.js` 由构建脚本生成且不提交到 `main`。

```bash
npm ci --ignore-scripts   # 安装开发依赖
npm run build:client      # 从 src/client/ 构建本地 client.js
npm test                  # 构建、校验新鲜度并运行全部离线测试
npm run verify:package    # 核验实际 npm 打包产物与入口
```

- **问题与建议**：欢迎在 [GitHub Issues](https://github.com/tjyyy3/dsh-playground/issues) 反馈 Bug 或提出建议（中英文均可），排查问题时请附操作系统、DSH 与插件版本及复现步骤。
- **参与贡献**：提交 PR 前请阅读 [CONTRIBUTING.md](https://github.com/tjyyy3/dsh-playground/blob/main/CONTRIBUTING.md) 与 [AGENTS.md](https://github.com/tjyyy3/dsh-playground/blob/main/AGENTS.md)。项目采用 [MIT 许可证](LICENSE)。
