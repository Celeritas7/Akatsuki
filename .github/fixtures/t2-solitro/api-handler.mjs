import { Engine, Journey, Fares, engineBuildSha256 } from "./transit-engine.mjs";

export const API_VERSION = "1.0";
export const MAX_REQUEST_BYTES = 16 * 1024;
export const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLIENT_TOKEN = /^ta_live_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/i;
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const JOURNEY_KEYS = ["origin", "to", "date", "time", "maxWalk", "buffer", "bus", "cycle", "other", "ticket", "passenger", "scenario", "scenarioLine", "accessMinutes", "allModes"];
const NUMBER_KEYS = ["maxWalk", "buffer", "accessMinutes"];
const BOOLEAN_KEYS = ["bus", "cycle", "other", "scenario", "allModes"];
const ROUTES = Object.freeze({ network: "network:read", stations: "stations:read", journeys: "journeys:read", fares: "fares:read" });
const encoder = new TextEncoder();
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const own = (value, key) => Object.hasOwn(value, key);

export class ApiError extends Error {
  constructor(status, code, message, options = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = options.details;
    this.retryAfter = options.retryAfter;
    this.rateLimit = options.rateLimit;
  }
}

const invalid = (message = "The request does not match the API schema.") => new ApiError(400, "INVALID_REQUEST", message);
const unavailable = () => new ApiError(503, "BACKEND_UNAVAILABLE", "The shared API is temporarily unavailable. No saved or sample result has been substituted.");

function keysOnly(value, allowed) {
  if (!object(value) || Object.keys(value).some((key) => !allowed.includes(key))) throw invalid();
}

export async function readLimitedText(message, maxBytes) {
  const length = message.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) {
    throw new ApiError(413, "REQUEST_TOO_LARGE", "The request body exceeds the supported size.");
  }
  if (!message.body) return "";
  const reader = message.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new ApiError(413, "REQUEST_TOO_LARGE", "The request body exceeds the supported size.");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

// Bound serialization before a highly repetitive result could allocate a very
// large JSON string. Counting keys, values and separators slightly overestimates
// actual bytes; no response above the advertised limit can pass this check.
function boundedJson(value, maxBytes) {
  let remaining = maxBytes, nodes = 0;
  const json = JSON.stringify(value, (key, current) => {
    if (++nodes > 500000) throw new ApiError(413, "RESPONSE_TOO_LARGE", "This result exceeds the shared API response limit.");
    if (key) remaining -= encoder.encode(JSON.stringify(key)).length + 1;
    if (current !== null && typeof current === "object") remaining -= 2;
    else remaining -= encoder.encode(JSON.stringify(current) ?? "null").length;
    remaining -= 1;
    if (remaining < 0) throw new ApiError(413, "RESPONSE_TOO_LARGE", "This result exceeds the shared API response limit.");
    return current;
  });
  if (encoder.encode(json).length > maxBytes) throw new ApiError(413, "RESPONSE_TOO_LARGE", "This result exceeds the shared API response limit.");
  return json;
}

function selector(input, fromQuery) {
  if (typeof input.networkId !== "string" || !UUID.test(input.networkId)) throw invalid("A valid networkId UUID is required.");
  let revision = input.revision;
  if (fromQuery) {
    if (typeof revision !== "string" || !/^[1-9]\d{0,15}$/.test(revision)) throw invalid("A positive integer revision is required.");
    revision = Number(revision);
  }
  if (!Number.isSafeInteger(revision) || revision < 1) throw invalid("A positive integer revision is required.");
  return { networkId: input.networkId.toLowerCase(), revision };
}

