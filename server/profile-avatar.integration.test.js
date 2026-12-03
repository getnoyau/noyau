// SPDX-License-Identifier: AGPL-3.0-only
// Profile photos: each account changes its own, an admin may change another's, everyone signed in sees them (fictitious profiles only).
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { ATLAS, hasTmux, startServer } from "./test-support/real-server.js";

const png = () => sharp({ create: { width: 300, height: 200, channels: 3, background: { r: 200, g: 80, b: 60 } } }).png().toBuffer();

test("profile photo upload, access control and removal with the account", { skip: !hasTmux && "tmux missing", timeout: 180_000 }, async (t) => {
  const { alex, sam, kim, data, anyone } = await startServer(t);
  const guest = anyone("");
  const upload = async (caller, id, content, name = "photo.png") => caller("POST", `/api/profiles/${id}/avatar`, { form: { avatar: { name, content } } });

  const own = await upload(sam, "sam", await png());
  assert.equal(own.status, 200, JSON.stringify(own.data));
  assert.match(own.data.avatarUrl, /^\/api\/profiles\/sam\/avatar\?s=128&v=/);
  await fs.access(path.join(data, "avatars", "sam", "avatar.webp"));

  // Another signed-in account sees it, as it sees the name; the versioned URL is cached for good.
  const seen = await kim("GET", own.data.avatarUrl);
  assert.equal(seen.status, 200);
  assert.equal(seen.headers["content-type"], "image/webp");
  assert.match(seen.headers["cache-control"], /immutable/);
  const listed = (await kim("GET", "/api/profiles")).data.profiles.find((profile) => profile.id === "sam");
  assert.equal(listed.avatarUrl, own.data.avatarUrl);
  assert.equal(listed.avatarVersion, undefined);

  // Before sign-in, only the opt-in login picker shows it.
  assert.equal((await guest("GET", own.data.avatarUrl)).status, 401);
  assert.equal((await guest("GET", "/api/auth/profiles/sam/avatar")).status, 404);
  assert.equal((await alex("PUT", "/api/admin/settings", { json: { picker: true } })).status, 200);
  const picked = (await guest("GET", "/api/auth/profiles")).data.profiles.find((profile) => profile.id === "sam");
  assert.match(picked.avatarUrl, /^\/api\/auth\/profiles\/sam\/avatar\?s=128&v=/);
  assert.equal((await guest("GET", picked.avatarUrl)).status, 200);
  assert.equal((await guest("GET", "/api/auth/profiles/alex/avatar")).status, 404);

  // Nobody else but an admin changes it; SVG is refused; a PATCH cannot forge the version.
  assert.equal((await upload(kim, "sam", await png())).status, 403);
  assert.equal((await kim("DELETE", "/api/profiles/sam/avatar")).status, 403);
  const svg = await upload(kim, "kim", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), "x.svg");
  assert.equal(svg.status, 415);
  await sam("PATCH", "/api/profiles/sam", { json: { avatarVersion: "forged" } });
  assert.equal((await sam("GET", "/api/profiles")).data.profiles.find((profile) => profile.id === "sam").avatarUrl, own.data.avatarUrl);
  assert.equal((await kim("GET", "/api/profiles/kim/avatar?s=64")).status, 404);

  // A comment by a person carries its account id, so the photo shows next to it.
  const task = (await alex("POST", "/api/todos", { json: { text: "Atlas photo", projectId: ATLAS } })).data.todo;
  assert.equal((await sam("POST", `/api/todos/${task.id}/comments`, { json: { text: "Looks good" } })).status, 201);
  const comment = (await sam("GET", "/api/todos")).data.todos.find((item) => item.id === task.id).comments.at(-1);
  assert.equal(comment.authorId, "sam");

  // An admin removes someone else's photo.
  assert.equal((await upload(alex, "kim", await png())).status, 200);
  const removed = await alex("DELETE", "/api/profiles/kim/avatar");
  assert.equal(removed.status, 200);
  assert.equal(removed.data.profile.avatarUrl, null);
  await assert.rejects(fs.access(path.join(data, "avatars", "kim")));

  // Deleting one's account deletes the photo and its thumbnails.
  const gone = await sam("DELETE", "/api/auth/account", { json: { password: "motdepasse-test-1" } });
  assert.equal(gone.status, 200, JSON.stringify(gone.data));
  await assert.rejects(fs.access(path.join(data, "avatars", "sam")));
});
