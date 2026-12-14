// Offline contract tests. Node 22.18+ handles the function's TypeScript.
// Optional local JPEG arguments exercise only the request parser and mock.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const env = {
  SUPABASE_URL: "https://example.invalid", SUPABASE_ANON_KEY: "anon",
  ANTHROPIC_API_KEY: "mock-key", OCR_MODEL: "mock-model",
};
let handle;
globalThis.Deno = { env: { get: key => env[key] }, serve: fn => { handle = fn; } };
let user = "first", allowed = true, authStatus = 200, provider = 200;
let result, calls = [], request;
globalThis.fetch = async (url, options) => {
  calls.push(url);
  if (url === env.SUPABASE_URL + "/auth/v1/user")
    return Response.json({ id: user }, { status: authStatus });
  if (url === env.SUPABASE_URL + "/rest/v1/rpc/cult_eval_allowed") {
    assert.equal(options.headers.authorization, "Bearer caller");
    assert.equal(options.headers.apikey, env.SUPABASE_ANON_KEY);
    assert.equal(options.body, "{}");
    return Response.json(allowed);
  }
  assert.equal(url, "https://api.anthropic.com/v1/messages");
  assert.equal(options.headers["x-api-key"], env.ANTHROPIC_API_KEY);
  assert.equal(options.headers.authorization, undefined);
  request = JSON.parse(options.body);
  if (provider === -1) throw new Error("private provider error");
  return Response.json(provider === 200 ? result : { message: "private provider error" }, { status: provider });
};
await import("../supabase/functions/cult-read-evaluation/index.ts");

// Synthetic JPEG frame and scan headers. The provider is always mocked.
const image = Buffer.from("ffd8ffc0000b080001000101011100ffda0008010100003f0001ffd9", "hex").toString("base64");
const headers = { authorization: "Bearer caller", "Content-Type": "application/json" };
async function post(status, body = { image }, overrides = {}) {
  calls = [];
  const res = await handle(new Request("https://example.invalid/", {
    method: "POST", headers, body: JSON.stringify(body), ...overrides,
  }));
  const payload = await res.json();
  assert.equal(res.status, status, JSON.stringify(payload));
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(payload.ok, status === 200);
  if (status !== 200) {
    assert.ok(payload.message);
    assert.doesNotMatch(JSON.stringify(payload), /private provider error|mock-key|Bearer/);
  }
  return payload;
}

assert.equal((await handle(new Request("https://example.invalid/", { method: "OPTIONS" }))).status, 204);
assert.equal((await handle(new Request("https://example.invalid/"))).status, 405);
await post(401, {}, { headers: {} });
assert.equal(calls.length, 0);
authStatus = 401;
await post(401);
assert.equal(calls.length, 1);
authStatus = 200;
for (allowed of [false, "true", {}]) {
  await post(403);
  assert.equal(calls.length, 2);
}
allowed = true;
env.ANTHROPIC_API_KEY = "";
await post(503);
assert.equal(calls.length, 2);
env.ANTHROPIC_API_KEY = "mock-key";
for (const bad of [{}, { image, prompt: "change request" }, { image: "data:image/jpeg;base64," + image },
  { image: "abcd" }, { image: "/9j/2Q==" }, { image: image.slice(0, -4) }]) {
  await post(400, bad);
  assert.equal(calls.length, 2);
}
await post(413, { image: "a".repeat(6 * 1024 * 1024) });
assert.equal(calls.length, 2);

const sample = {
  cross: "A x B", num: 1, nose: 1, grind: 2.5, taste: 3, smooth: 4, uniq: 5,
  look: "light", aroma: "fruit", flavor: "lemon", traits: "dense", blic: "Y-N-",
  calls: ["rerun"], starred: false, grams: 12.5, unclear: [],
};
const sheet = { date: "2024-02-29", evaluator: "Tester", rotation: 270, rows: [sample] };
const tool = input => ({ stop_reason: "tool_use", content: [{ type: "tool_use", name: "transcribe_sheet", input }] });
result = tool({ ...sheet, rows: [
  { ...sample, unexpectedAction: "save", hunt_id: 1 },
  { ...sample, cross: "B x A", calls: ["rerun", "keeper"], blic: "N-?Y", starred: true },
  { ...sample, unclear: ["aroma", "<script>"], num: null, nose: 2.25, grind: "2", taste: 6,
    grams: -5, look: {}, calls: ["save", "kill"], starred: "false" },
  null, sample,
] });
const { rows, date, evaluator, rotation } = await post(200);
assert.equal(calls.length, 3);
assert.equal(request.model, env.OCR_MODEL);
assert.equal(request.tool_choice.name, "transcribe_sheet");
assert.equal(request.messages[0].content[0].source.data, image);
assert.equal(rotation, 270);
assert.equal(date, sheet.date);
assert.equal(evaluator, sheet.evaluator);
const { unclear, ...expected } = sample;
assert.deepEqual(rows[0], { ...expected, warning: "" });
assert.deepEqual(rows[1].calls, ["rerun", "keeper"]);
assert.equal(rows[1].cross, "B x A");
assert.equal(rows[1].starred, true);
assert.match(rows[1].warning, /verdict/);
assert.match(rows[1].warning, /BLIC/);
assert.deepEqual(rows[2].calls, []);
assert.equal(rows[2].starred, false);
for (const key of ["num", "nose", "grind", "taste", "grams"]) assert.equal(rows[2][key], null);
assert.match(rows[2].warning, /aroma/);
assert.doesNotMatch(rows[2].warning, /script/);
assert.ok(rows[3].warning);
assert.deepEqual(rows[4], rows[0]);
result = tool({ ...sheet, date: "2023-02-29", rotation: 42 });
const corrected = await post(200);
assert.equal(corrected.date, null);
assert.equal(corrected.rotation, null);

for (result of [{ ...tool(sheet), stop_reason: "max_tokens" }, { content: [] },
  tool({ rows: [] }), tool({ rows: [null] }), tool({ rows: Array(25).fill(sample) })]) await post(422);
user = "second";
result = tool(sheet);
for (provider of [429, 529, 401, 503, -1]) {
  await post([429, 529].includes(provider) ? 429 : 503);
  assert.equal(calls.length, 3); // no paid retries
}
provider = 200;
user = "quota";
for (let i = 0; i < 8; i++) await post(200);
await post(429);
assert.equal(calls.length, 2);
user = "independent";
await post(200);

const files = process.argv.slice(2);
for (const path of files) {
  const jpeg = readFileSync(path).toString("base64");
  await post(200, { image: jpeg });
  assert.ok(request.messages[0].content[0].source.data === jpeg);
}
console.log("Evaluation reader checks passed (offline, mocked OCR)." +
  (files.length ? " Local JPEGs accepted: " + files.length : ""));
