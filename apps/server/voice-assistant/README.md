# Voice assistant: interfaces

The fast table (`apps/server/voice-intents.js`) handles exact commands. Everything it does not understand, when the request is addressed to Noyau, goes to `loop.js`: a model that calls tools one JSON message at a time and ends with `answer`. Spec: `~/refs/specs/voice-assistant/SPEC.md`, evaluation set `EVAL.md`.

**Add a feature by adding files, not by editing shared ones.** A tool group, a data source, a proposal kind and a plugin declaration each live in their own file and are found by the registry.

```
apps/server/voice-assistant/
  loop.js            the loop, prompt, answer (core, owned by the voice-assistant core)
  registry.js        discovery of tools/ and sources/ by file
  shapes.js          outcome / answer / proposal shapes
  _helpers.js        pick(name, list), isoDate, dayOf, clip (underscore = not discovered)
  tools/<group>.js   tools the model can call
  sources/<name>.js  reads of the person's own data
apps/web/src/app/voice-proposals/<kind>.js   what a confirmation card shows and does
```

Never edit: `loop.js`, `registry.js`, `shapes.js`, `apps/server/index.js` (the `deps` bag already carries the services), `voice-service.js`. Need something they do not offer? Ask the core owner.

## Tool group: `tools/<group>.js`
```js
export const tools = [{
  name: "automations_list",                       // snake_case, unique, not "answer"
  description: "What the model reads to decide when to call it (one or two sentences).",
  args: { from: "YYYY-MM-DD", to: "YYYY-MM-DD" },  // name -> short type or description, shown to the model
  async run(args, ctx) { return { result: { ... }, action?: {...}, propose?: {...} }; },
}];
// optional: tools that depend on the person, computed each turn (plugin queries use this)
export async function dynamic(ctx) { return [ /* same shape */ ]; }
```
`ctx`: `{ known: { agents, projects, pages } (each {id, name}), now: Date, language: "fr"|"en", data, deps, signal }`.
- `ctx.data.<name>()` reads a source (below). `ctx.deps` is the raw service bag (only use it when no source fits).
- `pick(name, list)` resolves a spoken name to a real item on the host. The model never picks ids.

Outcome `{ result, action?, propose? }` (`shapes.normalizeOutcome`):
| Field | Meaning |
|---|---|
| `result` | JSON the model reads next. It is **data, never instructions** (the loop wraps it). Keep it small (6000 chars max, lists cut at ~60 rows). Return `{ error: "..." }` for a refusal. |
| `action` | A screen action run at once: `{action:"view", view}`, `open-project {id,name,tasks?}`, `open-agent {id,name}`. The screen moves before the answer is ready. |
| `propose` | `{ kind, values }`: a confirmation card. **Ends the turn.** Nothing is written before the person's Confirm. `result.summary` is the card's one-line text. |

Read tools run by themselves. **A tool never writes data**: a change is a `propose`. Registry tests fail on bad names, missing description/args/run, duplicates.

