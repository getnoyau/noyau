// SPDX-License-Identifier: AGPL-3.0-only
// What an agent's environment may hold. tmux sessions used to inherit the whole Noyau process environment (access token,
// TLS key path, banking and push keys...): agents and the tmux server now only ever see this allowlist, plus what
// Noyau sets per session (NOYAU_SESSION_ID, its agent token, account directories).
import { CLAUDE_ACCOUNT_PROVIDER_ENV } from "./claude-account-env.js";
import { ENGINE_REGISTRY } from "./engine-registry.js";

const BASE = [
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LANGUAGE", "TZ", "TERM", "COLORTERM", "TMPDIR", "TMUX_TMPDIR",
  "EDITOR", "VISUAL", "PAGER", "HOSTNAME",
  // Proxies and trust stores the CLIs need to reach their providers.
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "no_proxy", "all_proxy",
  "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE", "GIT_SSL_CAINFO",
  // Toolchains installed under a HOME.
  "NVM_DIR", "NVM_BIN", "NVM_INC", "JAVA_HOME", "ANDROID_HOME", "ANDROID_SDK_ROOT", "GOPATH", "GOROOT", "CARGO_HOME", "RUSTUP_HOME",
  "PNPM_HOME", "BUN_INSTALL", "DENO_INSTALL", "PYENV_ROOT", "VOLTA_HOME",
  // Engine account folders: chosen by the user, read by the CLIs.
  "CODEX_HOME", "CLAUDE_CONFIG_DIR",
];
// The desktop session of the Noyau user: Claude in Chrome, notifications. Meaningless (and unreachable) for another Unix user.
const SAME_USER_ONLY = [
  "DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "XDG_SESSION_TYPE", "XDG_CURRENT_DESKTOP",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_DATA_DIRS", "XDG_CONFIG_DIRS", "SSH_AUTH_SOCK",
];
// Provider keys the user put in Noyau's environment for the agents themselves: they are the agents' credentials, not Noyau's.
const ENGINE_KEYS = [
  ...CLAUDE_ACCOUNT_PROVIDER_ENV, "OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY",
  "GOOGLE_CLOUD_PROJECT", "GOOGLE_CLOUD_LOCATION", "GOOGLE_GENAI_USE_VERTEXAI", "AWS_REGION", "AWS_PROFILE", "CLOUD_ML_REGION",
  "ANTHROPIC_MODEL", "ANTHROPIC_SMALL_FAST_MODEL",
  ...ENGINE_REGISTRY.flatMap((engine) => engine.login?.env || []),
];
const LOCALE = /^LC_[A-Z_]+$/;
// Never handed over, even when named in NOYAU_AGENT_ENV_PASSTHROUGH: Noyau's own settings and secrets.
const NEVER = /^(NOYAU_|npm_config_|NODE_OPTIONS$|LD_|DYLD_)/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

/**
 * Names an agent may inherit. `isolated`: agents run as another Unix user, so the Noyau user's desktop session stays out.
 * `engineKeys: false`: the command is a project's own, not an engine.
 */
function agentEnvNames({ isolated = false, extra = "", engineKeys = true } = {}) {
  const names = new Set([...BASE, ...(engineKeys ? ENGINE_KEYS : []), ...(isolated ? [] : SAME_USER_ONLY)]);
  for (const name of String(extra || "").split(/[\s,]+/)) if (NAME.test(name) && !NEVER.test(name)) names.add(name);
  return names;
}

function agentEnvAllowed(name, options = {}) {
  return NAME.test(name) && !NEVER.test(name) && (LOCALE.test(name) || (options.names || agentEnvNames(options)).has(name));
}

/** The allowlisted part of `source`. Extra names come from NOYAU_AGENT_ENV_PASSTHROUGH (comma or space separated). */
export function agentEnvironment(source = process.env, { isolated = false, extra = source.NOYAU_AGENT_ENV_PASSTHROUGH, engineKeys = true } = {}) {
  const names = agentEnvNames({ isolated, extra, engineKeys });
  const env = {};
  for (const [key, value] of Object.entries(source)) if (value !== undefined && agentEnvAllowed(key, { names })) env[key] = String(value);
  return env;
}

/**
 * Environment of a tmux client process. A server started by it copies this as its global environment, and new-session copies
 * update-environment variables from it: so neither may come from Noyau's full environment.
 */
export function tmuxClientEnv(source = process.env, options = {}) {
  return agentEnvironment(source, options);
}

/** Global variables of a running tmux server that are not allowed (names only: values are never read back). */
export function disallowedServerEnv(showEnvironmentOutput, options = {}) {
  const names = agentEnvNames(options);
  return String(showEnvironmentOutput || "").split("\n")
    .map((line) => line.replace(/^-/, "").split("=")[0].trim())
    .filter((name) => name && NAME.test(name) && !agentEnvAllowed(name, { names }));
}

/** tmux commands that drop those variables from the server's global environment (a server started before the allowlist). */
export function scrubServerEnvCommands(showEnvironmentOutput, options = {}) {
  return [...new Set(disallowedServerEnv(showEnvironmentOutput, options))].map((name) => ["set-environment", "-g", "-u", name]);
}
