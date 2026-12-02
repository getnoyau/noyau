# Performance audit — perf-3

## Bundle baseline and Notes lazy loading

Production Vite builds on the same shared development machine, baseline `812fb35` (0.261.51), compared with the Notes lazy-loading port (0.261.52). `npm run build -- --manifest` and `node scripts/perf/bundles.mjs` measure the static manifest closure, including CSS but excluding fonts, images, public assets and dynamic imports. Gzip is computed independently at level 9. These are file sizes, not observed transfer or latency.

| Metric | Before | After | Difference |
| --- | ---: | ---: | ---: |
| Initial JS and CSS | 3,250,315 B | 3,125,141 B | −125,174 B (−3.85%) |
| Initial JS and CSS gzip | 848,438 B | 819,443 B | −28,995 B (−3.42%) |
| Initial JS | 2,326,187 B | 2,251,018 B | −75,169 B |
| Initial CSS | 924,128 B | 874,123 B | −50,005 B |

Largest deferred chunks after the change: PPTX preview 1,350,964 B, Cynefin 687,913 B, Mermaid 664,475 B, rich note editor 595,904 B. Loading Notes now requests its own chunk; this reduces the initial closure, not necessarily the total bytes when Notes is opened. See `perf.md` for the earlier branch's methodology and historical measurements.

## Task badge polling port

The badge requests only `{ unread }`, with the same per-profile visibility as the full task view. Hardware and badge polls skip hidden tabs and refresh when the tab becomes visible.

Server side, `GET /api/todos/unread` answers from a per-profile cache instead of rebuilding the full view on every poll. A cached count is reused only while its signature is unchanged: process-wide TodoService write counter (stat alone misses moves, which keep size and mtime), seen-marker version, a generation bumped at the start and end of every mutating request (sharing, projects, profiles, columns), and the stat of every enabled profile's todo file (hand edits in the vault). A 60 s TTL bounds any change made outside these paths. Every full view refreshes the cache.

`server/todo-unread.integration.test.js` runs a real server with three fictitious profiles and checks badge = full view = expected count after agent task creation, agent comment, close, reopen, project share and unshare to another profile, deletion and an external file edit; it fails when the signature is made constant. The earlier e2e spec compared 0 with 0 and was removed.

## Client and relay pass (after `59e47f7`)

### Changes

| Area | Change |
| --- | --- |
| Entry bundle | xterm, the agent conversation, the Git panel and project files load on demand; the conversation chunk is preloaded at idle. Markdown (react-markdown + GFM) loads on first use outside the conversation. Grocery recipe data loads only when menu reminders are scheduled. |
| Tasks | Lists and board columns render 60 cards per step with a "Show N more" button; a task opened from a notification or link is always rendered. Card height measurement is batched (one layout for all cards instead of one per card). |
| Refresh | The 5 s poll keeps unchanged objects (`src/structural-share.js`), so React skips unchanged agents, projects and modules. Sidebar rows are memoized and re-render only when their agent changes. |
| Background | The ambient backdrop animation pauses while the window is blurred or hidden. |
| Status line | Claude's status line runs `server/claude-statusline.sh` (bash + curl, one report per session every 15 s) instead of starting Node on every refresh. It falls back to the Node relay without curl, accepts only safe session ids and writes its stamps only into a private directory it owns. |

### Bundle

`npm run build -- --manifest` and `node scripts/perf/bundles.mjs`, same method as above.

| Metric | Before (`59e47f7`) | After | Difference |
| --- | ---: | ---: | ---: |
| Initial JS and CSS | 3,125,419 B | 2,098,304 B | −1,027,115 B (−32.9%) |
| Initial JS and CSS gzip | 819,494 B | 551,358 B | −268,136 B (−32.7%) |
| Initial JS | 2,251,296 B | 1,412,378 B | −838,918 B |
| Initial CSS | 874,123 B | 685,926 B | −188,197 B |

### Views

`node scripts/perf/views.mjs 3`: isolated server, 1280×800, CPU ×4, 150 ms RTT, 1.6 Mbps down, cold context; 20 agents writing one line per second, 480 idle agents (all 500 listed), 1,000 tasks, one Claude transcript of 2,000 messages. Median of 3; builds alternated on the same machine. ms unless stated.

