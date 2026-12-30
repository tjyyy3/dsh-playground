/**
 * Resolve `appendPluginRecord` across DSH 0.3.x (`@deepseek-ai/dsh-session-store`)
 * and DSH 0.2.x (`@deepseek-ai/dsh-session`).
 */
export async function resolveAppendPluginRecord(hostModule) {
  for (const specifier of ['@deepseek-ai/dsh-session-store', '@deepseek-ai/dsh-session']) {
    try {
      const mod = await hostModule(specifier);
      if (typeof mod?.appendPluginRecord === 'function') return mod.appendPluginRecord;
    } catch {
      // Try the fallback package for the other DSH host generation.
    }
  }
  throw new Error('appendPluginRecord is unavailable from @deepseek-ai/dsh-session-store and @deepseek-ai/dsh-session');
}
