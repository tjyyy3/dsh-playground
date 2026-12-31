# 发布与更新

## 使用发布版本

在 DSH 的第三方插件安装框填入 npm 包名安装。测试版填 `dsh-playground@beta`，正式版填 `dsh-playground`，固定版本填 `dsh-playground@<version>`。

无法访问 npm 时，可在安装框填入 `github:tjyyy3/dsh-playground#dist`，或从 GitHub Release 的说明复制 `github:tjyyy3/dsh-playground#<40 位 SHA>` 安装。SHA 来自 Release 正文的 `Commit: <SHA>`（指向 `dist` 分支上的已构建发布提交，内含 `client.js`），插件不通过可移动的 tag 引用推导 SHA。`main` 分支仅保留源码。

DSH 插件管理器负责安装、应用和恢复。自动检查只读。用户在工作台点击立即更新后，Host 再次核对精确目标并调用 DSH。

不同安装来源的处理方式如下。

| 来源 | 更新方式 |
| --- | --- |
| npm（registry） | 优先使用宿主的 `updateBundle`。没有此接口且未启用热重载时，由宿主安装精确版本并提示重启。无法原地更新时，卡片保留手动重装指引。 |
| 固定 commit 的 Git spec | 向 DSH 插件管理器提供新 Release 的固定 Git spec。目标必须是同一仓库和 `path:` 目录，版本必须更高。 |
| 未固定 commit 的 Git spec | DSH 无法更新该来源。将 Release 的固定 Git spec 填入第三方插件安装框，覆盖安装当前副本，按提示重启。 |
| `link:` | 在链接目录更新代码，再按 DSH 提示重新加载或重启。 |
| `file:`、本地路径或压缩包 | DSH 无法更新该来源。从 GitHub Release 页面复制固定 Git spec，通过第三方插件安装框覆盖安装，按提示重启。 |
| 未知 | 在 DSH 插件管理器核对来源后选择操作。 |

未固定 commit 的 Git 仓库 URL 仍能安装，但分支、tag 和 range 都不满足 DSH 的更新要求。Host 的 `installBundle` 允许新 Git spec 在 pnpm 识别包名后覆盖安装当前副本；无 HMR 时提示 `restart-required`，有 HMR 时替换运行插件。仅当 DSH 返回 `already-installed` 时才移除后重新安装。该拒绝适用于 Host 在安装前已能识别包名的 spec，包括当前保存的同一个 Git spec，不代表切换到新固定 spec 必须先卸载。

版本卡分别显示当前运行版本和磁盘 manifest 版本。磁盘较新时需要重启 DSH。卡片的结果不能证明重新加载、重建或重启已经生效。

## 从 `@playground/dsh-playground` 迁移

如果已安装的包名是 `@playground/dsh-playground`，请先卸载它，再安装正式版 `dsh-playground`。DSH 按包名分别记录插件。从 0.6.0-beta.1 起发布的 npm 包已使用新包名。不要用旧版版本卡复制的 Git spec 覆盖安装：pnpm 会以新包名新增依赖，旧包仍然保留。

两个包都插入 id 为 `playground-competition` 的配置行。同时安装时，DSH 配置编辑器只列出 id 唯一的行，两者都无法编辑，工具和命令也可能重复注册。配置覆盖按 id 和包名匹配，旧包名下保存的覆盖在新包中被跳过，需要重新设置。

## 选择检查渠道

在插件配置中设置 `releaseChannel`，默认值是 `stable`。

```yaml
releaseChannel: beta
```

`stable` 选择最高正式版本，`beta` 包括预发布。npm 安装直接查询 npm registry 的 `dist-tags` 元数据；Git 和其他来源的安装查询 GitHub Releases。成功的元数据检查缓存三分钟；已知限流恢复前不重新请求 GitHub。主控打开后按渠道自动检查，客户端在 24 小时内复用完整的检查结果；网络失败或安装包待同步时会较早重试。可关闭自动检查或手动重查，手动检查会重试 npm 安装包是否就绪。

## 准备新 Release

1. 将 `package.json` 与锁文件的版本设为待发布版本，新增对应的 `release-notes/<version>.md`，并同步更新 `README.md`、`README.en.md` 的 Stable/Beta 徽章与 `AGENTS.md` 中的版本说明（`npm run verify:package` 和 `test/verify-package.test.mjs` 会强制校验三者与 `package.json` 一致）。
2. 正式版使用 `MAJOR.MINOR.PATCH`，预发布只使用 `MAJOR.MINOR.PATCH-beta.N`，不使用 build metadata。
3. 确保版本大于每一个已有 Release tag，包括预发布。第一个按新规则发布的版本是 `0.5.1-beta.1`。旧的 `0.5.0-preview.7` 没有 Release，因为 SemVer 中 `beta` 排在 `preview` 前，后续版本不能回到 `0.5.0-beta.N`。
4. 核对 `compatibility.json` 和 release notes。`compatibility.json` 推荐 DSH `0.3.0-rc.2`（同时兼容 `0.2.2-rc.5`），`minimum` 条目与 `engines.dsh` 的最低版本一致。`engines.dsh` 的最低版本为 `0.2.1-rc.5`，依据是已检查的 desktop runtime `desktopVersion` 与同版本的已安装 `@deepseek-ai/dsh-sdk-protocol/package.json`。它是当前可据实声明的最低 Host 版本，未证明更早版本兼容，也未完成当前版本的真实安装更新验证。
5. 合并代码并创建与 package 版本完全一致的 `v<version>` tag。
6. 手动运行 **Prepare release**，填写已有 tag。
7. 核对草稿后手动发布。发布事件触发 **Publish to npm**（`.github/workflows/publish.yml`），它把同一 commit 发布到 npm。