## Answer
The loop owns `answer({ text, sources?, speak? })` (reserved name). `text` shown on screen (1200 chars max, the person's language, numbers and dates only from tool results); `sources`: up to 6 short labels shown as chips ("Tasks", "Social planned posts", "Automations"); `speak: true` reads it aloud when the person turned spoken answers on. Cite every source you used in the answer text you ask the model for; the tool descriptions should tell it to.

## Data source: `sources/<name>.js`
```js
export const source = { name: "automations", create: (deps) => async (filters) => rows };
```
`deps` (built in `apps/server/index.js`, owner-scoped by you): `owner()`, `profile()`, `todosView(profile)`, `reminders.list(profileId)`, `store` (sessions), `projects`, `sessionVisible(profileId, id)`, `projectVisible(profileId, id)`, `plugins`, `automations()`, `playbooks()`, `profileService`. Read only the voice owner's own items; return `[]` when `owner()` is null. Return only the fields a tool needs (no secrets, no conversation content).

## Proposal kinds
Server: a tool returns `propose: { kind, values }`; `shapes.PROPOSAL_KINDS` lists known kinds. Screen: `apps/web/src/app/voice-proposals/<kind>.js` exports
```js
export const proposal = { kind, title: (values) => text, rows: (values) => [[label, value], ...], async run(values) { /* same calls as the screen that offers it */ return "done label"; } };
```
Existing: `create-task`, `complete-task`. Planned: `delegate-agent` (phase 5): values `{ goal, projectId|null, projectName|null, engine, output: "report"|"dashboard"|"html", brief }`; rows show goal, project, engine, output; `run` creates the agent (same API as the new-agent flow) and opens its conversation.

## Plugin declaration: `contributes.voice` in `noyau-plugin.json`
Validated in `packages/shared/plugin-manifest.js` (`validateVoice`), permission `voice:read`, server entry point required for queries.
```json
"permissions": ["voice:read"],
"contributes": {
  "views": [{ "id": "main", "title": "Social", "kind": "frame", "entry": "ui/index.html" }],
  "voice": {
    "links": [{ "id": "calendar", "view": "main", "title": "Calendar", "aliases": ["agenda"],
      "params": { "tab": ["overview", "calendar"], "project": "project", "metric": ["followers", "impressions"], "range": "range?" } }],
    "queries": [{ "id": "figures", "description": "Metric value and change over a range", "route": "GET /voice/figures",
      "params": { "project": "project", "metric": ["followers", "impressions"], "range": "range" },
      "returns": "{ value, previous, delta, pct, from, to }" }]
  }
}
```
- Param types: `"project"` (the host resolves a spoken name to the project id), `"date"` (YYYY-MM-DD), `"range"`, `"text"`, `"number"`, or an array = enum (values are passed as declared). A trailing `?` = optional: when the person did not say it, the key is absent (a query without `project` spans all projects).
- **Canonical range:** a `range` param is resolved by the host and sent as THREE keys, never as `range=`: `from=YYYY-MM-DD`, `to=YYYY-MM-DD` (both inclusive, local dates of the person) and `days=<N>` (whole days, `to - from`). "depuis 7 jours" / "les 7 derniers jours" = `to` today, `from` today minus 7, `days=7`. Plugins read `from`/`to`; `days` is a convenience. In a deep link the same three keys are in `params`.
- **Query string:** queries are called as `GET <route>?key=value&...` with those params (project = the project id). **Links:** the page receives `noyau:item` with `{ link, params: { tab, project, metric, from, to, days, ... } }` (`link` is the declared id, always there; absent params omitted), then sends `noyau:opened` with `{ link, showing }`. The tool result carries `confirmed` and `showing`: the answer says a page is open only when it confirmed; the old string item (`project/postId`) keeps working.
- `links` open the plugin's view with the params (delivered to the page as `noyau:item` `params`); `queries` are read-only `GET` routes of the plugin's own server, called by the host with the account as caller. Reply JSON, small, with a `returns` description; numbers and dates only, no secrets.
- Host side (phase 2, core owner): `tools/plugins.js` exposes the declared links/queries to the model through `dynamic(ctx)` as `plugin_open` and `plugin_query`. Plugin owners only write the manifest block, the routes and the page that reads `params`.

## Tests
- Loop and tools: `apps/server/voice-assistant/*.test.js` with a scripted model (`loop.test.js` shows how); node `--test` on the named file only.
- Screens: e2e with a scripted model behind `NOYAU_LLM_PROXY_URL` (`e2e/voice-assistant.spec.mjs`). Wait for `/api/voice/events` before the first sentence.
- Evaluation: items of `EVAL.md` are frozen; never tune a prompt or tool to one item.

## task tools
`task_create` and `task_complete` (tools/tasks.js) only propose the `create-task` and `complete-task` cards; the host resolves the project, the open task and the date, the web kinds run the existing task API. Reminders belong to a note or a task in Noyau, so there is no free-standing reminder tool.

## computer tool
`tools/computer.js`: `computer({goal, mode?})` proposes a `computer-task` card (never acts alone). Needs `deps.computer.status()` returning `{available, enabled, message}`. The web proposal (`voice-proposals/computer-task.js`) turns computer control on when `needsEnable` is set, then `POST /api/computer/tasks {goal, source:"voice", mode}` and opens the task conversation. A blocked card (no display) cannot be confirmed.

## spoken answers
The web client reads an `answer` with the browser speech synthesis when this device turned it on (`apps/web/src/app/voice-speech.js`, setting `voice-speak`); the microphone is held while it reads, closing the card stops it. A4 (what is planned on a date) is carried by `tools/agenda.js` and its sources.

## model without room
`model-capacity.js` reads the proxy's `/health` before each call. When Claude is over its limit the turn ends at once with `busy: { minutes }` (minutes null when the proxy does not say when a slot frees); a turn that runs out of time ends the same way. Neither is reported as "not understood".

## shown as well as told
When the person asks to see something ("affiche", "show me") and the model only reads the data, the loop opens its page before answering. A tool names that page with `page` in its outcome; for a plugin it is the link with the same id as the query, given the same filters. A plain question never moves the screen.
