# Agent and machine map

A project's map shows two things: the agents talking to each other, and everything that runs for that project on the machine. Open it from a project's **Map** button or from a thread's menu (**Project map**).

The map is read-only: it never starts, stops or changes a service.

## Exchanges view

- Each message between agents travels as a packet along the link between them and shows in a bubble above the agent.
- The **Exchanges** panel lists the messages: sender, recipient, text, and the answer once it arrives. A click opens the agent's thread.
- Scope: **This project** or **All projects**, over 24 hours or 7 days.
- Filter by agent or by content.

## Map view

Nodes are grouped by zone: agents, publishing, production, infrastructure (this PC) and external APIs.

| Node | Source |
|---|---|
| Agents and founder | The project's agents, their messages and the agents they created |
| Services and timers | The user's systemd units, attached to the project by their working directory or command |
| Cron jobs | The user's crontab |
| Modules | The `map` declarations of the project's modules (`.noyau/modules/*.json`) |
| External APIs | Declared by a module or found by Explore |

- Status comes from systemd (active, failed, exit code) and, for a module, from its `status` action (cached for 5 minutes).
- A failing node turns red. The indicators at the top count active agents, errors, the next run and messages.

## Node sheet

Clicking a node opens its sheet:

- what it is for and where it is used;
- what it depends on and what calls it;
- last run and result;
- latest errors and log lines (`journalctl`), with sensitive values masked;
- names of the `.env` keys it uses, never their values;
- cost: free, subscription, usage-based, commission or unknown.

The founder can **fix** a sheet: the correction wins over later scans. From an agent's sheet you can send it a message.

## Explore

**Explore** goes through the project folders and the units' environment files:

- `.env` key names, API hosts called, SDK packages, services and cron jobs;
- no value leaves the machine: only names are collected;
- a model drafts the sheets from this evidence;
- changes wait for **Apply**.

An automatic scan also runs every night around 3 a.m.; its changes wait under the Explore badge.
