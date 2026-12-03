// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { ProjectSetupService } from "./project-setup.js";

const service = ({ project, defaults = { fields: {} }, pathAllowed = () => true }) => new ProjectSetupService({
  projects: { get: (id) => (id === "p" ? project : null) },
  featureStore: { get: () => defaults },
  pathAllowed,
});

test("dossiers de commande : emplacement des dossiers séparés du projet, sinon celui du serveur, et dépôts externes", () => {
  const own = service({ project: { setup: { fields: { location: "~/wt" }, externalRepositories: ["/srv/lib"] } }, defaults: { fields: { location: "/srv/all-wt" } } });
  assert.deepEqual(own.commandFolders("p"), [path.join(os.homedir(), "wt"), "/srv/lib"]);
  const server = service({ project: { setup: {} }, defaults: { fields: { location: "/srv/all-wt" } } });
  assert.deepEqual(server.commandFolders("p"), ["/srv/all-wt"]);
  assert.deepEqual(service({ project: {} }).commandFolders("p"), []);
  assert.deepEqual(service({ project: {} }).commandFolders("missing"), []);
});

test("dossiers de commande : un chemin hors des dossiers du propriétaire n'est jamais ouvert en écriture", () => {
  const member = service({
    project: { setup: { fields: { location: "/etc/wt" }, externalRepositories: ["/home/m/lib", "/root/x"] } },
    pathAllowed: (id, dir) => dir.startsWith("/home/m/"),
  });
  assert.deepEqual(member.commandFolders("p"), ["/home/m/lib"]);
});
