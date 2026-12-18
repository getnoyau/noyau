// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Native CLI commands, offered in the conversation-mode input (sent as is to the terminal).
const CLAUDE = [
  ["/btw", "question", "Quick side question, without interrupting or cluttering the current work"],
  ["/compact", "instruction", "Summarize the conversation to free up context"],
  ["/clear", "", "Start a fresh conversation (current context is dropped)"],
  ["/context", "", "Show context usage"],
  ["/model", "model", "Switch model (opus, sonnet, haiku…)"],
  ["/usage", "", "Show account usage limits"],
  ["/cost", "", "Show session cost and duration"],
  ["/status", "", "Show version, model, account and connections"],
  ["/memory", "", "Open CLAUDE.md memory files"],
  ["/resume", "", "Resume a previous conversation"],
  ["/rewind", "", "Rewind the conversation or code to an earlier point"],
  ["/review", "", "Request a review of changed code"],
  ["/init", "", "Create a CLAUDE.md describing the project"],
  ["/agents", "", "Manage subagents"],
  ["/mcp", "", "Manage MCP servers"],
  ["/permissions", "", "View or change tool permissions"],
  ["/config", "", "Open CLI settings"],
  ["/export", "", "Export the conversation"],
  ["/doctor", "", "Check the CLI installation"],
  ["/help", "", "List all available commands"],
  ["/exit", "", "Quit the CLI (Noyau can relaunch it)"],
];
const CODEX = [
  ["/model", "", "Switch model and reasoning level"],
  ["/compact", "", "Summarize the conversation to free up context"],
  ["/new", "", "Start a fresh conversation"],
  ["/status", "", "Show model, limits and configuration"],
  ["/approvals", "", "Change what Codex may do without asking"],
  ["/review", "", "Request a review of the changes"],
  ["/diff", "", "Show current git changes"],
  ["/init", "", "Create an AGENTS.md describing the project"],
  ["/mcp", "", "List MCP tools"],
  ["/mention", "file", "Attach a file to the conversation"],
  ["/quit", "", "Quit the CLI (Noyau can relaunch it)"],
];
// Taken from the "/" menu of Antigravity CLI 1.5 (installed skills do not appear there).
const ANTIGRAVITY = [
  ["/btw", "question", "Ask a quick side question without interrupting the current work"],
  ["/compact", "", "Summarize the conversation to free up context"],
  ["/clear", "", "Start a fresh conversation"],
  ["/context", "", "Show context usage"],
  ["/model", "model", "Switch models or send one message to another model"],
  ["/effort", "", "Change the reasoning level"],
  ["/usage", "", "Show model quotas"],
  ["/credits", "", "Show remaining credits"],
  ["/plan", "task", "Plan carefully before acting"],
  ["/goal", "goal", "Work until the goal is reached"],
  ["/grill-me", "", "Ask questions to agree on a plan"],
  ["/learn", "", "Derive reusable rules from recent successes and corrections"],
  ["/diff", "", "Show current changes turn by turn"],
  ["/codesearch", "query", "Search the project code"],
  ["/open", "file", "Open a file or list changed files"],
  ["/artifact", "", "Show and review artifacts"],
  ["/copy", "", "Copy the last response"],
  ["/rewind", "", "Return to a previous message"],
  ["/fork", "", "Branch the conversation from this point"],
  ["/resume", "", "Resume a previous conversation"],
  ["/rename", "name", "Rename the conversation"],
  ["/browser", "task", "Start a browser agent"],
  ["/boost", "task", "Start the Boost multi-agent orchestrator"],
  ["/teamwork", "task", "Assign a large project to a team of agents"],
  ["/swarm", "task", "Run multiple agents on one task in parallel (uses more quota)"],
  ["/schedule", "instruction", "Run an instruction at regular intervals or at a set time"],
  ["/tasks", "", "Show background tasks"],
  ["/agents", "", "List custom agents"],
  ["/skills", "", "List available skills"],
  ["/mcp", "", "Manage MCP servers"],
  ["/plugin", "", "Manage extensions"],
  ["/hooks", "", "Manage hooks"],
  ["/permissions", "", "Manage tool permissions"],
  ["/add-dir", "folder", "Add a folder to the workspace"],
  ["/projects", "", "Create and edit projects"],
  ["/thinking", "", "Show or hide full reasoning"],
  ["/config", "", "Open CLI settings"],
  ["/changelog", "", "Show what's new"],
  ["/feedback", "", "Send feedback about the agent"],
  ["/help", "", "List all available commands"],
  ["/exit", "", "Quit the CLI (Noyau can relaunch it)"],
];
const LISTS = { claude: CLAUDE, "claude-design": CLAUDE, codex: CODEX, antigravity: ANTIGRAVITY };

function slashCommands(assistant) {
  return (LISTS[assistant] || []).map(([name, args, description]) => ({ name, args, description }));
}

// Menu open while the message is "/word" without a space: the command is not chosen yet.
export function slashSuggestions(assistant, draft) {
  const match = /^\/([\w-]*)$/.exec(String(draft || ""));
  if (!match) return [];
  const query = match[1].toLowerCase();
  const list = slashCommands(assistant);
  return [...list.filter((item) => item.name.slice(1).startsWith(query)), ...list.filter((item) => !item.name.slice(1).startsWith(query) && item.name.includes(query))];
}

export function hasSlashCommand(assistant, name) {
  return (LISTS[assistant] || []).some(([command]) => command === name);
}

export function isSlashCommand(text) {
  return /^\/[\w-]+(?:\s|$)/.test(String(text || "").trim()) && !String(text).trim().includes("\n");
}
