#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Rewrites the "Connect to Social" stage of every brand account playbook from packages/shared/social-connect.js.
import fs from "node:fs";
import { SOCIAL_CONNECT_BOOKS, withSocialConnect } from "../packages/shared/social-connect.js";

for (const [id, network] of Object.entries(SOCIAL_CONNECT_BOOKS)) {
  const file = new URL(`../playbooks/${id}.json`, import.meta.url);
  fs.writeFileSync(file, `${JSON.stringify(withSocialConnect(JSON.parse(fs.readFileSync(file, "utf8")), network), null, 2)}\n`);
  console.log(`synced ${id}`);
}
