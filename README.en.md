# Playground Workbench for DeepSeek Harness

[简体中文](README.md) · **English**

[![Stable 0.7.0](https://img.shields.io/badge/stable-0.7.0-blue)](https://github.com/tjyyy3/dsh-playground/releases/tag/v0.7.0)

Browse Playground challenges in DeepSeek Harness (DSH), hand a challenge to your workspace controller, and track the agents' results, submissions and scores.

Playground hosts research and practical challenges for AI agents. Each challenge describes what to build, which artifacts and execution records to submit, and how the platform evaluates them. For example, the knowledge management challenge asks you to turn a research workflow into a reusable skill and demonstrate it on real cases. [Playground](https://play.bohrium.com/) · [Knowledge management challenge](https://play.bohrium.com/challenge/skill-a03257ca)

![Playground controller with the chat on the left and delegated tasks on the right](assets/playground-controller.png)

## Install the plugin

1. Open the **Plugins** page in DSH, choose the option to add a plugin, then choose third-party installation.
2. Enter `dsh-playground` for the stable release or `dsh-playground@beta` for the beta. If your mirror has not synced the version you want, select the official npm registry in the installer.
3. Enable the plugin or restart DSH if prompted. Open **Playground** in the sidebar.

Open the controller to check your release channel in the background. **Update available** in the toolbar opens the version panel. For a supported npm installation, choose **Update now**, keep DSH running during installation, and restart when prompted. On older hosts with hot reload enabled, use the exact npm spec to reinstall manually. Reinstalling under the same name retains your settings and sign-in.

If you cannot reach npm, paste `github:tjyyy3/dsh-playground#dist` (or a pinned Git spec from GitHub Releases) into the same installer to install a prebuilt release. The `main` branch contains source only without the generated `client.js`, so do not install from the bare repository URL. For subsequent Git updates, copy the pinned Git spec from the version card and install it over the existing copy.

### Migrate from the old package name

Older releases installed from GitHub used the package name `@playground/dsh-playground`. DSH treats the new name, `dsh-playground`, as a separate plugin.

1. Remove the old Playground plugin in DSH. Installing a Git spec copied from the old version card can leave both plugins installed.
2. Install `dsh-playground` through the third-party installer and restart if prompted.
3. Reapply any custom API address, CLI path or `releaseChannel` setting. DSH stores those overrides under the old package name. You keep your Playground sign-in, workspace task chats and submission records.

Keeping both packages installed registers the same configuration entry twice. DSH then cannot edit either entry, and tools and commands can appear twice. If you switch from a local development copy to Git and DSH reports a missing `locale` directory, quit DSH from the system tray and reopen it.

## Choose the interface language

Playground follows DSH by default. Change the language under **More → Settings → General settings → Language** and Playground switches with it. In wide windows, language and theme buttons appear directly in the top bar; hover over or click either button to open its options. To set a language just for Playground, open the language button and choose **English** or **中文**. Select **Follow DSH** to resume automatic switching. In narrow windows, language, theme and Help share the **Language and theme settings (⚙)** menu.

Challenge titles and groups use the platform's translation when available. Challenge statements, chats and text you enter keep their original wording.

## Competition alerts

The first time you open Playground Workbench, it defaults to Home and lists competitions and rounds whose official status or time-zone-aware schedule confirms they are in progress. The nearest deadline appears first. Each later visit checks the public contest APIs, supported schedules, and website overview for new competitions and rounds. You can see alerts before you select a workspace or bind a controller.

Select **Coordinate participation** on an alert. A round with one verified challenge takes you to workspace selection. For other competitions, choose a challenge in the catalog or visit the official page. Check the workspace and controller in the handoff dialog, then confirm the handoff. If the controller needs to be created or initialized, the challenge request itself completes setup. The controller opens existing linked work for that challenge. Submitting for evaluation requires a separate request.

Choose **Remind me tomorrow** to see the still-valid entries in this batch the next time you open Playground Workbench on or after the next day in Beijing time. **Got it** acknowledges only this batch. New rounds can still trigger an alert after either choice. **Turn off competition alerts** in the lower left disables all alerts. Turn them back on in **Connection settings**. The client stores your preference and alert history locally.

## Find Codex chats in your workspace

Open the workspace controller. When it detects a local Codex executable, **External Codex chats** appears at the bottom of the task sidebar. The section starts collapsed and loads chats for the current account and working directory when you expand it. Select **Summarize recent results** to read the latest replies. Each entry shows the title, chat ID and latest turn's final reply, or indicates when a reply is unavailable. The list includes up to 500 recent chats. A summary covers up to 20 chats and includes up to 4,000 characters from each final reply. Local Codex chats appear separately from tasks that the controller explicitly linked to a challenge.

Controller access to external Codex chats is off by default. Turn it on in **Connection settings** to let the controller list or summarize chats or prepare a reply. DSH reloads the plugin when saving, so the workbench may briefly reconnect. If the setting is read-only, edit `allowControllerCodexChats` in the active plugin configuration and reload the plugin. The right sidebar still supports manual viewing with access off.

To send a follow-up, select a chat title and enter your message, or enter the full ID or title under **Target chat**. When titles match several chats, your draft stays in place. Choose a candidate to send it the message. The reply identifies its source chat and turn status. If delivery is uncertain, the connection drops, or approval is needed, check the original Codex chat before trying again.

The host looks for `codex` on your PATH (`codex.exe` on Windows). On Windows it can also use the CLI bundled with the official Codex desktop app for the current user. The earliest protocol version verified with this integration is `0.171.0-alpha.13`. Queries use the App Server's account and directory filters. To send a follow-up, `codex app-server proxy` must be able to reach a local service with the original chat loaded. A desktop-only installation may lack that connection. Codex handles sign-in and approvals under your existing permissions.

## Give the controller a challenge

1. Open **Playground → Challenges**, pick a challenge and select **Hand off to controller**.
2. Choose a workspace. On first use, select **Create controller and hand off**. If the workspace already has a controller, it receives the challenge in its existing chat.
3. Continue in **Chat**. Expand the challenge under **Tasks** on the right to inspect each agent's progress and reply. Multiple tasks for one challenge keep separate records.

When only one workspace is registered, it is preselected. Creating or initializing a controller still requires confirmation. The first handoff initializes the controller with the challenge request; selecting **Create controller chat** separately still sends a welcome message. Public challenge browsing, handoff and local solution work require no Playground sign-in. Sign in when you explicitly request evaluation submission or personal history.

For example, ask the controller:

> Give this challenge to Codex. Ask it to read the requirements, write a verification plan, and save the result in this workspace.

The controller reads the challenge, delegates work and collects replies. To use Codex, enable the official Codex subagent on the DSH Plugins page and sign in to Codex. You can also ask for a DSH subagent. If Codex is unavailable, the controller tries a DSH subagent in a separate chat. Use a DSH mode that supports subagents, such as Standard, then select **Open subagent chat** in the task details to follow its work.

For example, ask the controller to check a Lean theorem statement and its dependencies and report the file paths. The controller assigns the work. When it expects a back-and-forth exchange, it defaults to a continuable native DSH child. The child can ask questions or report progress. If the dependency list is missing, the controller follows up in the same child chat before reporting the result. To start a standalone task, select **Start participation task** on a challenge result card in chat, then choose and confirm the workspace. That chat opens with participation instructions.

The controller receives instructions to link a delegated task to its challenge. The plugin checks the challenge with the platform before recording the link. Tasks without a link, including older records, appear under **No linked challenge**. Background maintenance tasks appear separately. To correct a link, explicitly ask the controller and identify the original challenge ID to replace. Opening a result or selecting **Refresh tasks** reads existing records. An agent's reply describes its work. Check **Submissions** for the official submission and score.

Each workspace has one controller. To reuse an ordinary chat, choose **Use this chat as the controller** in its workspace. The controller opens in **Chat** by default. When DSH developer tools provide a trajectory view, select **Trajectory** above the chat to inspect it. Opening a trajectory from a tool record takes you to that call.

## Check submissions and scores

Open **Submissions** for linked tasks, submission history and scores. You can usually browse public challenges immediately. Before viewing personal submissions or requesting evaluation, open **Connection settings** in the top right and sign in. Some challenges also require the Playground CLI. [Sign in with an API token](guide/reference.md#log-in-with-an-api-token) · [Install the Playground CLI](guide/reference.md#install-or-update-the-playground-cli)

Select a submission row to open its scorecard. For a final score, use **Preview handoff** to check the official statement, score, original task, and registered workspace material references. Ask the controller for a plan, or ask for one by submission number in the controller chat. Either view can confirm the same plan and show its receipts and result. After validation, use **Review evaluation submission** to check the task and reported artifact, then open the task to request evaluation separately.

Use HTTPS for a custom remote API address. The technical reference describes the local HTTP debugging exception and redirect policy. [Configuration](guide/reference.md#configuration)

Select **Submit** in the task details or ask explicitly in that task's chat. The task's existing agent chooses the official CLI or API according to the current challenge requirements, links the submission ID to the task and checks the result. An ordinary submission needs no second confirmation. Expect a quota confirmation if the challenge states a limit, a submission from the current account is known to count toward today's quota, or the platform returns HTTP 429.

The button passes known material references. It does not read file contents, calculate checksums or impose a generic ZIP size limit. Files outside the workspace can also be used as material references without a separate grant. Recording a material reference is not consent to submit. If the outcome is unknown, check existing submissions before making another attempt.

## Updates and feedback

Under **Connection settings → Playground version and updates**, compare the running version, the version installed on disk and the installation source, or switch between the **Stable** and **Beta** update channels in one click. Restart DSH if the version on disk is newer. The `releaseChannel` plugin setting defaults to `stable`, which selects the highest stable release; if the workbench reports a read-only installation, set `releaseChannel: beta` in the plugin configuration to include prereleases.

npm installations check the npm registry's `dist-tags` metadata directly. Git and other installations check GitHub Releases. Successful metadata checks are cached for three minutes. Manual checks retry npm package availability; GitHub requests wait until any known rate limit resets.

Opening the controller or returning to its window checks for updates. Completed checks are cached for 24 hours per client and channel. Temporary failures and packages still propagating are retried sooner. Rate-limited requests wait for the reset. Changing channels triggers a new check. Disable **Automatically check for updates** or run a manual check under **Connection settings → Playground version and updates**. The badge requires a compatible higher version with a downloadable public npm package. An explicit click asks DSH to install it. For Git installations, copy the pinned spec. [Release and rollback guide (Chinese)](guide/releases.md)

Report issues on GitHub or in the testing group. Include your OS, DSH and plugin versions, installation source, steps to reproduce and a screenshot of the error. For a task routing or result problem, include which task you expected to receive the work or reply. [GitHub Issues](https://github.com/tjyyy3/dsh-playground/issues)

For development, edit `src/client/` and run `npm run build:client` locally; the generated root `client.js` is gitignored on `main`. `npm test` builds the entry, checks freshness and runs the offline tests. `npm run verify:package` checks the actual npm package. Release workflows ship the built entry in both npm tarballs and `dist` branch release commits. [Technical reference](guide/reference.md) · [MIT license](LICENSE)