function checkJourney(input, fromQuery) {
  keysOnly(input, JOURNEY_KEYS);
  const result = { ...input };
  for (const key of NUMBER_KEYS) if (own(result, key)) {
    if (fromQuery) {
      if (!/^\d{1,3}$/.test(result[key])) throw invalid("Walking and transfer settings must be whole numbers.");
      result[key] = Number(result[key]);
    }
    if (!Number.isInteger(result[key])) throw invalid("Walking and transfer settings must be whole numbers.");
  }
  for (const key of BOOLEAN_KEYS) if (own(result, key)) {
    if (fromQuery) {
      if (!["true", "false"].includes(result[key])) throw invalid("Mode and scenario settings must be true or false.");
      result[key] = result[key] === "true";
    }
    if (typeof result[key] !== "boolean") throw invalid("Mode and scenario settings must be true or false.");
  }
  for (const key of JOURNEY_KEYS.filter((key) => !NUMBER_KEYS.includes(key) && !BOOLEAN_KEYS.includes(key))) {
    if (own(result, key) && (typeof result[key] !== "string" || result[key].length > 100)) throw invalid();
  }
  return result;
}

function checkQuote(input) {
  keysOnly(input, ["date", "ticket", "passenger", "segments"]);
  if (!Array.isArray(input.segments) || input.segments.length < 1 || input.segments.length > 21) throw invalid("A fare quote requires 1 to 21 path segments.");
  for (const segment of input.segments) {
    keysOnly(segment, ["lineId", "transferId", "tripId", "fromIndex", "toIndex", "direction"]);
    for (const key of ["lineId", "transferId", "tripId", "direction"]) if (own(segment, key) && (typeof segment[key] !== "string" || segment[key].length > 100)) throw invalid();
    for (const key of ["fromIndex", "toIndex"]) if (own(segment, key) && !Number.isInteger(segment[key])) throw invalid();
    if (own(segment, "lineId") && (own(segment, "transferId") || own(segment, "direction"))) throw invalid("A ride and a walking segment have different fields.");
    if (own(segment, "transferId") && ["lineId", "tripId", "fromIndex", "toIndex"].some((key) => own(segment, key))) throw invalid("A ride and a walking segment have different fields.");
  }
  for (const key of ["date", "ticket", "passenger"]) if (typeof input[key] !== "string" || input[key].length > 20) throw invalid();
  return input;
}

async function parseInput(request, url, route) {
  if (url.search.length > MAX_REQUEST_BYTES) throw invalid("The query exceeds the supported size.");
  const query = Object.create(null);
  for (const [key, value] of url.searchParams) {
    if (own(query, key)) throw invalid("Repeated query parameters are not supported.");
    query[key] = value;
  }
  if (request.method === "GET") {
    keysOnly(query, ["networkId", "revision", ...(route === "journeys" ? JOURNEY_KEYS : route === "stations" ? ["q"] : [])]);
    const selected = selector(query, true);
    if (route === "journeys") {
      const { networkId, revision, ...journey } = query;
      return { ...selected, journey: checkJourney(journey, true) };
    }
    if (route === "stations" && query.q?.length > 200) throw invalid("Station search accepts at most 200 characters.");
    return { ...selected, query: query.q ?? "" };
  }
  if (Object.keys(query).length) throw invalid("POST selectors and inputs belong in the JSON body.");
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "Use an application/json request body.");
  if (request.headers.has("content-encoding")) throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "Compressed request bodies are not supported.");
  let input;
  try { input = JSON.parse(await readLimitedText(request, MAX_REQUEST_BYTES)); }
  catch (error) { if (error instanceof ApiError) throw error; throw invalid("The request body must contain valid UTF-8 JSON."); }
  keysOnly(input, ["networkId", "revision", route === "journeys" ? "journey" : "quote"]);
  const selected = selector(input, false);
  return route === "journeys" ? { ...selected, journey: checkJourney(input.journey, false) } : { ...selected, quote: checkQuote(input.quote) };
}

function rateHeaders(headers, rateLimit, now) {
  if (!object(rateLimit) || !Number.isInteger(rateLimit.limit) || !Number.isInteger(rateLimit.remaining) || !Number.isFinite(Date.parse(rateLimit.resetAt))) return;
  headers.set("RateLimit-Limit", String(rateLimit.limit));
  headers.set("RateLimit-Remaining", String(Math.max(0, rateLimit.remaining)));
  headers.set("RateLimit-Reset", String(Math.max(0, Math.ceil((Date.parse(rateLimit.resetAt) - now) / 1000))));
}