工作流在 checkout 之前验证 tag 语法，然后验证 manifest 版本、tag commit 和 main 祖先关系，并对所有已有 Release tag 检查 SemVer 递增。它在 Windows、macOS 和 Linux 的 Node 24、26 上运行离线测试，以 `npm ci --ignore-scripts` 安装测试依赖。Linux 与发布工作流的运行环境一致。写权限 job 的 action 固定到完整 SHA。

Host 的 [App boot 文档](https://github.com/deepseek-ai/deepseek-harness/blob/2e39e70496aa02986ca6a820c5d497e816b69d7e/packages/boot/app-boot/README.md#L54) 明确让预发布版本参与范围匹配。[Registry 更新检查](https://github.com/deepseek-ai/deepseek-harness/blob/2e39e70496aa02986ca6a820c5d497e816b69d7e/packages/boot/plugin-manager/src/index.ts#L871) 调用 `evaluatePluginCompatibility`，其 [SemVer 检查](https://github.com/deepseek-ai/deepseek-harness/blob/2e39e70496aa02986ca6a820c5d497e816b69d7e/packages/boot/app-boot/src/plugin-compatibility.ts#L52) 使用 `includePrerelease: true`。因此 `>=0.2.1-rc.5` 接受当前 Host `0.2.1-rc.5`，也接受较新的 Host 预发布版本。

工作流构建 `client.js` 并将发布树提交到 `dist` 分支，随后创建草稿 Release，正文同时记录源码提交（`Source commit:`）以及指向 `dist` 构建提交的完整 commit SHA（`Commit:`）和可粘贴的 Git spec，并附加 `compatibility.json`。不生成 `.tgz` 或 `SHA256SUMS`。发布前核对草稿内容与预发布标志，再手动发布。

## 发布到 npm

**Publish to npm** 在 Release 发布后运行，使用 npm trusted publishing（OIDC），不需要 npm token。它检查 tag 语法和 `v<version>`、tag 源码 commit 位于 `main`、Release 正文的 `Source commit:` 等于 tag commit、`Commit:` 指向 `dist` 分支且关联该源码提交，以及预发布标志与 tag 一致。随后在 Node 24 上确认 npm 不低于 11.5.1，运行 `npm ci --ignore-scripts`、`npm test` 与 `npm run verify:package`，并逐字节比对 `dist` 提交中的 `client.js` 与本次现场构建的 `client.js` 完全一致。发布前用 `npm view "dsh-playground@<version>" version` 查询：该版本已在 npm 上时跳过发布并记录日志，工作流成功；返回 E404 时执行 `npm publish --provenance --access public`；其他错误使工作流失败。`-beta.N` 使用 dist-tag `beta`，正式版使用 `latest`。跳过检查之后、发布之前，工作流用 `npm view dsh-playground dist-tags.<tag>` 查询该 dist-tag 当前指向的版本，若它不低于待发布版本则失败，不会把 tag 移回旧版本；tag 或包不存在时照常发布。

首次发布由维护者手动执行，因为 npm 只能为已存在的包配置 trusted publisher。在该 tag 的干净 checkout 中运行 `npm publish --access public --tag beta`。第一个 Release 发布后，工作流查到该版本已存在，跳过发布。首次发布后，在 npmjs.com 的包设置中添加 GitHub Actions trusted publisher，各字段必须完全一致：owner `tjyyy3`，repository `dsh-playground`，workflow `publish.yml`，environment 留空。全新包的第一个版本即使用 `--tag beta` 发布，`latest` 也会指向它；正式版发布前，`dsh-playground` 不带 tag 时安装的是该测试版。

发布后，工作流从公开 npm registry 下载该精确版本的 tarball，与本次验证过的安装包逐字节比较。工作流失败时，Release 已经公开而 npm 可能没有新版本。排查失败步骤后可重跑；若 npm 已有该版本，工作流跳过发布，仍会验证公开下载。

## 验证安装、更新和回退

1. 在单独的 DSH 测试配置中分别从 `dsh-playground@beta` 和 Release 的固定 spec 安装，核对来源和运行版本。
2. npm 来源在支持的宿主中点击立即更新并核对配置保留；旧宿主热重载模式核对手动重装指引；Git 来源用较新版本的固定 spec 执行 Host 更新，核对兼容性拒绝和安装失败恢复。
3. 分别验证刷新、重建、重启和卡片按钮，核对磁盘较新时的重启提示。
4. 回退前核对目标 Release 的兼容信息。npm 来源卸载后安装 `dsh-playground@<旧版本>`。Git 来源的 Host 更新拒绝旧版本，可通过第三方插件安装框覆盖安装旧的固定 spec；仅当返回 `already-installed` 时才移除后重新安装。

升级验证使用隔离的 profile。重启后核对磁盘版本、工作区和原对话，避免把“安装请求已接受”当成升级完成。
