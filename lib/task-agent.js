import { randomUUID } from 'node:crypto';

// DSH unloads an idle subagent child and accepts input for it only through subagent delivery.
const subagentOwned = (error) => error?.details?.reason === 'use subagent delivery for this child session';
const wakeMarker = /^playground-task-wake:([0-9a-f-]{36})$/;
// DSH reports a child whose round was rejected as having declined its task, so every woken round gets a notice.
const quietNotice = '用户在 Playground 工作台查看或更新了本任务，没有新的工作交给你。不要行动，直接结束本轮。';
function wakeId(message) {
  const [part] = message.content;
  return message.content.length === 1 && part?.type === 'text' ? wakeMarker.exec(part.text)?.[1] : undefined;
}

/** Finds a task conversation's Agent and reloads an unloaded subagent child for workbench actions. */
export function createTaskAgents(ctx) {
  const notices = new Map();

  // The marker holds the child's next model step until the action finishes, then becomes its outcome notice.
  ctx.on?.('agent/pre-step', async ({ messages }, next) => {
    const ids = messages.map(wakeId).filter(Boolean);
    if (!ids.length) return next();
    const texts = new Map(await Promise.all(ids.map(async (id) => [id, await notices.get(id)])));
    for (const id of ids) notices.delete(id);
    const decision = await next();
    if (decision.kind !== 'enter') return decision;
    const accepted = decision.messages.flatMap((message) => {
      const id = wakeId(message);
      if (!id) return [message];
      return texts.get(id) ? [{ ...message, content: [{ type: 'text', text: texts.get(id) }] }] : [];
    });
    return accepted.length ? { ...decision, messages: accepted } : { kind: 'reject' };
  });

  async function find(scope, sessionId) {
    const live = scope.agents.get(sessionId);
    const found = live ? { agent: live } : await scope.sessionController?.resolveAgent?.(sessionId);
    const agent = found?.agent?.id === sessionId ? found.agent : undefined;
    return { agent, subagent: agent ? agent.session.header?.origin === 'subagent' : subagentOwned(found?.error) };
  }

  /**
   * Runs action with the conversation's live Agent. A subagent child is first sent a marker, which reloads it
   * and lets it run one round with notice(result), or a quiet notice. Returns undefined when the conversation is unavailable.
   */
  async function act(scope, sessionId, signal, action, notice) {
    const { agent, subagent } = await find(scope, sessionId);
    if (!subagent || (agent && !notice)) return agent && { result: await action(agent) };
    const id = randomUUID();
    const outcome = Promise.withResolvers();
    notices.set(id, outcome.promise);
    try {
      await scope.get('subagents').prompt({ requestId: `playground-task-wake:${id}`, childSessionId: sessionId,
        delivery: 'queue', content: [{ type: 'text', text: `playground-task-wake:${id}` }] }, signal);
    } catch (error) {
      notices.delete(id);
      outcome.resolve();
      if (signal?.aborted) throw error;
      return undefined;
    }
    let text = quietNotice;
    try {
      const woken = scope.agents.get(sessionId);
      if (!woken) return undefined;
      const result = await action(woken);
      text = notice?.(result) ?? quietNotice;
      return { result };
    } finally {
      outcome.resolve(text);
    }
  }

  /** Queues one notice for a subagent child. DSH reloads an unloaded child to run it. */
  async function tell(scope, sessionId, text, signal) {
    await scope.get('subagents').prompt({ requestId: `playground-task-notice:${randomUUID()}`, childSessionId: sessionId,
      delivery: 'queue', content: [{ type: 'text', text }] }, signal);
  }

  return { find, act, tell };
}
