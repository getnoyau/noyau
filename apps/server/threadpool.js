// SPDX-License-Identifier: AGPL-3.0-only
// Imported first by apps/server/index.js: libuv sizes its pool on first use, after which this has no effect.
// Four threads (the default) are shared by every fs call, zlib and crypto: a slow network mount
// or a burst of transcript reads queued a conversation read for seconds behind them.
if (!process.env.UV_THREADPOOL_SIZE) process.env.UV_THREADPOOL_SIZE = "16";
// glibc read it at startup: agents and commands started from here keep their own default.
delete process.env.MALLOC_ARENA_MAX;
