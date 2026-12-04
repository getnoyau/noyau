// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';import assert from 'node:assert/strict';import {extractQuestions,conversationQuestions,buildConversationTimeline,obviouslyAnsweredIds,quoteReply,splitQuote,isYesNoQuestion} from '../packages/shared/conversation-timeline.js';import {pendingAfterRefresh} from '../packages/shared/pending-prompts.js';import {answeredQuestions} from '../apps/server/question-status.js';
const m=(id,direction,text)=>({stableId:id,direction,text});
test('requests stay working while the agent works, a finished reply closing every request before it',()=>{
  const statuses=(messages,options)=>buildConversationTimeline(messages,options).map(x=>x.status);
  assert.deepEqual(statuses([m('a','in','un'),m('b','in','deux'),m('c','in','trois')],{working:true}),['working','working','working']);
  assert.deepEqual(statuses([m('a','in','un'),m('b','in','deux'),m('r','out','C’est fait.')],{working:true}),['done','done','done']);
  assert.deepEqual(statuses([m('a','in','un'),m('r','out','Fait.'),m('b','in','deux')],{working:true}),['done','done','working']);
});
test('a progress note written mid-turn closes no request',()=>{
  const rows=buildConversationTimeline([m('a','in','un'),{...m('p','out','Je regarde.'),final:false},m('b','in','deux')],{working:true});
  assert.deepEqual(rows.map(x=>x.status),['working','progress','working']);
});
test('an idle agent leaves nothing spinning, whatever the pairing',()=>{
  const old=new Date(Date.now()-3600000).toISOString();
  const rows=buildConversationTimeline([{...m('a','in','un'),at:old},{...m('b','in','deux'),at:old},{...m('r','out','Fait.'),at:old}],{working:false});
  assert.deepEqual(rows.map(x=>x.status),['done','done','done']);
});
test('a request answered by a merged reply earlier does not spin forever in a later turn',()=>{
  const t=(minutes)=>new Date(Date.UTC(2026,0,1,12,minutes)).toISOString();
  const messages=[{...m('a','in','un'),at:t(0)},{...m('b','in','deux'),at:t(0)},{...m('r','out','Fait.'),at:t(1)},{...m('s','out','Encore.'),at:t(58)},{...m('c','in','trois'),at:t(59)}];
  assert.deepEqual(buildConversationTimeline(messages,{working:true}).map(x=>x.status),['done','done','done','done','working']);
});
test('a direct approval closes a lone question without the model',()=>{
  const messages=[m('r','out','Corriger le texte puis alléger l’écran.\n\nJe fais les deux ? Si tu ne veux que l’un des deux, dis-moi lequel.'),m('u','in','oui vas y fais les deux, faut vraiment améliorer')];
  assert.equal(buildConversationTimeline(messages)[0].status,'done');
});
test('a partial reply leaves the second question open',()=>{
  const messages=[m('r','out','Quel jour ?\nQuel lieu ?'),m('u','in','oui lundi')];
  assert.equal(buildConversationTimeline(messages)[0].status,'question');
  assert.equal(buildConversationTimeline([...messages.slice(0,1),m('u','in','oui aux deux')])[0].status,'done');
});
test('a request with no question shows no question mark',()=>{
  assert.equal(buildConversationTimeline([m('r','out','Terminé, à toi de tester.')])[0].status,'done');
});
test('question extraction keeps only the asking sentence and skips quotes',()=>{
  assert.deepEqual(extractQuestions('C’est corrigé. Je déploie ?\n> Pourquoi ça casse ?'),['Je déploie ?']);
});
test('questions remain open individually until confirmed answered',()=>{const messages=[m('r','out','Q1 : Quel jour ?\nQ2 : Quel lieu ?'),m('u','in','Q1 : lundi.')];const q=conversationQuestions(messages);assert.equal(q.length,2);assert.equal(buildConversationTimeline(messages,{answeredIds:[q[0].id]})[0].status,'question');assert.equal(buildConversationTimeline(messages,{answeredIds:q.map(x=>x.id)})[0].status,'done');assert.equal(extractQuestions('Terminé, à toi de tester.').length,0);});
test('rhetorical questions are closed by the model even without reply',async()=>{const q=[{id:'r',question:'Pourquoi ça casse ?',replies:[]}];const fetchImpl=async()=>({ok:true,json:async()=>({choices:[{message:{content:'{"answered":[],"notQuestions":["r","invented"]}'}}]})});assert.deepEqual(await answeredQuestions(q,{fetchImpl}),['r']);});
test('question model response accepts only ids actually requested',async()=>{const q=[{id:'safe',question:'Quand ?',replies:['Demain']}];const fetchImpl=async()=>({ok:true,json:async()=>({choices:[{message:{content:'{"answered":[{"id":"safe","evidence":"Demain"},{"id":"invented","evidence":"Demain"}]}'}}]})});assert.deepEqual(await answeredQuestions(q,{fetchImpl}),['safe']);});

test('a quoted reply settles only the question it quotes',()=>{
  const messages=[m('q','out','Je répare la sauvegarde ?\nEt quel projet choisir ?'),m('r','in',quoteReply('Je répare la sauvegarde ?','Oui'))];
  assert.deepEqual(obviouslyAnsweredIds(messages),['q#0']);
  assert.deepEqual(splitQuote(messages[1].text),{quotes:['Je répare la sauvegarde ?'],body:'Oui'});
  assert.deepEqual(splitQuote('sans citation'),{quotes:[],body:'sans citation'});
});
test('yes and no are offered only for closed questions',()=>{
  assert.equal(isYesNoQuestion('Est-ce que je répare la sauvegarde ?'),true);
  assert.equal(isYesNoQuestion('Sur quel projet ?'),false);
  assert.equal(isYesNoQuestion("qu'est-ce que tu voulais ajouter ?"),false);
  assert.equal(isYesNoQuestion('Que veux-tu garder ?'),false);
  assert.equal(isYesNoQuestion('Est-ce que je pousse ?'),true);
  assert.equal(isYesNoQuestion('Backlinks ou marketing ?'),false);
});
test('an idle agent never leaves a recent committed request spinning',()=>{
  const now=Date.now();
  const recent=new Date(now-5_000).toISOString();
  const rows=buildConversationTimeline([{...m('a','in','ok'),at:recent}],{working:false,now});
  assert.deepEqual(rows.map(x=>x.status),['done']);
});
test('a request timestamped before the last final reply does not spin in a later turn',()=>{
  const now=Date.UTC(2026,0,1,12,10);
  const t=(min)=>new Date(Date.UTC(2026,0,1,12,min)).toISOString();
  const rows=buildConversationTimeline([{...m('a','in','premier'),at:t(1)},{...m('r','out','Fait.'),at:t(5)},{...m('b','in','ancien'),at:t(2)},{...m('c','in','nouveau'),at:t(9)}],{working:true,now});
  assert.deepEqual(rows.map(x=>x.status),['done','done','done','working']);
});
