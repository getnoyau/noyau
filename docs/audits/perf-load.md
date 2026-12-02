# Load times: home with 500 agents, opening long conversations

Branch `agent/perf-load`, base `1386ecf`. Lab: `scripts/perf/views.mjs` (headless Chromium, CPU x4, 150 ms RTT, 1.6 Mbps down), isolated Noyau with 20 live and 480 idle agents, 1,000 tasks, a 2,000-message chat (`Long chat`) and a 2,000-message real-shaped chat (`Real chat`, 5.8 MB: tool calls, 4 KB tool results, ~1.5 KB answers). Median of 3 runs.

## Results

| View (lab) | Before | After | Target |
|---|---|---|---|
| Home ready | 23,655 ms | **4,435 ms** | < 5 s |
| Home FCP / LCP | 7,472 / 13,708 ms | 1,344 / 3,748 ms | |
| Home TBT | 1,652 ms | 387 ms | |
| Home DOM nodes | 21,208 | 2,494 | |
| Long chat (`/?session=`) ready | 25,110 ms | 5,977 ms | |
| Long chat LCP | 23,480 ms | 5,504 ms | |
| Open real chat from sidebar, cold | 858 ms | **815 ms** | < 2.5 s |
| Open real chat again, warm | 294 ms | **320 ms** | < 1 s |

The chat already opened on its tail before this work (client `?limit=20`, server tail read and incremental cache, client memory): both opening times were within target and stay so. The cold number is mostly client render under CPU x4; the server answers in 59 ms cold and 47 ms warm.

| Payload (500 agents) | Before | After |
|---|---|---|
| `/api/sessions` raw | 597,804 B | 597,804 B |
| `/api/sessions` on the wire | 597,804 B (no compression) | **6,547 B** br (gzip-9 would be 12,220 B) |
| `/api/sessions` revalidation | full body | 304, 0 B |
| Conversation (200 messages) on the wire | 183,227 B | 2,175 B br |
| Conversation `limit=20` | 18,977 B | 1,105 B br |
| `/api/sessions` server time (median) | | 17.7 ms |

## What changed

| Change | Where | Effect |
|---|---|---|
| br/gzip for JSON answers off the main thread, ETag on the uncompressed body, 304 before any compression | `server/http-compression.js` | 600 KB list becomes 6.5 KB; polling revalidates for free |
| Precompressed static assets at build (br-11, gz-9), served with the original type | `scripts/build-safe.mjs`, `precompressedStatic` | JS bundle arrives several seconds earlier on 4G |
| Noyau Home relay keeps plain bodies | `request.noyauHome` checks | Worker re-encodes itself |
| `/api/sessions` fetched during boot, before React mounts | `src/main.jsx` (`startBootSessions`) | list arrives in parallel with the bundle |
| Long lists (> 60 items) render a 40-row head and lazy 24-row blocks behind sized spacers, one shared IntersectionObserver; the active agent's block always renders | `src/lazy-mount.jsx`, sidebar lanes and project groups, dashboard grids | DOM 21k → 2.5k nodes, TBT 1.65 s → 0.39 s |
| Agent view preload waits for the agent list | `preloadAgentViewWhenIdle` | no competition with the first paint |
| Older messages past the cold tail are read on demand (`depth` 20/50/100/200), the cache remembers its depth and keeps following appends | `server/agent-conversation.js` | the first read stays small, scrolling up keeps working past 20 messages |
| One conversation fetch on opening (status refresh only on a real state change), scroll-follow coalesced to one frame | `src/agent-conversation.jsx` | no duplicate request, no layout thrash while long chats render |
| libuv thread pool 4 → 16 | `server/threadpool.js` | see below |
| 36 px tool-group and relaunch targets on phones | `src/tool-activity.css`, `src/agent-conversation.css` | ui-audit clean at 390 px |

## Production slowness: queueing, not parsing

Read-only look at the live service: `journalctl --user -u noyau` holds 99 `[conversation lente]` lines over 7 days, with the transcript phase up to 6.4 s, pane capture up to 3 s and tmux listing up to 2.8 s. Parsing real transcripts in isolation is fast:

| Transcript | Cold tail | Tool log |
|---|---|---|
| Claude, 509 / 361 / 358 / 299 / 243 / 210 MB | 17–332 ms | 15–32 ms |
| Codex, 157–61 MB | 26–109 ms | |

The time is spent waiting. libuv's default pool has four threads shared by fs, zlib and crypto, and the live service reads its task file from a gvfs SMB mount: a few stalled reads there block every other file access, transcripts included. `server/threadpool.js` sets `UV_THREADPOOL_SIZE=16` (unless already set) before anything uses the pool; `server/threadpool.test.js` blocks five opens on FIFOs and checks a `stat` still completes.

## Remaining ideas

- Create xterm lazily when an agent opens in conversation mode: its mount is a 500–980 ms long task under CPU x4, the biggest part of the cold opening.
- `engineUpdate` is repeated in every `/api/sessions` entry; sending it once would shrink the raw list (the wire size is already small).
- Delta polling for `/api/sessions` (ETag/304 already makes unchanged polls free).
- Find why tmux listing and pane capture take seconds in production (same contention or tmux itself).

## Tests

- `npm test`: unit tests for compression, the thread pool and deep reads past the tail.
- `e2e/perf-load.spec.mjs`: 120 agents (lazy blocks, active agent kept, blocks mount on scroll), a 400-message padded chat (tail first, older pages fetched from the server), `auditUi` at 1280 and 390 px in the noyau and light themes.
- `scripts/perf/views.mjs` (adds the `openChat` view: cold and warm opening from the sidebar) and `scripts/perf/payloads.mjs`.
