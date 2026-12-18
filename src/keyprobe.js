/**
 * API key prober — determines whether the configured key is a valid admin key
 * via GET /api/v2/keys/me.
 *
 * States:
 *   admin        — valid key with admin scope
 *   not-admin    — valid key but read/write scope only
 *   invalid      — key rejected entirely (fake, mistyped, revoked)
 *   unreachable  — network/API failure OR the introspection endpoint is not
 *                  deployed yet (404) — inconclusive either way, so callers
 *                  keep whatever state they had rather than flapping the status
 */

const PROBE_TIMEOUT_MS = 10000;

export async function probeApiKey(baseUrl, apiKey) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(`${baseUrl}/api/v2/keys/me`, {
      method: 'GET',
      headers: { 'x-api-key': apiKey },
      signal: controller.signal,
    });

    if (res.status === 200) {
      const body = await res.json().catch(() => ({}));
      return { state: body.scope === 'admin' ? 'admin' : 'not-admin', scope: body.scope, botName: body.botName };
    }
    // 401 = key missing, 403 = invalid or revoked — either way the key is unusable.
    if (res.status === 401 || res.status === 403) return { state: 'invalid' };
    // 404 = endpoint not deployed yet; anything else = server trouble. Inconclusive.
    return { state: 'unreachable', detail: `HTTP ${res.status}` };
  } catch (err) {
    return { state: 'unreachable', detail: err?.message || 'network error' };
  } finally {
    clearTimeout(timer);
  }
}
