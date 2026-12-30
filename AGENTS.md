# Playground DSH Plugin

## Project

This repository contains the `dsh-playground` Host/Client plugin. It
adds Playground challenge discovery, task sessions, Agent submission requests, and result cards to DSH. The product name is Playground Workbench.

## Run and verify

- Requires Node.js 24 or newer.
- Install development dependencies with `npm ci --ignore-scripts`.
- Edit `src/client/` and run `npm run build:client` to generate the gitignored
  root `client.js` locally. Do not track `client.js` on `main` or edit the
  generated file directly.
- Run the offline test suite with `npm test`. It builds `client.js`, checks
  freshness, and loads the generated entry in behavior tests.
- Run `npm run verify:package` to compare the dry-run and actual npm package,
  unpack it, load its Host and Client entries, verify release version and README
  badge consistency, and verify required resources.
- CI (`.github/workflows/test.yml`) runs `npm test` on Windows, macOS and Linux
  with Node 24 and 26 for pull requests and pushes to `main`. CI sets
  `PLAYGROUND_API_BASE` to an unreachable address, so tests must not depend on
  the default base URL: inject a fake client or pass `baseUrl` and `fetchImpl`,
  and set and restore `PLAYGROUND_API_BASE` inside any test that needs it.
- Run `node scripts/smoke.mjs` only for read-only platform checks.
- Run `npm run demo:local` for the offline mock API demo.
- Run `npm run qa:dsh` (or `npm run qa:dsh -- --dry-run`) to launch an isolated
  DSH `web` profile linked to this checkout behind a write-blocking local QA
  proxy (`GET`/`HEAD` pass through; mutations return HTTP `403` unless
  `--allow-writes` is passed). Set `QA_DSH_RUNTIME` or `--dsh-runtime` when DSH
  is installed outside standard OS paths.

## Structure

- `index.js`, `lib/`: Host tools, API, CLI integration, and workflow projection.
- `src/client/`: Client source. `dsh.js` owns DSH actions, credentials, slots,
  draft initializers, and the per-apply stores. `home/`, `catalog/`, `tasks/`,
  `controller/`, `starfield/`, `authoring/`, `settings/`, `cards/`, and `shared/`
  own their flows. `workbench.js` owns top-level workbench coordination and task result refresh.
- `client.js`: gitignored generated single Client entry built from `src/client/`;
  shipped in npm tarballs and built release commits on the `dist` branch.
- `scripts/build-client.mjs`: deterministic Client bundle. The three loader
  dependencies are external. No source maps or new assets are published.
- `cordis.patch.yml`, `locale/`, `icon.svg`: bundle metadata and client assets.
- `scripts/`, `test/`: development checks and automated tests.
- `README.md`: the public installation and usage contract.

## Git commits

Write all Git commit subjects and bodies in English, including merge and squash
commits. Set the commit message explicitly when merging a pull request whose
title or description uses another language.

## Localization

- Client UI uses inline `msg(zh, en)` (or `[zh, en]` pairs) and subscribes slot/panel roots via `usePluginLanguage()`.
- New Host (`lib/`) features return structured codes/fields rather than Chinese prose; challenge statements, chats, and user input keep their original wording.

| 中文 | English |
| --- | --- |
| 赛题 | Challenge |
| 任务 | Task |
| 提交 | Submission |
| 评测包 | Bundle |
| 外部 Codex 对话 | External Codex chats |
| 任务检查器 | Task inspector |
| 设置 | Settings |

## Repository boundaries

- Install from DSH's third-party plugin UI with `dsh-playground` for stable or `dsh-playground@beta` for beta. For npm upgrades, a verified browser click may request the exact compatible release through DSH. Older hot-reload hosts require a manual reinstall; profile overrides survive. The repository URL is the fallback: Git
  updates install the pinned Git spec that the version card copies from a
  GitHub Release over the existing copy; remove and reinstall only if DSH
  returns `already-installed`. Early Git installs used the old package name
  `@playground/dsh-playground`; migrating means removing it before installing
  `dsh-playground`, never keeping both. The low-level `plugin_manager` command
  is a fallback for Creator-mode debugging. Background checks never install. DSH owns installation, and the version panel uses the configured releaseChannel.
