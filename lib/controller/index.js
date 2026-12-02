import { createCodexChats } from './codex-chats.js';
import { createControllerHandoff } from './handoff.js';
import { createControllerLifecycle } from './lifecycle.js';
import { createControllerTasks } from './tasks.js';

export function createController(ctx, getService = (name) => ctx.get?.(name), client, connect) {
  const {
    inspect, open, promote, initialize, owns, context, enqueue, markerOf,
  } = createControllerLifecycle({ ctx, getService });
  const { tasks, challengeTasks, observeStart, observeEnd } = createControllerTasks({ ctx, getService, inspect, baseUrl: client?.baseUrl });
  const { dispatch, linkTask } = createControllerHandoff({ ctx, client, enqueue, inspect, markerOf, tasks, challengeTasks });

  const codexChats = createCodexChats({ ctx, getService, inspect, markerOf, connect });
  return { codexChats, inspect, open, promote, dispatch, linkTask, tasks, challengeTasks, observeStart, observeEnd, initialize, owns, context };
}