function snapshotError(envelope) {
  const error = envelope?.error;
  if (!object(error)) return;
  const allowed = new Set(["UNAUTHORIZED", "FORBIDDEN", "NETWORK_NOT_FOUND", "INVALID_REQUEST", "DATASET_UNPUBLISHED", "DATASET_REVISION_MISMATCH", "DATASET_STALE", "RATE_LIMITED"]);
  if (!allowed.has(error.code) || ![400, 401, 403, 404, 409, 410, 429].includes(error.status) || typeof error.message !== "string" || error.message.length > 500) throw unavailable();
  throw new ApiError(error.status, error.code, error.message, { retryAfter: error.retryAfter, rateLimit: envelope.rateLimit });
}

function validateSnapshot(envelope, input, now) {
  snapshotError(envelope);
  if (!object(envelope) || envelope.networkId !== input.networkId || envelope.revision !== input.revision || !/^[0-9a-f]{64}$/.test(envelope.contentSha256 ?? "") || typeof envelope.networkName !== "string" || envelope.networkName.length > 500) throw unavailable();
  const published = Date.parse(envelope.publishedAt), expires = Date.parse(envelope.expiresAt);
  if (!Number.isFinite(published) || !Number.isFinite(expires) || expires <= published || expires - published > 30 * 86400000 || published > now + 60000) throw unavailable();
  if (expires <= now) throw new ApiError(409, "DATASET_STALE", "This publication has expired. Publish a reviewed revision before requesting new results.", { rateLimit: envelope.rateLimit });
  const rate = envelope.rateLimit;
  if (!object(rate) || !Number.isInteger(rate.limit) || rate.limit !== 60 || !Number.isInteger(rate.remaining) || rate.remaining < 0 || rate.remaining >= rate.limit || !Number.isFinite(Date.parse(rate.resetAt))) throw unavailable();
  if (!Journey.validateNetwork(envelope.network).valid) throw new ApiError(503, "DATASET_INVALID", "The published dataset failed API validation. No calculation was returned.");
}