- Publishing the GitHub Release draft triggers `.github/workflows/publish.yml`,
  which publishes to npm through trusted publishing (`beta` dist-tag for
  `-beta.N`, `latest` otherwise). Do not add an npm token.
- Keep `docs/`, `_scratch/`, `.qa-dsh/`, `PRODUCT.md`, `.impeccable/`, `node_modules/`, and
  logs out of Git. `docs/`, `_scratch/`, and `.qa-dsh/` are local archive, QA, or test residue.
- Do not put Playground tokens, passwords, credentials, or local absolute paths
  into tracked files.
- Keep UI-only changes in `src/client/`; `npm test` and release workflows build
  `client.js` automatically. Do not modify DSH host code from this repo.
- Material references inside or outside the workspace need no permission.
  Recording a material reference is not a submission grant.
- Playground writes require an explicit user request. The task's **提交**
  button sends one request to that task's existing Agent session. The Agent
  chooses official CLI or API steps from the current challenge requirements.
  The plugin never uploads, forces a dry-run, or reads material content.
  Retired `playground_submit`, `playground_submit_attempt`,
  `playground_check_materials` and `/playground-confirm` have no executable
  Host tool or command handler. Keep historical client renderers for safe display.
- Before executing a submission, read `playground_task status` and announce
  `submitPolicy.announcement`. A statement limit, a counted submission today
  by the current account in Beijing time, or a recorded
  platform 429 requires an additional user answer. For a chat-requested
  submission, an explicit user answer in that conversation also counts.
  The workbench verifies its
  browser Peer before accepting the answer for the current request. Refusal,
  cancellation, unavailable interaction or an unverified automatic approval
  never dispatches. Do not treat a model boolean as user consent. An existing
  confirmation remains valid only for its task, account, references and counts.
  Terminal and HTTP tools are outside this plugin's enforcement boundary.
- Register known material paths with `playground_task materials`. This records references,
  without reading, hashing, counting, packing or checking content. Never reuse
  an old check card's material selection for a new submission.
- Immediately record every real official attempt ID through
  `playground_task track`, even if uploading later fails. Track verifies
  challenge and self or confirmed Agent-account ownership and is idempotent.
  Report created, uploaded, upload_failed or unknown accurately. Without an ID,
  use `playground_task progress` for not_created or unknown and explain the
  blocker. Unknown outcomes require querying existing attempts before retrying;
  never blindly switch routes to create another. Cancellation cannot undo a
  server write. Do not fabricate materials, execution traces or results.
- Task creation must explicitly name a registered DSH workspace and never
  create sessions in unregistered directories. UI starts (workbench and chat
  cards) must show the workspace selection and confirmation dialog and send the
  chosen workspace id; they never inherit whichever conversation happens to be
  open. Agent calls pass an absolute `cwd`: the directory the user named, or the
  current conversation's workspace when the user started the request there.
  Resolve path identity through `workspaceRegistry.resolveByPath`, including
  directory aliases. In an existing Playground task conversation, continue that
  task; create another only when the user explicitly asks for a new task.
- `playground_bind_task` is a deprecated compatibility no-op. Manual task binding
  is no longer required: `playground_task` accounts directly by
  `(workspace, challenge_id)` in any registered workspace chat or controller
  without binding. It still checks that the conversation's working directory
  resolves through `workspaceRegistry.resolveByPath` to a registered DSH
  workspace, writes nothing to session state or the platform, and takes no
  directory.

## Current state

Version `0.6.0` was the first stable release, `0.9.0` is the latest stable release on npm under the `latest` dist-tag, and `0.9.0-beta.3` was the last beta release on `beta`. Version `0.6.0-beta.1` was the first version published to npm as `dsh-playground`.

The workbench dispatches submission requests to each task's existing Agent,
passes known material references, and tracks verified attempt IDs and results.
It does not upload materials or run submission prechecks. Browser cancellation
recovers stranded requests while retaining their IDs and reconciliation context.
Historical cards remain readable without executable submission handlers.
The version card shows running and on-disk versions, install source,
the exact npm version spec only after its public metadata and tarball are available,
and Release-derived pinned Git specs for Git installs. Checks use the configured stable or beta channel. DSH owns
installation and updates.
No live runtime verification is implied by the unit tests alone.
