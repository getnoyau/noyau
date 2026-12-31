// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { appStoreJwt, cloudflareInventory, googleAssertion, verifyAccess } from "./playbook-verify.js";

const reply = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
const fake = (routes) => {
  const seen = [];
  const fetchImpl = async (url, init = {}) => {
    seen.push({ url, init });
    for (const [pattern, response] of routes) if (url.includes(pattern)) return typeof response === "function" ? response(url, init) : response;
    return reply(404, {});
  };
  return { fetchImpl, seen };
};

test("missing fields fail before any network call", async () => {
  const { fetchImpl, seen } = fake([]);
  const result = await verifyAccess({ verify: "cloudflare", fields: [{ name: "CF" }] }, {}, { fetchImpl });
  assert.equal(result.ok, false);
  assert.match(result.error, /Manquant : CF/);
  assert.equal(seen.length, 0);
});

test("cloudflare: active token passes, the token never appears in the result", async () => {
  const { fetchImpl, seen } = fake([["tokens/verify", reply(200, { result: { status: "active" } })]]);
  const result = await verifyAccess({ verify: "cloudflare", fields: [{ name: "CF" }] }, { CF: "secret-value-123" }, { fetchImpl });
  assert.deepEqual(result, { ok: true, label: "Jeton Cloudflare actif" });
  assert.equal(seen[0].init.headers.authorization, "Bearer secret-value-123");
  assert.doesNotMatch(JSON.stringify(result), /secret-value/);
});

test("http errors carry the provider message but no secret", async () => {
  const { fetchImpl } = fake([["api.github.com", reply(401, { message: "Bad credentials" })]]);
  const result = await verifyAccess({ verify: "github", fields: [{ name: "GH" }] }, { GH: "ghp_x" }, { fetchImpl });
  assert.equal(result.ok, false);
  assert.match(result.error, /GitHub : HTTP 401/);
});