export function createApiHandler({ repository, mode = "owner", allowedOrigins = [], basePath = "/v1", now = () => Date.now(), maxResponseBytes = MAX_RESPONSE_BYTES } = {}) {
  if (!["owner", "client"].includes(mode) || !repository) throw new TypeError("A repository and valid API authentication mode are required.");
  if (!basePath.startsWith("/") || basePath.endsWith("/")) throw new TypeError("Use an absolute base path without a trailing slash.");
  const origins = new Set(allowedOrigins);
  for (const origin of origins) {
    const parsed = new URL(origin);
    if (parsed.origin !== origin || !["https:", "http:"].includes(parsed.protocol) || (parsed.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname))) throw new TypeError("Allowed origins must be exact HTTPS origins or explicit loopback development origins.");
  }
  return async function handle(request) {
    const requestId = crypto.randomUUID();
    const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Pragma": "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Request-Id": requestId, "Vary": "Origin" });
    let allowance;
    try {
      const url = new URL(request.url);
      const origin = request.headers.get("origin");
      if (origin !== null) {
        if (mode === "client") throw new ApiError(403, "BROWSER_CREDENTIAL_FORBIDDEN", "Server credentials cannot be used from a browser. Use the signed-in user endpoint.");
        if (!origins.has(origin)) throw new ApiError(403, "ORIGIN_FORBIDDEN", "This browser origin is not allowed.");
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Access-Control-Expose-Headers", "X-Request-Id, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, Retry-After");
      }
      // The hosted gateway normally strips /functions/v1. Accept its full URL
      // too so local Fetch tests and direct Edge runtime invocation use one API.
      const pathname = url.pathname.startsWith("/functions/v1/") ? url.pathname.slice("/functions/v1".length) : url.pathname;
      const path = pathname.startsWith(basePath + "/") ? pathname.slice(basePath.length + 1) : "";
      if (!["health", ...Object.keys(ROUTES)].includes(path)) throw new ApiError(404, "NOT_FOUND", "This API endpoint does not exist.");
      const methods = path === "journeys" ? ["GET", "POST"] : path === "fares" ? ["POST"] : ["GET"];
      if (request.method === "OPTIONS") {
        if (mode !== "owner" || origin === null || !methods.includes(request.headers.get("access-control-request-method"))) throw new ApiError(403, "ORIGIN_FORBIDDEN", "This preflight request is not allowed.");
        const asked = (request.headers.get("access-control-request-headers") || "").toLowerCase().split(",").map((part) => part.trim()).filter(Boolean);
        if (asked.some((name) => !["authorization", "apikey", "content-type", "x-client-info"].includes(name))) throw new ApiError(403, "ORIGIN_FORBIDDEN", "This preflight request is not allowed.");
        headers.set("Access-Control-Allow-Methods", methods.join(", "));
        headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info");
        headers.set("Access-Control-Max-Age", "300");
        headers.set("Vary", "Origin, Access-Control-Request-Method, Access-Control-Request-Headers");
        return new Response(null, { status: 204, headers });
      }
      if (!methods.includes(request.method)) {
        headers.set("Allow", methods.join(", "));
        throw new ApiError(405, "METHOD_NOT_ALLOWED", "This method is not available for the endpoint.");
      }
      if (path === "health") {
        if (url.search) throw invalid("Health does not accept network or request parameters.");
        return new Response(JSON.stringify({ apiVersion: API_VERSION, service: "Transit Atlas", status: "available", backendChecked: false, networkIncluded: false, engineBuildSha256, requestId }), { headers });
      }
      const authorization = request.headers.get("authorization") || "";
      const match = /^Bearer ([^\s]+)$/i.exec(authorization);
      const token = match?.[1];
      const client = mode === "client" && token ? CLIENT_TOKEN.exec(token) : null;
      if (!token || authorization.length > 8192 || (mode === "owner" ? !JWT.test(token) : !client)) throw new ApiError(401, "UNAUTHORIZED", "A valid credential for this endpoint is required.");
      const input = await parseInput(request, url, path);
      let envelope;
      if (mode === "owner") envelope = await repository.loadOwner({ token, networkId: input.networkId, revision: input.revision, scope: ROUTES[path] });
      else {
        const digest = await crypto.subtle.digest("SHA-256", encoder.encode(token));
        const tokenHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
        envelope = await repository.loadClient({ clientId: client[1].toLowerCase(), tokenHash, networkId: input.networkId, revision: input.revision, scope: ROUTES[path] });
      }
      allowance = envelope?.rateLimit;
      const observedAt = now();
      validateSnapshot(envelope, input, observedAt);
      const { network, networkId, revision, contentSha256, publishedAt, expiresAt, networkName, rateLimit } = envelope;
      let result;
      if (path === "network") result = network;
      else if (path === "stations") {
        const query = input.query.toLowerCase();
        result = network.stations.filter((station) => !query || [station.id, station.name, station.ja].some((value) => typeof value === "string" && value.toLowerCase().includes(query)));
      } else {
        try { result = path === "journeys" ? Journey.plan(Engine, network, input.journey, { now: observedAt }) : Fares.quotePath(network, input.quote); }
        catch (error) {
          if (error instanceof TypeError || error instanceof RangeError) throw unavailable();
          throw new ApiError(400, "INVALID_REQUEST", error.message, { details: error.errors });
        }
      }
      const response = { apiVersion: API_VERSION, snapshot: { networkId, revision, contentSha256, publishedAt, expiresAt, networkName }, result, inputFreshness: Journey.inputFreshness(network, { now: observedAt }), rateLimit, engineBuildSha256, generatedAt: new Date(now()).toISOString(), requestId };
      rateHeaders(headers, rateLimit, now());
      return new Response(boundedJson(response, maxResponseBytes), { headers });
    } catch (error) {
      const safe = error instanceof ApiError ? error : unavailable();
      rateHeaders(headers, safe.rateLimit || allowance, now());
      if (safe.status === 401) headers.set("WWW-Authenticate", "Bearer");
      if (safe.status === 429 && Number.isFinite(safe.retryAfter)) headers.set("Retry-After", String(Math.max(1, Math.ceil(safe.retryAfter))));
      return new Response(JSON.stringify({ apiVersion: API_VERSION, error: { code: safe.code, status: safe.status, message: safe.message, ...(safe.details ? { details: safe.details } : {}) }, requestId }), { status: safe.status, headers });
    }
  };
}
