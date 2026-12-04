// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { clientUpdateDecision, editingDraft, reloadNow } from '../apps/web/src/client-version.js';

test('a cached offline shell running an older build reloads even when the stored release already matches', () => {
 const input = {runningVersion:'1.0.0',serverVersion:'1.0.0',knownRelease:'1.0.0+new',serverRelease:'1.0.0+new',runningEntry:'/assets/index-OLD.js',serverEntry:'/assets/index-NEW.js'};
 const first = clientUpdateDecision(input);
 assert.equal(first.reload, true);
 // One attempt per stale build: a shell served again from cache must not loop.
 assert.equal(clientUpdateDecision({...input,lastAttempt:first.attempt}).reload, false);
});
test('a visible page reloads by itself only right after a reconnection with nothing being typed', () => {
 assert.equal(reloadNow({visible:true}), false);
 assert.equal(reloadNow({visible:false}), true);
 assert.equal(reloadNow({visible:true,forced:true}), true);
 assert.equal(reloadNow({visible:true,reconnected:true}), true);
 assert.equal(reloadNow({visible:true,reconnected:true,editing:true}), false);
});
test('a draft is detected from the focused field or unsent text', () => {
 const doc = (active, textareas = [], editors = []) => ({ body: {}, activeElement: active, querySelectorAll: (selector) => selector === 'textarea' ? textareas : editors });
 const input = (type, value = 'lait') => ({ tagName: 'INPUT', value, getAttribute: () => type });
 assert.equal(editingDraft(doc(null)), false);
 assert.equal(editingDraft(doc(input('text'))), true);
 assert.equal(editingDraft(doc(input(null))), true);
 assert.equal(editingDraft(doc(input('text', ''))), false, 'autofocused empty field');
 assert.equal(editingDraft(doc(input('checkbox'))), false);
 assert.equal(editingDraft(doc({ tagName: 'TEXTAREA' }, [{ value: 'x' }])), true);
 assert.equal(editingDraft(doc({ tagName: 'DIV', isContentEditable: true, textContent: 'note' })), true);
 assert.equal(editingDraft(doc({ tagName: 'DIV', isContentEditable: true, textContent: '' })), false);
 assert.equal(editingDraft(doc(null, [{ value: '  ' }])), false);
 assert.equal(editingDraft(doc(null, [{ value: 'brouillon' }])), true);
 assert.equal(editingDraft(doc(null, [], [{ textContent: 'note' }])), true);
});

test('reload stale running UI even if another tab updated the stored release', () => {
 const input = { runningVersion:'0.165.1',serverVersion:'0.165.2',serverRelease:'0.165.2+hash',knownRelease:'0.165.2+hash' };
 const first=clientUpdateDecision(input);assert.equal(first.reload,true);
 assert.equal(clientUpdateDecision({...input,lastAttempt:first.attempt}).reload,false);
 assert.equal(clientUpdateDecision({...input,runningVersion:'0.165.2'}).reload,false);
});
test('new release reloads even with same semantic version', () => {
 assert.equal(clientUpdateDecision({runningVersion:'1.0.0',serverVersion:'1.0.0',knownRelease:'old',serverRelease:'new'}).reload,true);
});
test('page opened after the update already runs the served build: no reload prompt', () => {
 const input = {runningVersion:'1.0.0',serverVersion:'1.0.0',knownRelease:'old',serverRelease:'new'};
 assert.deepEqual(clientUpdateDecision({...input,runningEntry:'/assets/index-B.js',serverEntry:'/assets/index-B.js'}).reload,false);
 assert.equal(clientUpdateDecision({...input,runningEntry:'/assets/index-A.js',serverEntry:'/assets/index-B.js'}).reload,true);
 assert.equal(clientUpdateDecision({...input,runningEntry:null,serverEntry:'/assets/index-B.js'}).reload,true);
});
