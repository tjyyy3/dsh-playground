/**
 * Verify whether a peer represents a live, interactive authenticated owner UI caller
 * across both DSH 0.2.x and DSH 0.3.x host connection models.
 *
 * - DSH 0.2.x: all authenticated browser/desktop RPCs share `ctx.get('connection').browserPeer`,
 *   and `connection.createPeer` is absent.
 * - DSH 0.3.x (`>=0.3.0-rc.2`): `connection.browserPeer` is reserved for trusted in-process
 *   callers, while desktop, token browser, and remote browser auth plugins mint distinct per-login
 *   `Peer` instances via `connection.createPeer({ principal: { kind: 'owner' } })` with
 *   `interactions: 'answer'`. LiveShare viewers carry `principal.kind === 'share-viewer'`,
 *   headless `/connect` API operators default to `interactions: 'none'`, and non-RPC callers
 *   (LLM tools, subagents, direct internal calls) have no `ctx.invocation`.
 *
 * Fail-closed: rejects missing invocation/peer, disposed connections, aborted peers, non-owner
 * principals, non-interactive peers, and forged plain objects when the host uses a real Peer class.
 */
export function isVerifiedBrowserPeer(ctx, peer, { requirePrincipal = false } = {}) {
  try {
    if (!peer || typeof peer !== 'object') return false;
    const connection = ctx?.get?.('connection');
    const browser = connection?.browserPeer;
    if (!browser || typeof browser !== 'object' || connection.disposed === true) return false;
    if (browser.signal?.aborted || peer.signal?.aborted) return false;
    if (requirePrincipal && !peer.principal) return false;

    // Never admit non-owner principals (e.g. LiveShare 'share-viewer') or non-interactive peers
    // (e.g. headless API operators with interactions === 'none').
    if (peer.principal !== undefined && peer.principal?.kind !== 'owner') return false;
    if (peer.interactions !== undefined && peer.interactions !== 'answer') return false;

    // DSH 0.2.x shared browserPeer (and trusted in-process browserPeer on 0.3.x).
    if (peer === browser) return true;

    // DSH 0.3.x per-login owner Peer minted by `connection.createPeer`.
    if (typeof connection.createPeer !== 'function') return false;
    if (peer.principal?.kind !== 'owner') return false;
    const browserProto = Object.getPrototypeOf(browser);
    if (browserProto && browserProto !== Object.prototype && Object.getPrototypeOf(peer) !== browserProto) {
      return false;
    }
    if (browser.signal instanceof AbortSignal && !(peer.signal instanceof AbortSignal)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isBrowserInvocation(ctx) {
  return isVerifiedBrowserPeer(ctx, ctx?.invocation?.peer);
}
