// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test'; import assert from 'node:assert/strict'; import { cachedProjectImage } from '../apps/web/src/project-image-cache.js';

const memoryStorage = () => { const stores = new Map(); return { stores, open: async (n) => { if (!stores.has(n)) stores.set(n, new Map()); const store = stores.get(n); return { match: async (k) => store.get(k)?.clone(), put: async (k, v) => { store.set(k, v); }, delete: async (k) => store.delete(k) }; } }; };
const image = (body) => new Response(new Blob([body], { type: 'image/png' }));
const thumb = async () => {};

test('versioned images are cached separately for each profile, revalidated once per launch', async () => {
  const storage = memoryStorage(); let count = 0;
  const fetchImpl = async () => { count++; return image('img'); };
  for (const scope of ['a', 'b']) await cachedProjectImage('/api/projects/1/logo?v=1', scope, { storage, fetchImpl, thumb });
  assert.equal(count, 2);
  await cachedProjectImage('/api/projects/1/logo?v=1', 'a', { storage, fetchImpl, thumb });
  await cachedProjectImage('/api/projects/1/logo?v=1', 'a', { storage, fetchImpl, thumb });
  assert.equal(count, 3, 'the cached copy is shown, the server is asked once in the background');
  await cachedProjectImage('/api/projects/1/logo?v=2', 'a', { storage, fetchImpl, thumb }); assert.equal(count, 4);
});
