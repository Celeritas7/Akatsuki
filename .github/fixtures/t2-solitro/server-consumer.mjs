// Node.js 24 server-side example. Keep TRANSIT_ATLAS_API_TOKEN in your backend's
// secret store. Never import this credential-bearing client into browser code.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export class TransitApiError extends Error {
  constructor(code, message, status = 0, retryAfter = null) {
    super(message); this.name = "TransitApiError"; this.code = code;
    this.status = status; this.retryAfter = retryAfter;
  }
}

export function createTransitClient(options) {
  let base;
  try { base = new URL(options.baseUrl); } catch { throw new TransitApiError("CONFIGURATION", "Set a valid shared API base URL."); }
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname);
  if ((base.protocol !== "https:" && !(local && base.protocol === "http:")) || base.username || base.password || base.search || base.hash)
    throw new TransitApiError("CONFIGURATION", "The API URL must use HTTPS, with no credentials or query string.");
  const baseUrl = base.href.replace(/\/$/, "");
  const { token, revision } = options;
  const networkId = typeof options.networkId === "string" ? options.networkId.toLowerCase() : options.networkId;
  if (!/^ta_live_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/i.test(token || ""))
    throw new TransitApiError("CONFIGURATION", "Set a scoped Solitro server credential.");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(networkId || "") ||
      !Number.isSafeInteger(revision) || revision < 1)
    throw new TransitApiError("CONFIGURATION", "Set a network UUID and its published revision.");
  const fetcher = options.fetch || globalThis.fetch;
  const now = options.now || (() => Date.now());

  async function request(route, query) {
    const url = new URL(baseUrl + "/" + route);
    const post = route === "journeys" || route === "fares";
    const input = post ? JSON.stringify({ networkId, revision, [route === "journeys" ? "journey" : "quote"]: query }) : undefined;
    if (input && new TextEncoder().encode(input).length > 16384)
      throw new TransitApiError("INVALID_REQUEST", "The request exceeds the shared API input limit.");
    if (!post) {
      url.searchParams.set("networkId", networkId); url.searchParams.set("revision", String(revision));
      if (route === "stations" && query) url.searchParams.set("q", String(query));
    }
    let response;
    try {
      response = await fetcher(url.href, {
        method: post ? "POST" : "GET", redirect: "error", credentials: "omit", cache: "no-store",
        signal: AbortSignal.timeout(20000),
        headers: { Authorization: "Bearer " + token, ...(post ? { "Content-Type": "application/json" } : {}) }, body: input,
      });
    } catch {
      throw new TransitApiError("UNAVAILABLE", "The shared API could not be reached. No cached result was substituted.");
    }
    let raw = "", bytes = 0;
    try {
      const reader = response.body.getReader(), decoder = new TextDecoder();
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.byteLength;
          if (bytes > 4 * 1024 * 1024) { await reader.cancel(); throw new Error("response limit"); }
          raw += decoder.decode(chunk.value, { stream: true });
        }
        raw += decoder.decode();
      } finally { reader.releaseLock(); }
    } catch { throw new TransitApiError("INVALID_RESPONSE", "The API response was interrupted or exceeded its size limit."); }
    let value;
    try { value = JSON.parse(raw); } catch { throw new TransitApiError("INVALID_RESPONSE", "The API did not return JSON.", response.status); }
    if (!response.ok) {
      const rawCode = value?.error?.code;
      const code = typeof rawCode === "string" && /^[A-Z][A-Z0-9_-]{0,63}$/i.test(rawCode) ? rawCode : "API_ERROR";
      const wait = Number(response.headers.get("retry-after"));
      throw new TransitApiError(code, "The published API rejected the request (HTTP " + response.status + ").",
        response.status, wait > 0 && Number.isFinite(wait) ? wait : null);
    }
    if (value.apiVersion !== "1.0" || value.snapshot?.networkId !== networkId || value.snapshot?.revision !== revision ||
        !/^[0-9a-f]{64}$/.test(value.snapshot?.contentSha256 || "") ||
        !Number.isFinite(Date.parse(value.snapshot?.expiresAt)) || !Number.isFinite(Date.parse(value.snapshot?.publishedAt)) ||
        Date.parse(value.snapshot.expiresAt) <= Date.parse(value.snapshot.publishedAt) || !Object.hasOwn(value, "result"))
      throw new TransitApiError("INVALID_RESPONSE", "The API returned an unexpected contract or dataset revision.");
    if (Date.parse(value.snapshot.expiresAt) <= now())
      throw new TransitApiError("DATASET_STALE", "The publication expired before the response arrived. Review its revision before trying again.", 409);
    return value;
  }
  return Object.freeze({
    journey: (query) => request("journeys", query), fare: (quote) => request("fares", quote),
    stations: (query = "") => request("stations", query), network: () => request("network"),
  });
}

// A small second consuming application. The query file contains only ordinary
// journey/fare input; credentials are read from environment variables.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const mode = process.argv[2], file = process.argv[3];
    if (!["journey", "fare"].includes(mode) || !file)
      throw new TransitApiError("USAGE", "Usage: node examples/server-consumer.mjs journey|fare query.json");
    const raw = await readFile(file, "utf8");
    if (Buffer.byteLength(raw) > 16384) throw new TransitApiError("INVALID_REQUEST", "The query file exceeds 16 KiB.");
    const client = createTransitClient({ baseUrl: process.env.TRANSIT_ATLAS_API_URL,
      token: process.env.TRANSIT_ATLAS_API_TOKEN, networkId: process.env.TRANSIT_ATLAS_NETWORK_ID,
      revision: Number(process.env.TRANSIT_ATLAS_REVISION) });
    const result = await client[mode](JSON.parse(raw));
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } catch (error) {
    // File/JSON/network exceptions can contain request or path details. Only the
    // controlled error messages above are printed, never raw transport errors.
    const message = error instanceof TransitApiError ? error.message : "The example could not read or process the query.";
    process.stderr.write(message + "\n"); process.exitCode = 1;
  }
}
