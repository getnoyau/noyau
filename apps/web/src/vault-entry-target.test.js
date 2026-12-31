// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { peekProjectSection, takeProjectSection } from "./mobile/project-section.js";
import { runTarget } from "./playbook-links.js";
import { openVaultFrom, takeVaultEntry } from "./vault-entry-target.js";

const target = (address) => { const params = new URL(address, "https://noyau.test").searchParams; return { view: params.get("view"), ...runTarget(params) }; };
const entries = [{ id: "e1" }, { id: "e2" }, { id: "e3", isUnreadable: true }];

test("a notification opens one entry of one project's vault, once", () => {
  assert.equal(openVaultFrom(target("/?view=projects&project=atlas&tab=vault&entry=e2")), true);
  assert.deepEqual(peekProjectSection(), { projectId: "atlas", section: "vault" });
  assert.equal(takeVaultEntry("other", entries), null);
  assert.equal(takeVaultEntry("atlas", []), null, "still locked: it waits");
  assert.equal(takeVaultEntry("atlas", entries).id, "e2");
  assert.equal(takeVaultEntry("atlas", entries), null);
  takeProjectSection();
  for (const address of ["/?view=projects&project=atlas", "/?view=projects&tab=vault&entry=e2", "/?view=map&project=atlas&tab=vault&entry=e2", "/?view=projects&project=atlas&tab=files"]) assert.equal(openVaultFrom(target(address)), false, address);
  assert.equal(peekProjectSection(), null);
  for (const entry of ["gone", "e3"]) { openVaultFrom({ view: "projects", project: "atlas", tab: "vault", entry }); assert.equal(takeVaultEntry("atlas", entries), null, entry); }
});
