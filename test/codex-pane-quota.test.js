// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { codexPaneQuotaExhausted } from '../apps/server/agent-conversation.js';

const warning = '⚠ You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more\ncredits or try again at 6:09 PM.';
test('recognizes current Codex quota notice even when line-wrapped', () => {
  assert.equal(codexPaneQuotaExhausted(`${warning}\n› \n? for shortcuts`), true);
  assert.equal(codexPaneQuotaExhausted(warning.replace('usage limit', 'usage\nlimit')), true);
  assert.equal(codexPaneQuotaExhausted(warning.replace('You’ve', "You've")), true);
});
test('ignores quoted user prompts, unrelated text and notices followed by a new prompt', () => {
  assert.equal(codexPaneQuotaExhausted(`› ${warning}`), false);
  assert.equal(codexPaneQuotaExhausted(`${warning}\n› Continue`), false);
  assert.equal(codexPaneQuotaExhausted('Usage limit reached by the product'), false);
  assert.equal(codexPaneQuotaExhausted(''), false);
});