| View | Metric | Before | After |
| --- | --- | ---: | ---: |
| Home | First contentful paint | 9,208 | 7,312 |
| | Largest contentful paint | 17,384 | 13,428 |
| | Total blocking time | 1,336 | 1,125 |
| | Ready (first of 500 sidebar rows) | 22,207 | 23,178 |
| | Script time over 30 s while agents write | 1,013 | 563 |
| | JS heap | 42.1 MB | 26.0 MB |
| Agent | First contentful paint | 9,696 | 7,312 |
| | Ready (conversation or terminal) | 30,438 | 22,424 |
| | Total blocking time | 8,887 | 632 |
| | Script time / task time over 30 s | 2,555 / 6,294 | 105 / 972 |
| | Long tasks over 30 s | 10 | 0 |
| Tasks | Ready | 22,180 | 13,175 |
| | Total blocking time | 41,335 | 379 |
| | Open "All tasks" (1,000) until visible | 47,304 | 19,004 |
| | DOM nodes | 42,453 | 15,919 |
| | Script time / task time over 30 s | 2,391 / 30,049 | 189 / 805 |
| | JS heap | 56.8 MB | 20.5 MB |
| Notes | Ready | 19,192 | 16,407 |
| | Total blocking time | 951 | 194 |
| 2,000-message chat | Ready (last message visible) | 28,507 | 23,423 |
| | Total blocking time | 6,447 | 1,072 |
| | Script time / task time over 30 s | 3,855 / 27,380 | 332 / 11,924 |
| | Long tasks over 30 s | 25 | 2 |
| | JS heap | 50.4 MB | 23.1 MB |

- Home "ready" waits for `/api/sessions` with 500 agents over the throttled link, so it does not improve; the first measurement used a dashboard selector that matched before the list arrived and was discarded.
- The server sends the last 200 messages of a conversation (`readAgentConversation`), so the client never renders 2,000.
- React commit counts at boot rise slightly (lazy chunks resolve in extra commits); steady commits over 30 s fall on every view (agent 25 → 16, chat 23 → 14).
- Task time over 30 s on Home varied from 3 to 28 s between runs with the load other agents put on the shared machine; script time is stable and is the figure to compare.

### Status line relay

Per refresh, throttled path, 100 runs, twice: Node relay 26.7–27.5 ms, bash relay 2.3–3.6 ms. The Node relay also posted on every refresh; the bash relay posts at most once per session every 15 s.

### Server, 20 agents (`node scripts/perf/server.mjs`, baseline `59e47f7`)

| Run | `/api/sessions` median / p95 | Response | Node CPU idle / one client | tmux CPU idle / one client |
| --- | ---: | ---: | ---: | ---: |
| 20 live agents | 4.1 / 242.5 ms | 26,036 B | 7.05% / 6.52% | 0.57% / 0.83% |
| + 480 idle tmux sessions | 9.4 / 267.6 ms | 26,036 B | 7.58% / 4.6% | 4.8% / 6.22% |

One open tab costs 42 requests and 313 KB per minute. This pass does not change the server paths measured here; the status line relay above is the server-side gain.

### perf-2 (`c5cf17f`) reconciliation

| perf-2 part | Status |
| --- | --- |
| Badge and hidden-tab polling | Ported earlier (`0f0b707`, `59e47f7`). |
| Bash status line relay | Ported and hardened (session id validation, private stamp directory, token kept off the command line, Node fallback). |
| Lazy Markdown and terminal | Re-done on current code (conversation, Git panel, project files included). |
| Grocery images, translations on demand | Already on main in a newer form (AVIF, lazy locales); not ported. |
| Pause polls in hidden tabs for the main refresh | Not ported: the 5 s refresh drives agent alert sounds and must keep running. |

### Known issues found, not caused by this pass

- `e2e/agent-conversation.spec.mjs` (4 tests) and `e2e/terminal-view.spec.mjs` "terminal 375px" fail identically on `59e47f7`.
- Opening `/?view=todos&todo=<id>` at startup neither opens the task nor clears the parameter, also on `59e47f7`; in-app navigation (notifications) works.
