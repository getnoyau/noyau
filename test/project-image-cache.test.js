// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test'; import assert from 'node:assert/strict'; import { cachedProjectImage } from '../apps/web/src/project-image-cache.js';

const memoryStorage = () => { const stores = new Map(); return { stores, open: async (n) => { if (!stores.has(n)) stores.set(n, new Map()); const store = stores.get(n); return { match: async (k) => store.get(k)?.clone(), put: async (k, v) => { store.set(k, v); }, delete: async (k) => store.delete(k) }; } }; };
const image = (body) => new Response(new Blob([body], { type: 'image/png' }));
const thumb = async () => {};
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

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

test('a logo changed or removed on the server replaces the cached one', async () => {
  const storage = memoryStorage(); const changes = [];
  const onChange = (src, blob) => changes.push([src, blob && blob.size]);
  let body = 'old';
  const fetchImpl = async () => (body === null ? new Response(null, { status: 204 }) : image(body));
  await cachedProjectImage('/api/sessions/s/logo?v=7', 'x', { storage, fetchImpl, thumb, onChange });
  body = 'newer';
  const shown = await cachedProjectImage('/api/sessions/s/logo?v=7', 'x', { storage, fetchImpl, thumb, onChange });
  assert.equal(await shown.text(), 'old', 'the cached copy shows first');
  await settle();
  assert.deepEqual(changes, [['/api/sessions/s/logo?v=7', 5]]);
  body = null;
  await cachedProjectImage('/api/projects/2/logo?v=1', 'x', { storage, fetchImpl: async () => image('logo'), thumb, onChange });
  await cachedProjectImage('/api/projects/2/logo?v=1', 'x', { storage, fetchImpl, thumb, onChange });
  await settle();
  assert.deepEqual(changes.at(-1), ['/api/projects/2/logo?v=1', null]);
  assert.equal((await storage.open('project-images:x').then((c) => c.match(new URL('/api/projects/2/logo?v=1', 'https://localhost').href))), undefined);
});

test('simultaneous requests for one image share a single download', async () => {
  let count = 0; const fetchImpl = async () => { count++; return image('img'); };
  await Promise.all([1, 2, 3].map(() => cachedProjectImage('/api/projects/1/logo?v=9', 'c', { storage: null, fetchImpl, thumb })));
  assert.equal(count, 1);
});

test('a project that lost its logo forgets the saved thumbnail', async () => {
  const saved = new Map([['noyau-thumb:/api/sessions/old/logo?profile=p&s=192', 'data:image/png;base64,AA']]);
  globalThis.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: (k) => saved.delete(k) };
  try {
    await assert.rejects(cachedProjectImage('/api/sessions/old/logo?profile=p&s=192', 'z', { storage: null, fetchImpl: async () => new Response(null, { status: 204 }), thumb }), (error) => error.code === 'no-image');
    assert.equal(saved.size, 0);
  } finally { delete globalThis.localStorage; }
});

test('a browser storage that never answers does not hide the image', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const stuck = { open: () => new Promise(() => {}) };
  let count = 0; const fetchImpl = async () => { count++; return image('logo'); };
  const pending = cachedProjectImage('/api/projects/9/logo?v=1', 'stuck', { storage: stuck, fetchImpl, thumb });
  await Promise.resolve();
  t.mock.timers.tick(3000);
  assert.equal(await (await pending).text(), 'logo', 'the image comes from the server once the storage time is up');
  assert.equal(count, 1);
});
