// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { grocerySessionHeaders } from '../src/grocery-auth.js';

test('native app: groceries sends the profile session bearer when cookies are unavailable', () => {
 const storage = {getItem: (key) => key === 'noyau:token' ? 'session-token' : null};
 assert.deepEqual(grocerySessionHeaders('sam',storage,true),{'Content-Type':'application/json','X-Noyau-Profile':'sam',Authorization:'Bearer session-token'});
});
test('web browser: a stored token is never sent, the HttpOnly cookie authenticates', () => {
 const storage = {getItem: (key) => key === 'noyau:token' ? 'session-token' : null};
 assert.deepEqual(grocerySessionHeaders('sam',storage,false),{'Content-Type':'application/json','X-Noyau-Profile':'sam'});
});
test('missing storage preserves cookie or paired device authentication', () => {
 const storage = {getItem: () => {throw new Error('unavailable');}};
 assert.deepEqual(grocerySessionHeaders('p',storage,true),{'Content-Type':'application/json','X-Noyau-Profile':'p'});
});
