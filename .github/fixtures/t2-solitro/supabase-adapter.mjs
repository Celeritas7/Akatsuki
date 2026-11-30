import { ApiError, readLimitedText } from "./api-handler.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unavailable = () => new ApiError(503, "BACKEND_UNAVAILABLE", "The shared API is temporarily unavailable. No saved or sample result has been substituted.");
const unauthorized = () => new ApiError(401, "UNAUTHORIZED", "The signed-in session is no longer valid.");

// This adapter deliberately has no persistent Auth client or token cache. Each
// owner call verifies the token with Auth and forwards that exact token to the
// RLS-bound RPC. Server credentials go only to the service-role-only resolver.
export function createSupabaseRepository({ url, publishableKey, serviceRoleKey, allowInternalGateway = false, fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  let base = null;
  try {
    const parsed = new URL(url);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    // Supabase supplies a private Docker gateway URL to server-side Edge
    // functions. Only trusted entrypoints opt in to these exact internal
    // origins; arbitrary HTTP hosts, ports, paths and userinfo remain denied.
    const internalGateway = allowInternalGateway === true && parsed.protocol === "http:" &&
      parsed.port === "8000" && (parsed.hostname === "kong" ||
        /^supabase_kong_[a-z0-9][a-z0-9_-]{0,62}$/.test(parsed.hostname)) &&
      (url === parsed.origin || url === parsed.origin + "/");
    if ((parsed.protocol === "https:" || (parsed.protocol === "http:" && loopback) || internalGateway) &&
        !parsed.username && !parsed.password && !parsed.search && !parsed.hash && parsed.pathname === "/") base = parsed.origin;
  } catch { /* Invalid or missing environment fails closed on data requests. */ }

  async function request(path, { bearer, apiKey, body, auth = false }) {
    if (!base || typeof apiKey !== "string" || !apiKey) throw unavailable();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = new Headers({ apikey: apiKey, Accept: "application/json" });
      if (bearer) headers.set("Authorization", "Bearer " + bearer);
      if (body !== undefined) headers.set("Content-Type", "application/json");
      const response = await fetchImpl(base + path, { method: body === undefined ? "GET" : "POST", headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: controller.signal, redirect: "error", cache: "no-store" });
      if (!response.ok) {
        await response.body?.cancel();
        if (auth && [401, 403].includes(response.status)) throw unauthorized();
        // Database error bodies may contain SQL details; never return or log them.
        throw unavailable();
      }
      const text = await readLimitedText(response, auth ? 64 * 1024 : 4 * 1024 * 1024);
      return JSON.parse(text);
    } catch (error) {
      if (error instanceof ApiError && error.code === "UNAUTHORIZED") throw error;
      throw unavailable();
    } finally {
      clearTimeout(timeout);
    }
  }

  return Object.freeze({
    async loadOwner({ token, networkId, revision, scope }) {
      const user = await request("/auth/v1/user", { bearer: token, apiKey: publishableKey, auth: true });
      if (!user || typeof user.id !== "string" || !UUID.test(user.id) || user.is_anonymous === true || user.role !== "authenticated") throw unauthorized();
      return request("/rest/v1/rpc/ta_read_published_network", { bearer: token, apiKey: publishableKey, body: { p_network_id: networkId, p_revision: revision, p_scope: scope } });
    },
    async loadClient({ clientId, tokenHash, networkId, revision, scope }) {
      // New secret API keys belong only in apikey. Legacy service_role JWTs also
      // use Authorization, as required by older/local Supabase gateways.
      const bearer = serviceRoleKey?.startsWith("sb_secret_") ? undefined : serviceRoleKey;
      return request("/rest/v1/rpc/ta_resolve_api_client", { bearer, apiKey: serviceRoleKey, body: { p_client_id: clientId, p_token_hash: tokenHash, p_network_id: networkId, p_revision: revision, p_scope: scope } });
    },
  });
}
