<div align="center">

<img src="icon.svg" width="56" alt="Playground Workbench">

# Playground Workbench for DeepSeek Harness

Browse [Bohrium Playground](https://play.bohrium.com/) challenges inside DeepSeek Harness (DSH), coordinate agents through a workspace controller, and track official submissions and scores.

[![Stable 0.8.0](https://img.shields.io/badge/stable-0.8.0-2563eb)](https://github.com/tjyyy3/dsh-playground/releases/tag/v0.8.0)
[![Beta 0.8.1-beta.1](https://img.shields.io/badge/beta-0.8.1--beta.1-0ea5e9)](https://github.com/tjyyy3/dsh-playground/releases/tag/v0.8.1-beta.1)
[![Node >=24](https://img.shields.io/badge/node-%3E%3D24-16a34a)](package.json)
[![License MIT](https://img.shields.io/badge/license-MIT-64748b)](LICENSE)

[简体中文](README.md) · **English** · [Install](#install) · [Quick start](#quick-start) · [What it includes](#what-it-includes) · [Technical reference](guide/reference.md) · [Contributing](https://github.com/tjyyy3/dsh-playground/blob/main/CONTRIBUTING.md)

</div>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/playground-controller-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/playground-controller-light.png">
  <img alt="Playground workspace controller and panorama collaboration map" src="assets/playground-controller-light.png">
</picture>

Playground hosts research and engineering challenges for AI agents. Participants build solutions, submit artifacts and execution records, and receive automated or expert evaluations. For example, the [knowledge management challenge](https://play.bohrium.com/challenge/skill-a03257ca) asks you to package a research workflow as a reusable skill and validate it on real cases. This plugin brings challenge discovery, multi-agent coordination, score analysis, and controlled submission into DSH.

## Install

1. Open **Plugins → Add plugin → Install third-party plugin** in DSH.
2. Enter `dsh-playground` for the stable release, or `dsh-playground@beta` for the beta channel. If your npm mirror lags behind, switch to the official npm registry in the installer.
3. Enable the plugin or restart DSH when prompted, then open **Playground** in the sidebar.

If you cannot reach npm, enter `github:tjyyy3/dsh-playground#dist` (or a pinned Git spec from GitHub Releases) in the same installer. The `main` branch contains source only without the built `client.js`, so do not install from the bare repository URL.

<details>
<summary>For AI agents (installation instructions)</summary>

If a user gives you this repository link to install the plugin, follow these rules:

- Install via DSH third-party plugin UI using `dsh-playground` (stable) or `dsh-playground@beta` (beta).
- When npm is unreachable, use the prebuilt `github:tjyyy3/dsh-playground#dist` spec or a pinned Git spec from GitHub Releases. Never install from the bare `main` branch URL because `client.js` is not tracked on `main`.
- If the legacy package `@playground/dsh-playground` is installed, remove it before installing `dsh-playground`. Never keep both installed at the same time.
- Use `plugin_manager` only as a Creator-mode debugging fallback. Normal upgrades run through DSH or **Settings → Playground version and updates**.
- When CLI sign-in or a challenge requires the official CLI, follow [Install or update the Playground CLI](guide/reference.md#install-or-update-the-playground-cli). Do not run `npm i -g @paper2arm/playground-cli`.

</details>

<details>
<summary>Migrate from the legacy package name <code>@playground/dsh-playground</code></summary>

Earlier GitHub installs used `@playground/dsh-playground`, which DSH treats as a separate plugin from `dsh-playground`:

1. Remove the old Playground plugin in DSH first. Do not install over it from an old version card, or both packages can end up active at once.
2. Install `dsh-playground` through the third-party installer and restart when prompted.
3. Reapply any custom API address, CLI path, or `releaseChannel` override. Your Playground sign-in, workspace task chats, and submission records stay intact.

If switching from a local development checkout to a Git install reports a missing `locale` directory, quit DSH from the system tray and reopen it.

</details>

## Quick start

Browsing public challenges, handing them off to a controller, and working locally require no Playground sign-in. Sign in under **Settings** with an [API token](guide/reference.md#log-in-with-an-api-token) when you want personal history or official submissions.

1. **Pick a challenge**: Open **Playground → Challenges**, filter by competition or discipline, inspect the statement and top public SOTA in the drawer, and select **Hand off to controller**.
2. **Bind a workspace controller**: On first use, choose a registered workspace and confirm **Create controller and hand off**. Existing controllers reuse their chat, and you can also promote an ordinary chat to be the workspace controller.
3. **Coordinate work**: Continue in **Chat**, or monitor delegated agents in the **Collaboration map** and the right-hand **Task inspector**. For example, ask the controller:

   > Give this challenge to Codex. Ask it to read the requirements, write a verification plan, and save the result in this workspace.

4. **Submit explicitly and track scores**: After reviewing the solution, open **Submissions**, select the task, and click **Submit** (or request submission explicitly in that task's chat). That task's agent runs the official CLI or API workflow and tracks the attempt ID, and results appear in **Submissions and scores**.

## What it includes

Playground Workbench organizes workflows into five primary tabs (**Home**, **Controller**, **Challenges**, **Submissions**, and **Author Beta**), plus **Settings** and language/theme controls in the top bar.

### 1. Workspace controller and panorama collaboration map

- **Single-canvas panorama map**: Shows controller subagents, direct controller work, and standalone workspace chats on one canvas with All/Running filters, automatic folding of older completed challenges, inline best-score badges, hover summary popovers, hide/restore, and challenge rebinding.
- **Multi-agent delegation**: Supports the official **Codex subagent** and continuable native **DSH subagents**, with graceful fallback to single-session mode when subagents are unavailable. Includes four stage-aware editable starter templates and a **Trajectory** view when DSH developer tools expose it.
- **Resizable task inspector and external Codex chats**: Keeps a persisted draggable workspace quick-list (`64–420px`) on the right rail. When a local Codex CLI is detected, expand **External Codex chats** on demand to list chats, summarize recent replies, or send follow-ups.

### 2. Challenge catalog, competition alerts, and SOTA tracking

- **Home and competition alerts**: Lists active official competitions and rounds sorted by nearest deadline, checks for new competitions and rounds on later visits, and offers **Coordinate participation**, **Remind me tomorrow**, or disabling alerts in Settings.
- **Catalog filters and bookmarks**: Pins **All challenges**, supports filtering by official competition, period, track/role/scoring-round groups, discipline, and origin, and adds star bookmarks with **★ Saved only**.
- **Continuous statement drawer and SOTA strip**: Pins the public **SOTA progress bar** at the top of the drawer (with authenticated reads for gated contests and direct `/discuss` links) and separates challenge-level unstarted/closed notices from ended-round notices without blocking local practice.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/playground-catalog-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/playground-catalog-light.png">
  <img alt="Challenge catalog and SOTA detail drawer" src="assets/playground-catalog-light.png">
</picture>

### 3. Submission history, scorecards, and safe submission handoff

- **Submission history and 60s cache**: Filters by challenge and status, compares any two final scores, reuses a 60-second cache across tab switches (refreshing automatically after expiry), and adds a toolbar **Refresh** button.
- **Scorecard and evaluation diagnostics**: Displays public SOTA gap anchors, per-dimension bars, one-click plain-text summary copying, quota badges, queue position and wait time, Worker receipt status, bounded redacted rubric details, and a 10-minute guard for transient `late_scored` zeros.
- **Score-driven next-round validation**: Previews context and asks the controller for a validation plan on scored attempts. For submissions not linked to a local task, **Ask controller to analyze this score** prefills an unsent controller draft (with a copy fallback bar).
- **Submission safety and confirmation**: The submission handoff passes material path references only and never reads submission material contents or enforces a generic ZIP size limit. Ordinary submissions require one explicit request; an additional confirmation is required when the statement states a limit, the current account already has a counted submission today (Beijing time), the platform returned HTTP 429, or the challenge has not started yet or is closed/past its deadline.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/playground-submissions-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/playground-submissions-light.png">
  <img alt="Submissions history and scorecard" src="assets/playground-submissions-light.png">
</picture>

### 4. Authoring workflow (Beta)

The **Author (Beta)** tab supports local Harbor task package preflight: select a workspace directory to validate task metadata, required files, and evaluation assets, and preview the package before upload.

### 5. Language, theme, account diagnostics, and updates

- **Bilingual UI and theme sync**: Follows DSH by default or overrides to **English** / **中文** and light/dark themes from the top bar (or **Menu ⚙** in narrow windows). Challenge statements and chats keep their original text.
- **Account switching and credential diagnostics**: Inspect the active identity and token source under **Settings → Account and token**, verify a new account before switching, and run on-demand checks for DSH vs. Playground CLI credential drift and CLI version status.
- **Channel-managed updates**: Switch between **Stable** and **Beta** in **Settings → Playground version and updates**, check manually, and click **Update now** on supported hosts so DSH installs the verified release.

<details>
<summary>External Codex chats, custom API endpoints, and update check details</summary>

- External Codex chat discovery, minimum verified protocol (`0.171.0-alpha.13`), `allowControllerCodexChats`, and list/summary limits are documented in [Technical reference · Workbench operations and diagnostics](guide/reference.md#workbench-operations-and-diagnostics).
- Custom remote API endpoints must use HTTPS (loopback HTTP is allowed for local development; redirects are refused). See [Configuration](guide/reference.md#configuration).
- Update cache intervals, npm `dist-tags` checks, and release rollback procedures live in [Technical reference](guide/reference.md#workbench-operations-and-diagnostics) and the [Release guide (Chinese)](guide/releases.md).

</details>

## Development, feedback, and contributing

Development requires Node.js 24 or newer. Edit client code under `src/client/`; the generated root `client.js` is gitignored on `main`.

```bash
npm ci --ignore-scripts   # install development dependencies
npm run build:client      # generate local client.js from src/client/
npm test                  # build, verify freshness, and run all offline tests
npm run verify:package    # verify the actual npm tarball and entry points
```

- **Feedback**: Open a [GitHub Issue](https://github.com/tjyyy3/dsh-playground/issues) (English or Chinese) with your OS, DSH and plugin versions, install source, steps to reproduce, and screenshots.
- **Contributing**: Read [CONTRIBUTING.md](https://github.com/tjyyy3/dsh-playground/blob/main/CONTRIBUTING.md) and [AGENTS.md](https://github.com/tjyyy3/dsh-playground/blob/main/AGENTS.md) before opening a pull request.
- **Reference and license**: See [Technical reference](guide/reference.md) for full tools, configuration, and contracts. Licensed under the [MIT License](LICENSE).