test("appstore signs an ES256 JWT that verifies with the public key", async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const jwt = appStoreJwt({ keyId: "K1", issuerId: "I1", privateKey: pem }, 1_700_000_000_000);
  const [header, payload, signature] = jwt.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url")), { alg: "ES256", kid: "K1", typ: "JWT" });
  assert.equal(JSON.parse(Buffer.from(payload, "base64url")).aud, "appstoreconnect-v1");
  assert.ok(crypto.verify("sha256", Buffer.from(`${header}.${payload}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));
  const { fetchImpl, seen } = fake([["appstoreconnect", reply(200, { data: [{}] })]]);
  const item = { verify: "appstore", fields: [{ name: "P8", role: "key" }, { name: "KID", role: "keyId" }, { name: "ISS", role: "issuerId" }] };
  const result = await verifyAccess(item, { P8: Buffer.from(pem), KID: "K1", ISS: "I1" }, { fetchImpl });
  assert.equal(result.ok, true);
  assert.match(seen[0].init.headers.authorization, /^Bearer ey/);
  const broken = await verifyAccess(item, { P8: "not a key", KID: "K1", ISS: "I1" }, { fetchImpl });
  assert.equal(broken.error, "Unreadable .p8 key.");
});

test("appstore-iap: a 404 on a fake sandbox transaction means the In-App Purchase key is accepted", async () => {
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const item = { verify: "appstore-iap", fields: [{ name: "P8", role: "key" }, { name: "KID", role: "keyId" }, { name: "ISS", role: "issuerId", optional: true }, { name: "BID", role: "bundleId" }] };
  const values = { P8: Buffer.from(pem), KID: "K2", ISS: "I1", BID: "com.example.app" };
  const accepted = fake([["storekit-sandbox", reply(404, { errorCode: 4040010 })]]);
  const result = await verifyAccess(item, values, { fetchImpl: accepted.fetchImpl, now: () => 1_700_000_000_000 });
  assert.deepEqual(result, { ok: true, label: "App Store Server API · com.example.app" });
  assert.match(accepted.seen[0].url, /^https:\/\/api\.storekit-sandbox\.itunes\.apple\.com\/inApps\/v1\/transactions\//);
  const token = accepted.seen[0].init.headers.authorization.replace("Bearer ", "");
  assert.equal(JSON.parse(Buffer.from(token.split(".")[1], "base64url")).bid, "com.example.app");
  const refused = fake([["storekit-sandbox", reply(401, {})]]);
  const denied = await verifyAccess(item, values, { fetchImpl: refused.fetchImpl, now: () => 1_700_000_000_000 });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /App Store Server API : HTTP 401/);
  const noIssuer = await verifyAccess(item, { ...values, ISS: "" }, { fetchImpl: accepted.fetchImpl });
  assert.match(noIssuer.error, /Issuer ID/);
});

test("google service account exchanges a signed assertion", async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const account = { client_email: "bot@project.example", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) };
  const assertion = googleAssertion(account, "scope-a", 1_700_000_000_000);
  const [header, payload, signature] = assertion.split(".");
  assert.ok(crypto.verify("sha256", Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, "base64url")));
  const { fetchImpl, seen } = fake([["oauth2.googleapis.com/token", reply(200, { access_token: "at" })]]);
  const item = { verify: "google-sa", fields: [{ name: "SA", role: "json" }] };
  const result = await verifyAccess(item, { SA: JSON.stringify(account) }, { fetchImpl });
  assert.deepEqual(result, { ok: true, label: "Google · bot@project.example" });
  assert.match(seen[0].init.body, /grant_type=urn/);
  assert.equal((await verifyAccess(item, { SA: "{" }, { fetchImpl })).error, "JSON du compte de service illisible.");
});

test("shopify refuses a domain outside myshopify.com", async () => {
  const { fetchImpl, seen } = fake([]);
  const item = { verify: "shopify", fields: [{ name: "TOKEN" }, { name: "SHOP", role: "shop" }] };
  const result = await verifyAccess(item, { TOKEN: "t", SHOP: "https://evil.example/x" }, { fetchImpl });
  assert.equal(result.ok, false);
  assert.equal(seen.length, 0);
});

test("a hanging provider becomes a readable error", async () => {
  const fetchImpl = async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); };
  const result = await verifyAccess({ verify: "stripe", fields: [{ name: "SK" }] }, { SK: "sk" }, { fetchImpl });
  assert.equal(result.error, "The service did not respond in time.");
});

test("present only checks the declared fields", async () => {
  const item = { verify: "present", fields: [{ name: "A" }, { name: "B", optional: true }] };
  assert.equal((await verifyAccess(item, { A: "x" })).ok, true);
  assert.equal((await verifyAccess({ verify: "unknown", fields: [{ name: "A" }] }, { A: "x" })).formatOnly, true);
});

test("cloudflare inventory lists names only", async () => {
  const { fetchImpl } = fake([
    ["/zones", reply(200, { result: [{ name: "a.com" }] })],
    ["/accounts?", reply(200, { result: [{ id: "acc" }] })],
    ["/workers/scripts", reply(200, { result: [{ id: "relay" }] })],
    ["/d1/database", reply(200, { result: [{ name: "db" }] })],
  ]);
  assert.deepEqual(await cloudflareInventory("tok", { fetchImpl }), { zones: ["a.com"], workers: ["relay"], d1: ["db"] });
});

test("zernio: the key is tried on the API, and an error never quotes it", async () => {
  const item = { verify: "zernio", fields: [{ name: "ZERNIO_API_KEY" }] };
  const key = "zernio-key-to-hide";
  const answer = (status, body) => async (url, init) => { assert.equal(new URL(url).host, "api.zernio.com"); assert.equal(init.headers.authorization, `Bearer ${key}`); return { status, ok: status === 200, json: async () => body }; };
  assert.deepEqual(await verifyAccess(item, { ZERNIO_API_KEY: key }, { fetchImpl: answer(200, { data: [{}, {}] }) }), { ok: true, label: "Zernio · 2 profile(s)" });
  const refused = await verifyAccess(item, { ZERNIO_API_KEY: key }, { fetchImpl: answer(401, { error: `${key} is revoked` }) });
  assert.equal(refused.refused, true);
  assert.doesNotMatch(refused.error, /to-hide/);
  assert.equal((await verifyAccess(item, { ZERNIO_API_KEY: key }, { fetchImpl: answer(503, {}) })).refused, false);
});

test("youtube-key: only a key Google refuses is refused, not a used-up quota or a service that is down", async () => {
  const item = { verify: "youtube-key", fields: [{ name: "YOUTUBE_API_KEY" }] };
  const key = "AIza-key-to-hide";
  const check = (status, error) => verifyAccess(item, { YOUTUBE_API_KEY: key }, { fetchImpl: async (url, init) => { assert.equal(url, "https://www.googleapis.com/youtube/v3/i18nLanguages?part=id"); assert.equal(init.headers["x-goog-api-key"], key); return { status, ok: status === 200, json: async () => ({ error }) }; } });
  assert.equal((await check(200)).ok, true);
  const invalid = await check(400, { message: `API key not valid: ${key}`, errors: [{ reason: "badRequest" }], details: [{ reason: "API_KEY_INVALID" }] });
  assert.deepEqual([invalid.ok, invalid.refused], [false, true]);
  assert.doesNotMatch(invalid.error, /to-hide/);
  assert.equal((await check(403, { errors: [{ reason: "accessNotConfigured" }] })).refused, true);
  assert.equal((await check(403, { errors: [{ reason: "quotaExceeded" }] })).refused, false);
  assert.equal((await check(503)).refused, false);
});

test("instagram-token and facebook-token: a wrong, short-lived, incomplete or Page-less token is refused with its reason, a limit is not", async () => {
  const token = `EAA${"a1B2c3D4e5".repeat(8)}`;
  const instagram = `IGAA${"a1B2c3D4e5".repeat(8)}`;
  const check = (verify, answers, key = verify === "instagram-token" ? instagram : token) => verifyAccess({ verify, fields: [{ name: "T" }] }, { T: key }, { fetchImpl: async (url, init) => {
    assert.equal(init.headers.authorization, `Bearer ${key}`);
    const [status, body] = answers[new URL(url).pathname.split("/").pop()];
    return { status, ok: status === 200, json: async () => body };
  } });
  const no = (code) => [400, { error: { code, message: `bad ${token}` } }];
  assert.deepEqual(await check("instagram-token", { me: [200, { data: [{ user_id: "1", username: "atlas" }] }], content_publishing_limit: [200, { data: [] }] }), { ok: true, label: "Instagram · @atlas · figures and posts", publishes: true });
  assert.equal((await check("instagram-token", { me: [200, { user_id: "1", username: "atlas" }], content_publishing_limit: [503, {}] })).ok, true);
  for (const [code, refused] of [[190, true], [10, true], [4, false], [2, false]]) {
    for (const [verify, answers] of [["instagram-token", { me: no(code) }], ["facebook-token", { debug_token: no(code) }]]) {
      const result = await check(verify, answers);
      assert.deepEqual([result.ok, result.refused], [false, refused], `${verify} ${code}`);
      assert.ok(!result.error.includes(token));
    }
  }
  const scopes = ["pages_show_list", "pages_read_engagement", "read_insights"];
  const soon = Math.floor(Date.now() / 1000) + 3600;
  const facebook = (data, pages = [{ id: "1", name: "Atlas" }]) => check("facebook-token", { debug_token: [200, { data: { is_valid: true, expires_at: soon + 60 * 86_400, scopes, ...data } }], accounts: [200, { data: pages }] });
  const read = await facebook({});
  assert.deepEqual([read.ok, read.publishes, read.endsAt], [true, false, (soon + 60 * 86_400) * 1000]);
  assert.match(read.label, /^Facebook · Atlas · figures only · until \d{4}-\d{2}-\d{2}$/);
  assert.equal((await facebook({ expires_at: 0 })).label, "Facebook · Atlas · figures only · no end date");
  assert.equal((await facebook({ expires_at: 0 })).ok, true, "a token that never ends");
  assert.match((await facebook({ expires_at: soon })).error, /ends within two days/);
  assert.match((await facebook({ scopes: scopes.slice(0, 2) })).error, /lacks read_insights/);
  assert.match((await facebook({ is_valid: false })).error, /no longer valid/);
  assert.match((await facebook({}, [])).error, /no Facebook Page/);
  const posting = (granted, pages) => verifyAccess({ verify: "facebook-token", fields: [{ name: "T" }] }, { T: token }, { publish: true, fetchImpl: async (url) => ({ status: 200, ok: true, json: async () => (new URL(url).pathname.endsWith("/debug_token") ? { data: { is_valid: true, expires_at: 0, scopes: granted } } : { data: pages }) }) });
  const all = [...scopes, "pages_manage_posts"];
  assert.equal((await posting(all, [{ id: "1", name: "Atlas", tasks: ["CREATE_CONTENT"] }])).publishes, true);
  assert.match((await posting(scopes, [{ id: "1", name: "Atlas" }])).error, /cannot publish: tick pages_manage_posts/);
  assert.match((await posting(all, [{ id: "1", name: "Atlas", tasks: ["ANALYZE"] }])).error, /may not create content/);
  const some = await posting(all, [{ id: "1", name: "Atlas", tasks: ["CREATE_CONTENT"] }, { id: "2", name: "Shop", tasks: ["ANALYZE"] }, { id: "3", name: "Blog" }]);
  assert.deepEqual([some.publishes, some.notPostable], [true, ["Shop", "Blog"]]);
  assert.match(some.label, /figures, posts on Atlas only/);
  const unsaid = await posting(all, [{ id: "1", name: "Atlas" }]);
  assert.deepEqual([unsaid.ok, unsaid.refused], [false, false], "a Page without tasks is not known");
});

test("facebook-token: an empty Page list falls back on the Pages the token names", async () => {
  const token = `EAA${"a1B2c3D4e5".repeat(8)}`;
  const scopes = ["pages_show_list", "pages_read_engagement", "read_insights", "pages_manage_posts"];
  const asked = [];
  const check = (granular, pages = {}, publish = false) => {
    asked.length = 0;
    return verifyAccess({ verify: "facebook-token", fields: [{ name: "T" }] }, { T: token }, { publish, fetchImpl: async (url) => {
      const route = new URL(url).pathname.split("/").slice(2).join("/");
      asked.push(route);
      const [status, body] = route === "debug_token" ? [200, { data: { is_valid: true, expires_at: 0, scopes, granular_scopes: granular } }]
        : route === "me/accounts" ? [200, { data: [] }] : pages[route] || [400, { error: { code: 100, message: `no ${token}` } }];
      return { status, ok: status === 200, json: async () => body };
    } });
  };
  const read = (id, name, more = { access_token: "page-key-to-hide" }) => ({ [id]: [200, { id, name, ...more }] });
  const ticked = (...ids) => ["pages_show_list", "pages_read_engagement"].map((scope) => ({ scope, target_ids: ids }));
  const posts = (granular, ...ids) => [...granular, { scope: "pages_manage_posts", target_ids: ids }];

  const granted = await check(posts(ticked("11"), "11"), read("11", "Atlas"), true);
  assert.deepEqual(granted, { ok: true, label: "Facebook · Atlas · figures, posting not confirmed · no end date" }, "posting asked and not known: accepted, never yes");
  assert.deepEqual(asked, ["debug_token", "me/accounts", "11"]);

  const elsewhere = posts(ticked("11"), "12");
  assert.match((await check(elsewhere, read("11", "Atlas"), true)).error, /may not post on this Page/);
  const figures = await check(elsewhere, read("11", "Atlas"));
  assert.deepEqual([figures.publishes, figures.label], [false, "Facebook · Atlas · figures only · no end date"]);

  for (const granular of [ticked("11"), [...ticked("11"), { scope: "pages_manage_posts" }]]) {
    assert.deepEqual(await check(granular, read("11", "Atlas"), true), granted, "a right that names no Page is not known");
  }

  const locked = await check(ticked("11"), read("11", "Atlas", {}));
  assert.match(locked.error, /sees Atlas, but Facebook does not give it access/);
  assert.equal(locked.refused, true);

  for (const granular of [undefined, [{ scope: "pages_show_list" }], [{ scope: "instagram_basic", target_ids: ["99"] }, { scope: "business_management", target_ids: ["98"] }]]) {
    assert.match((await check(granular)).error, /no Facebook Page/);
    assert.deepEqual(asked, ["debug_token", "me/accounts"]);
  }

  assert.match((await check(ticked("12", "11"), read("11", "Atlas"))).label, /^Facebook · Atlas ·/, "one refused Page of two");
  assert.match((await check(ticked("11"), { 11: read("12", "Other")["12"] })).error, /no Facebook Page/, "another Page than the one asked");

  await check(ticked("me", "11/feed", "../11", "1?x=1", 13, "11"), read("11", "Atlas"));
  assert.deepEqual(asked, ["debug_token", "me/accounts", "11"]);
  await check(ticked(...Array.from({ length: 40 }, (_, index) => String(100 + index))));
  assert.equal(asked.length, 2 + 25);

  const busy = await check(ticked("11"), { 11: [400, { error: { code: 4, message: `limit ${token}` } }] });
  assert.deepEqual([busy.ok, busy.refused], [false, false]);
  assert.ok(!busy.error.includes(token));
  assert.match((await check(ticked("11"))).error, /no Facebook Page/);
  assert.ok(![granted, figures, locked].some((result) => JSON.stringify(result).includes("to-hide")), "the Page's key never leaves");
});

test("threads-token: its own host, a short-lived or wrong-account token refused, posting never taken for granted", async () => {
  const token = `THAA${"a1B2c3D4e5".repeat(8)}`;
  const now = Math.floor(Date.now() / 1000);
  const check = (data = {}, { account, publish, answers = {} } = {}) => verifyAccess({ verify: "threads-token", fields: [{ name: "T" }] }, { T: token }, { account, publish, fetchImpl: async (url, init) => {
    const { host, pathname } = new URL(url);
    assert.equal(host, "graph.threads.com");
    assert.equal(init.headers.authorization, `Bearer ${token}`);
    const route = pathname.split("/").pop();
    const [status, body] = answers[route] || [200, { me: { id: "1", username: "atlas" }, threads_insights: { data: [] }, debug_token: { data: { is_valid: true, expires_at: now + 60 * 86_400, scopes: ["threads_basic", "threads_manage_insights", "threads_content_publish"], ...data } } }[route]];
    return { status, ok: status === 200, json: async () => body };
  } });
  const good = await check({}, { account: "@Atlas", publish: true });
  assert.deepEqual([good.ok, good.publishes, good.endsAt], [true, undefined, (now + 60 * 86_400) * 1000]);
  assert.match(good.label, /^Threads · @atlas · figures, posting not confirmed · until /);
  assert.match((await check({ expires_at: now + 3600 })).error, /not the long-lived one/);
  assert.match((await check({}, { account: "other" })).error, /gives @atlas, not @other/);
  const figures = await check({ scopes: ["threads_basic", "threads_manage_insights"] });
  assert.deepEqual([figures.publishes, figures.label.includes("figures only")], [false, true]);
  assert.match((await check({ scopes: ["threads_basic"] }, { publish: true })).error, /cannot publish/);
  for (const route of ["me", "threads_insights", "debug_token"]) {
    const refused = await check({}, { answers: { [route]: [400, { error: { code: 190, message: `bad ${token}` } }] } });
    assert.deepEqual([refused.ok, refused.refused], [false, true], route);
    assert.ok(!refused.error.includes(token));
    assert.equal((await check({}, { answers: { [route]: [503, {}] } })).refused, false, route);
  }
});

test("linkedin-token: a token LinkedIn refuses or without the profile right is refused, a limit is not", async () => {
  const token = `AQX${"a1B2c3D4e5".repeat(8)}`;
  const check = (status, body) => verifyAccess({ verify: "linkedin-token", fields: [{ name: "T" }] }, { T: token }, { fetchImpl: async (url, init) => { assert.equal(url, "https://api.linkedin.com/v2/userinfo"); assert.equal(init.headers.authorization, `Bearer ${token}`); return { status, ok: status === 200, json: async () => body }; } });
  assert.deepEqual(await check(200, { sub: "782bbtaQ", name: "Atlas" }), { ok: true, label: "LinkedIn · Atlas" });
  for (const [status, refused] of [[401, true], [403, true], [429, false], [503, false]]) {
    const result = await check(status, { message: `bad ${token}` });
    assert.deepEqual([result.ok, result.refused], [false, refused], String(status));
    assert.ok(!result.error.includes(token));
  }
});

test("x-token: a right key without credits is kept and says so, a refused one is not, a limit is no refusal", async () => {
  const token = `AAAA${"a1B2c3D4%2F".repeat(9)}`;
  const check = (status, body = {}) => verifyAccess({ verify: "x-token", fields: [{ name: "T" }] }, { T: token }, { fetchImpl: async (url, init) => { assert.equal(url, "https://api.x.com/2/usage/credits"); assert.equal(init.headers.authorization, `Bearer ${token}`); return { status, ok: status === 200, json: async () => body }; } });
  assert.deepEqual(await check(200, { data: { total_balance: 12.5 } }), { ok: true, label: "X · $12.50 of credits" });
  for (const [status, body] of [[200, { data: { total_balance: 0, prepaid_balance: -1 } }], [402, {}]]) assert.deepEqual(await check(status, body), { ok: true, label: "X · no credits: reading needs prepaid credits" });
  for (const [status, refused] of [[401, true], [403, true], [429, false], [503, false]]) {
    const result = await check(status, { detail: `bad ${token}` });
    assert.deepEqual([result.ok, result.refused], [false, refused], String(status));
    assert.ok(!result.error.includes(token));
  }
});

test("a saved value that cannot be sent gives a plain sentence, never the technical error or the value", async () => {
  for (const value of ["Clé API créée – API et services", "abc\ndef-secret"]) {
    const result = await verifyAccess({ verify: "zernio", fields: [{ name: "ZERNIO_API_KEY" }] }, { ZERNIO_API_KEY: value }, {});
    assert.deepEqual([result.ok, result.refused], [false, true]);
    assert.match(result.error, /not a key/);
    assert.doesNotMatch(result.error, /ByteString|abc|Clé/);
  }
});

// Meta's answers for Unified login, as documented: a list of the shared accounts, then insights of one of them.
test("instagram-token: a key of Unified login is read on graph.facebook.com, for its accounts and the right to their figures", async () => {
  const token = `EAA${"a1B2c3D4e5".repeat(8)}`;
  const listed = [200, { data: [{ id: "178400001", username: "atlas.app" }, { id: "178400002", username: "atlas.shop" }], paging: {} }];
  const figures = [200, { data: [{ name: "reach", period: "day", total_value: { value: 800 } }] }];
  const no = (code, status = 400) => [status, { error: { code, message: `bad ${token}` } }];
  const check = async (accounts, insights = figures, key = token, account = "", { publish = false, limit = [400, { error: { code: 10 } }] } = {}) => {
    const asked = [];
    const result = await verifyAccess({ verify: "instagram-token", fields: [{ name: "T" }] }, { T: key }, { account, publish, fetchImpl: async (url) => {
      const { host, pathname } = new URL(url);
      asked.push(`${host}${pathname}`);
      const [status, body] = pathname.endsWith("/insights") ? insights : pathname.endsWith("/content_publishing_limit") ? limit : accounts;
      return { status, ok: status === 200, json: async () => body };
    } });
    assert.ok(!String(result.error).includes(token));
    return { ...result, asked };
  };
  const good = await check(listed);
  assert.deepEqual([good.ok, good.label], [true, "Instagram · @atlas.app, @atlas.shop · figures only"]);
  assert.deepEqual(good.asked, ["graph.facebook.com/v27.0/me/assigned_instagram_accounts", "graph.facebook.com/v27.0/178400001/insights", "graph.facebook.com/v27.0/178400001/content_publishing_limit"]);
  const recent = await check(listed, figures, `EAB${"a1B2c3D4e5".repeat(8)}`);
  assert.deepEqual([recent.ok, recent.asked], [true, good.asked], "the other prefix of Meta goes to the same place");
  const second = await check(listed, figures, token, "@Atlas.Shop");
  assert.deepEqual([second.label, second.asked[1]], ["Instagram · @atlas.shop, @atlas.app · figures only", "graph.facebook.com/v27.0/178400002/insights"], "the confirmed account is the one read");
  const absent = await check(listed, figures, token, "perso");
  assert.deepEqual([absent.ok, absent.refused, absent.asked.length], [false, true, 1]);
  assert.match(absent.error, /does not give @perso: it gives @atlas\.app, @atlas\.shop/);
  const warned = [];
  const { warn } = console;
  console.warn = (line) => warned.push(line);
  try { await check(no(100)); } finally { console.warn = warn; }
  assert.deepEqual(warned, ["[access] Instagram account list refused: HTTP 400, code 100, subcode 0"]);
  assert.match((await check(no(10, 403))).error, /lacks instagram_basic/);
  assert.match((await check(listed, no(10, 403))).error, /lacks instagram_manage_insights/);
  for (const answer of [no(100), [200, { data: [] }]]) assert.deepEqual([(await check(answer)).refused, /gives no Instagram account/.test((await check(answer)).error)], [true, true]);
  assert.equal((await check(no(190, 401))).refused, true);
  assert.equal((await check(no(4))).refused, false);
  const posts = async (limit) => check(listed, figures, token, "", { publish: true, limit });
  assert.deepEqual([(await posts([200, { data: [{ quota_usage: 0 }] }])).publishes, (await posts([200, { data: [] }])).label.endsWith("figures and posts")], [true, true]);
  for (const answer of [no(10, 403), no(200, 403)]) {
    const result = await posts(answer);
    assert.deepEqual([result.ok, result.refused], [false, true]);
    assert.match(result.error, /cannot publish: add instagram_content_publish/);
  }
  for (const answer of [no(4), [503, {}]]) {
    const result = await posts(answer);
    assert.deepEqual([result.ok, result.refused], [false, false], "an unread right is never taken as missing");
    assert.match(result.error, /Could not confirm/);
  }
  assert.equal((await check(listed, figures, token, "", { limit: [503, {}] })).publishes, undefined);
  const own = [];
  const missing = await verifyAccess({ verify: "instagram-token", fields: [{ name: "T" }] }, { T: `IGAA${"a1B2c3D4e5".repeat(8)}` }, { publish: true, fetchImpl: async (url) => {
    const { host, pathname } = new URL(url);
    own.push(`${host}${pathname}`);
    const isMe = pathname.endsWith("/me");
    return { status: isMe ? 200 : 403, ok: isMe, json: async () => (isMe ? { user_id: "7", username: "atlas" } : { error: { code: 10 } }) };
  } });
  assert.deepEqual(own, ["graph.instagram.com/v27.0/me", "graph.instagram.com/v27.0/7/content_publishing_limit"]);
  assert.match(missing.error, /instagram_business_content_publish/);
  const old = await check(no(190, 401), figures, `IGAA${"a1B2c3D4e5".repeat(8)}`);
  assert.deepEqual(old.asked, ["graph.instagram.com/v27.0/me"], "an Instagram Login key never goes to the other host");
});
