// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { agentEnvironment, disallowedServerEnv, scrubServerEnvCommands, tmuxClientEnv } from "./agent-env.js";

const NOYAU_ENV = {
  PATH: "/usr/bin", HOME: "/home/lea", USER: "lea", LANG: "fr_FR.UTF-8", LC_TIME: "fr_FR.UTF-8", TERM: "xterm",
  NOYAU_TOKEN: "secret-token", NOYAU_TLS_KEY: "/home/lea/.noyau/key.pem", NOYAU_ENABLE_BANKING_PRIVATE_KEY: "pem", NOYAU_TODO_FILE: "/x",
  NODE_OPTIONS: "--require /tmp/x.js", LD_PRELOAD: "/tmp/x.so", npm_config_token: "npm-secret", GITLAB_TOKEN: "glpat-x",
  ANTHROPIC_API_KEY: "sk-ant", DISPLAY: ":0", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus", XDG_RUNTIME_DIR: "/run/user/1000",
};

test("agents only inherit the allowlist: Noyau's own variables and unknown secrets stay out", () => {
  const env = agentEnvironment(NOYAU_ENV);
  for (const name of ["PATH", "HOME", "USER", "LANG", "LC_TIME", "TERM", "ANTHROPIC_API_KEY", "DISPLAY", "DBUS_SESSION_BUS_ADDRESS"]) assert.equal(env[name], NOYAU_ENV[name], name);
  for (const name of ["NOYAU_TOKEN", "NOYAU_TLS_KEY", "NOYAU_ENABLE_BANKING_PRIVATE_KEY", "NOYAU_TODO_FILE", "NODE_OPTIONS", "LD_PRELOAD", "npm_config_token", "GITLAB_TOKEN"]) assert.equal(env[name], undefined, name);
  assert.deepEqual(tmuxClientEnv(NOYAU_ENV), env);
});

test("an isolated agent user does not get the Noyau user's desktop session", () => {
  const env = agentEnvironment(NOYAU_ENV, { isolated: true });
  assert.equal(env.DISPLAY, undefined);
  assert.equal(env.DBUS_SESSION_BUS_ADDRESS, undefined);
  assert.equal(env.XDG_RUNTIME_DIR, undefined);
  assert.equal(env.PATH, "/usr/bin");
});

test("NOYAU_AGENT_ENV_PASSTHROUGH adds names, but never Noyau's own or loader variables", () => {
  const env = agentEnvironment({ ...NOYAU_ENV, NOYAU_AGENT_ENV_PASSTHROUGH: "GITLAB_TOKEN, NOYAU_TOKEN LD_PRELOAD NODE_OPTIONS bad-name" });
  assert.equal(env.GITLAB_TOKEN, "glpat-x");
  assert.equal(env.NOYAU_TOKEN, undefined);
  assert.equal(env.LD_PRELOAD, undefined);
  assert.equal(env.NODE_OPTIONS, undefined);
});

test("a running tmux server is scrubbed by name, values never echoed", () => {
  const output = ["PATH=/usr/bin", "NOYAU_TOKEN=secret-token", "-DISPLAY", "LC_ALL=C", "GITLAB_TOKEN=glpat-x", "NOYAU_TOKEN=dup", ""].join("\n");
  assert.deepEqual(disallowedServerEnv(output), ["NOYAU_TOKEN", "GITLAB_TOKEN", "NOYAU_TOKEN"]);
  const commands = scrubServerEnvCommands(output);
  assert.deepEqual(commands, [["set-environment", "-g", "-u", "NOYAU_TOKEN"], ["set-environment", "-g", "-u", "GITLAB_TOKEN"]]);
  assert.ok(!JSON.stringify(commands).includes("secret-token"));
  assert.deepEqual(scrubServerEnvCommands("DISPLAY=:0", { isolated: true }), [["set-environment", "-g", "-u", "DISPLAY"]]);
});
