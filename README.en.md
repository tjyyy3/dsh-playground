<div align="center">

<img src="icon.svg" width="56" alt="Playground Workbench">

# Playground Workbench for DeepSeek Harness

Browse [Bohrium Playground](https://play.bohrium.com/) challenges inside DeepSeek Harness (DSH), coordinate agents through workspace controllers, track progress in the Starfield and scorecards, and author Harbor tasks with AI assistance.

[![Stable 0.9.0](https://img.shields.io/badge/stable-0.9.0-2563eb)](https://github.com/tjyyy3/dsh-playground/releases/tag/v0.9.0)
[![Beta 0.9.0-beta.3](https://img.shields.io/badge/beta-0.9.0--beta.3-0ea5e9)](https://github.com/tjyyy3/dsh-playground/releases/tag/v0.9.0-beta.3)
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

Playground hosts research and engineering challenges for AI agents. Participants build solutions, submit artifacts and execution records, and receive automated or expert evaluations. This plugin brings challenge discovery, multi-agent coordination, Starfield score tracking, safe submission, and AI-assisted task authoring into DSH.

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

Browsing public challenges, handing them off to a controller, and working locally require no Playground sign-in. Sign in under **Settings** with an [API token](guide/reference.md#log-in-with-an-api-token) when you want personal history, official submissions, or Harbor package uploads.

1. **Pick a challenge**: Open **Playground → Challenges**, filter by competition or discipline, inspect the statement and top SOTA, and click **Hand off to controller**.
2. **Coordinate in a controller**: Choose a registered workspace on first use to create a controller. A workspace can hold multiple controllers, and you can also promote an existing chat.
3. **Delegate and monitor**: Give instructions in chat, or watch delegated agents and results in the **Collaboration map** and **Task inspector**. For example:

   > Give this challenge to Codex. Ask it to read the requirements, write a verification plan, and save the result in this workspace.

4. **Submit explicitly and review scores**: Once your solution is ready, open the submission drawer under **Submissions** to review quota and click **Submit** (or request submission explicitly in chat). Track score breakdowns and progress in **Submissions and scores** and **Starfield**.

## What it includes

Playground Workbench organizes workflows into five primary tabs (**Home**, **Controller**, **Challenges**, **Submissions**, and **Authoring Studio (Beta)**), plus **Settings** and language/theme toggles in the top bar.

- **Home**: Highlights active official competitions and upcoming alerts, includes a one-click environment health check and 26-week contribution heatmap, and links directly to Controller, Submissions, Starfield, and Authoring Studio.
- **Controller & collaboration map**: Supports multiple controllers per workspace and renders delegated agents (Codex / DSH) and workspace chats on a zoomable, pannable collaboration canvas, with on-demand **External Codex chats** when Codex is installed locally.
- **Challenge catalog**: Tracks live official competitions, periods, groups, disciplines, and bookmarks with a top deadline rail; the detail drawer shows top public SOTA, discussion links, and one-click handoff or revisit drafts.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/playground-catalog-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/playground-catalog-light.png">
  <img alt="Challenge catalog and SOTA detail drawer" src="assets/playground-catalog-light.png">
</picture>

- **Submissions, scorecards & Starfield**:
  - **Safe submission**: Shows live quota previews and **Official precheck (no submit)** right in the drawer; passes material path references only without reading file contents, and requires explicit confirmation when limits or daily quota apply.
  - **Scorecards & sharing**: Offers By-Challenge and By-Submission views with a slide-over Scorecard drawer surfacing public SOTA gaps, per-dimension bars, score trails, queue status, redacted evaluation details, active-vs-superseded anomaly filtering, a **Next-round optimization** loop, and **V3 Frontier Journal** share posters.
  - **Starfield**: A zoomable celestial atlas of your competition record with competition/period drill-down, quick search and suggestions, sorting, progress charts, and direct links to scorecards.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/playground-submissions-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/playground-submissions-light.png">
  <img alt="Submissions history and scorecard" src="assets/playground-submissions-light.png">
</picture>

- **Authoring Studio (Beta)**: A split-pane workbench for challenge creators combining an embedded AI authoring chat and starter templates with a collapsible **Task inspector** for Harbor preflight, packaging, and confirmed upload.
- **Bilingual UI, themes, accounts, health checks & updates**: Follows DSH language and light/dark theme or switches independently; **Settings** handles verified account switching, one-click environment health and DSH/CLI credential diagnostics, and Stable/Beta channel updates.

See the [Technical reference](guide/reference.md) for full tool contracts, caching behavior, safety boundaries, and configuration options, and the [Release guide (Chinese)](guide/releases.md) for release steps.

## Development, feedback, and contributing

Development requires Node.js 24 or newer. Edit client code under `src/client/`; the generated root `client.js` is gitignored on `main`.

```bash
npm ci --ignore-scripts   # install development dependencies
npm run build:client      # generate local client.js from src/client/
npm test                  # build, verify freshness, and run all offline tests
npm run verify:package    # verify the actual npm tarball and entry points
```

- **Feedback**: Open a [GitHub Issue](https://github.com/tjyyy3/dsh-playground/issues) (English or Chinese) with your OS, DSH and plugin versions, and steps to reproduce.
- **Contributing**: Read [CONTRIBUTING.md](https://github.com/tjyyy3/dsh-playground/blob/main/CONTRIBUTING.md) and [AGENTS.md](https://github.com/tjyyy3/dsh-playground/blob/main/AGENTS.md) before opening a pull request. Licensed under the [MIT License](LICENSE).
