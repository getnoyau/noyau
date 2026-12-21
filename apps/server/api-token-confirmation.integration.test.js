// SPDX-License-Identifier: AGPL-3.0-only
// An API token outlives the session that makes it: making one asks for the password, and a new password ends them all.
import assert from "node:assert/strict";
import test from "node:test";
import { hasTmux, request, startServer } from "./test-support/real-server.js";

const PASSWORD = "motdepasse-test-1";
const NEXT_PASSWORD = "motdepasse-test-2";

test("API tokens need the password to be created and end with it", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const { port, alex, anyone } = await startServer(t);
  const signIn = async (password) => anyone((await request(port, "", "POST", "/api/auth", { json: { profileId: "sam", password } })).data.token);
  const create = (caller, proof) => caller("POST", "/api/auth/api-tokens", { json: { name: "script", scope: "full", ...proof } });
  const works = async (token) => (await anyone(token)("GET", "/api/sessions")).status === 200;
  const pairExtension = async (caller) => {
    const { data } = await caller("POST", "/api/extension/pairing-codes", { json: {} });
    return (await request(port, "", "POST", "/api/extension/pair", { json: { code: data.code } })).data.token;
  };
  const sam = await signIn(PASSWORD);

  await t.test("a session alone is not enough", async () => {
    const refused = await create(sam);
    assert.equal(refused.status, 401, JSON.stringify(refused.data));
    assert.equal((await create(sam, { password: "wrong" })).status, 401);
    const { data } = await sam("GET", "/api/auth/api-tokens");
    assert.deepEqual([data.tokens, data.confirm], [[], { password: true, passkeys: 0 }]);
    assert.equal((await create(sam, { password: PASSWORD })).status, 201);
    assert.equal((await create(alex)).status, 201, "the machine key of scripts/noyau-api-token.mjs has no password to give");
  });

  await t.test("a password change revokes tokens, paired extensions and unused pairing codes", async () => {
    const token = (await create(sam, { password: PASSWORD })).data.token;
    const extension = await pairExtension(sam);
    const { data: unused } = await sam("POST", "/api/extension/pairing-codes", { json: {} });
    assert.deepEqual([await works(token), await works(extension)], [true, true]);
    const changed = await sam("POST", "/api/profiles/sam/password", { json: { password: NEXT_PASSWORD, currentPassword: PASSWORD } });
    assert.equal(changed.status, 200, JSON.stringify(changed.data));
    assert.deepEqual([await works(token), await works(extension)], [false, false]);
    assert.equal((await request(port, "", "POST", "/api/extension/pair", { json: { code: unused.code } })).status, 401);
    assert.equal((await alex("GET", "/api/auth/api-tokens")).data.tokens.length, 1, "other accounts keep theirs");
  });

  await t.test("a sign-out forced by the administrator revokes them too", async () => {
    const token = (await create(await signIn(NEXT_PASSWORD), { password: NEXT_PASSWORD })).data.token;
    assert.equal(await works(token), true);
    assert.equal((await alex("POST", "/api/admin/users/sam/sign-out", { json: {} })).status, 200);
    assert.equal(await works(token), false);
  });
});
