# Contributing to `dsh-playground`

Bug reports, feature ideas, documentation fixes, tests, and code changes are all welcome. Read [AGENTS.md](AGENTS.md) for the repository layout, runtime rules, and verification commands.

## Opening an issue

Issues are always welcome, and you do not need to write code to contribute. Open an issue in English or Chinese to report a bug, suggest a feature, share a workflow pain point, or flag unclear documentation.

## Opening a pull request

- Bug fixes, documentation updates, and test additions can go straight to a pull request.
- For new features or broad changes, open an issue first to agree on scope before writing code.
- Keep each pull request focused on one topic so it is straightforward to review, test, and revert if needed.

## Using AI tools

AI coding tools are welcome in this repository. Verify that the behavior matches what the pull request describes, run `npm test`, and include screenshots for UI changes.

## Local setup and checks

- Use Node.js 24 or newer and install dependencies with `npm ci --ignore-scripts`.
- Edit client code only under `src/client/` and run `npm run build:client` to build `client.js` locally. Do not edit `client.js` directly or track it on `main`.
- Run `npm test` before opening a pull request. Tests must stay offline and must not reach `play.bohrium.com`.
- Run `npm run qa:dsh` (or `npm run qa:dsh -- --dry-run` to validate paths) to click-test UI changes in an isolated DSH `web` profile behind a write-blocking local QA proxy (returns HTTP `403` on non-`GET`/`HEAD` requests unless `--allow-writes` is explicitly passed).
- Use inline `msg(zh, en)` and `usePluginLanguage()` for client UI text. Attach screenshots when a pull request changes the UI.
- Write all Git commit subjects and bodies in English.
- Never commit tokens, passwords, credentials, local paths, `docs/`, `_scratch/`, or `.qa-dsh/`.
