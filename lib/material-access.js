import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { PlaygroundApiError } from './api.js';

export const fullyQualified = (path) => typeof path === 'string' && (process.platform === 'win32'
  ? /^(?:[a-z]:[\\/]|\\\\)/i.test(path) : isAbsolute(path));
export const within = (directory, path) => {
  const rest = relative(directory, path);
  return rest === '' || (!isAbsolute(rest) && rest !== '..' && !rest.startsWith(`..${sep}`));
};
const failure = (code, message) => new PlaygroundApiError(message, { code });
const refused = () => failure('workspace_required', '无法确认当前赛题任务的已注册工作区，已停止材料读取。请确保当前对话位于已添加的 DSH 工作区，并传入有效的 challenge_id。');

/** Resolves material references for the task's registered workspace. Paths outside it need no grant. */
export function createMaterialAccess(ctx) {
  async function context(exec, challengeIdOverride) {
    const session = exec?.agent?.session;
    const task = session && ctx.sessionProjections.stateOf(session, 'playgroundTask')?.task;
    const directory = session && ctx.workingDirectory?.get(session);
    const challengeId = task?.challengeId ?? (typeof challengeIdOverride === 'string' && challengeIdOverride.trim() ? challengeIdOverride.trim() : undefined);
    const baseCwd = task ? task.cwd : directory;
    if (!session || challengeId === undefined || ctx.workspaceRegistry?.archivedSessionIds?.includes(session.id)
      || !fullyQualified(baseCwd) || !fullyQualified(directory) || !ctx.workspaceRegistry?.resolveByPath) throw refused();
    const workspace = await ctx.workspaceRegistry.resolveByPath(baseCwd).catch(() => undefined);
    const workspaceRoot = workspace && await realpath(workspace.path).catch(() => undefined);
    const cwd = await realpath(directory).catch(() => undefined);
    if (!workspaceRoot || !cwd || !within(workspaceRoot, cwd)) throw refused();
    const latest = ctx.sessionProjections.stateOf(session, 'playgroundTask')?.task;
    if (ctx.workingDirectory.get(session) !== directory) throw refused();
    if (task ? (latest?.cwd !== task.cwd || latest?.challengeId !== task.challengeId) : Boolean(latest)) throw refused();
    return { cwd, workspaceRoot, workspaceId: workspace.id, key: JSON.stringify([workspace.id, workspaceRoot, cwd, challengeId]) };
  }

  async function begin(exec, { challengeId } = {}) {
    const record = await context(exec, challengeId);
    let references = [];
    async function assertCurrent(signal = exec.signal) {
      signal?.throwIfAborted();
      if ((await context(exec, challengeId)).key !== record.key) throw failure('material_context_changed', '任务或工作区已变化，请重新提供材料引用。');
      signal?.throwIfAborted();
    }
    async function resolveAll(paths) {
      await assertCurrent();
      const resolved = await Promise.all(paths.map(async ({ path }) => {
        if (typeof path !== 'string' || !path.trim()) throw failure('invalid_argument', '材料路径不能为空。');
        const absolute = resolve(record.cwd, path);
        const canonical = await realpath(absolute).catch(() => {
          throw failure('invalid_argument', `材料路径不存在或不可访问：${absolute}`);
        });
        const info = await stat(canonical);
        if (!info.isDirectory() && !info.isFile()) throw failure('invalid_argument', `比赛材料必须是普通文件或目录：${canonical}`);
        return { path: canonical, kind: info.isDirectory() ? 'directory' : 'file', recursive: info.isDirectory() };
      }));
      await assertCurrent();
      references = resolved;
      return resolved.map((item) => item.path);
    }
    return {
      cwd: record.cwd,
      workspaceId: record.workspaceId,
      workspaceRoot: record.workspaceRoot,
      resolveAll,
      references: () => references.map((item) => ({ ...item })),
    };
  }

  return { begin };
}
