// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';import assert from 'node:assert/strict';import { buildConversationTimeline } from '../packages/shared/conversation-timeline.js';
const m=(id,direction,text)=>({stableId:id,direction,text});
test('an idle agent leaves nothing spinning, whatever the pairing',()=>{
  const old=new Date(Date.now()-3600000).toISOString();
  const rows=buildConversationTimeline([{...m('a','in','un'),at:old},{...m('b','in','deux'),at:old},{...m('r','out','Fait.'),at:old}],{working:false});
  assert.deepEqual(rows.map(x=>x.status),['done','done','done']);
});
