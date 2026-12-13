// Preloaded with `node --import` by selftest.mjs: replaces fetch() for the registry lookups of guard.mjs.
// MOCK_REGISTRY is JSON: {"status": 200, "doc": {...}} or {"error": "message"} (a network failure).
const spec = JSON.parse(process.env.MOCK_REGISTRY ?? '{"error":"MOCK_REGISTRY not set"}');
globalThis.fetch = async (url) => {
  if (spec.error) throw new TypeError("fetch failed", { cause: new Error(spec.error) });
  const body = JSON.stringify(spec.doc ?? {});
  return new Response(body, { status: spec.status ?? 200, headers: { "content-type": "application/json" } });
};
