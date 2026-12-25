# Continuity after a change of engine

What does the next engine still know when an agent moves from Claude to Codex, or to Antigravity? This test asks it.

## Method

- 24 invented conversations of 24,000 to 28,000 tokens, over the six directions between Claude, Codex and Antigravity.
- In each one, the founder gives a rule early, then replaces an earlier choice of value. The work goes on for dozens of long replies, then a new request arrives.
- Three ways of handing over the same messages: Noyau, Noyau before 0.364, and the selection of T3 Code (`handoffBudget.ts` at commit `a154aa71`, copied without its types).
- Noyau and T3 Code get the same room: 24,000 characters, about 6,000 tokens. Noyau before 0.364 keeps its own limits, about 2,900 tokens.
- The target engine must say, without any tool, what is asked, which rules apply, what is done and what comes next. Fixed patterns check five points per conversation. No model judges another one.

## Results of 25 December 2026

| Points found | Noyau | T3 Code's selection | Noyau before 0.364 |
|---|---|---|---|
| 12 development conversations | **60/60** | 36/60 | 36/60 |
| 12 control conversations, written afterwards and harder | **57/60 (95%)** | 36/60 | 37/60 |

All three always find the request, the work done and the next step. The difference is the early rules and the changed values: T3 Code takes whole messages from the newest to the oldest, so long replies push out the short messages that hold the rules. Noyau gives the messages of people their own share of the room.

## Limits

- The conversations are invented and built around rules given early. The result says nothing about other qualities of either product.
- Only the selection of T3 Code is measured, with 6,000 tokens. T3 Code allows 16,000 by default. With that room for both, a check of the texts alone, without a model, finds 60 points out of 60 for Noyau and 43 for T3 Code on the development conversations.
- In both products the agent can read a message left out with a command. The test forbids it: it measures what is known at once.
- The development conversations were used to improve the method. The control ones were not, until after the result above. The three points they lost were rules proposed by the agent and accepted with a short "yes". Noyau now also carries the end of the proposal. The corrected version found every point in the 18 conversations measured again (90/90). The 6 others, all towards Antigravity, were not measured again because its quota ran out.
- Each conversation was asked once per method, and answers of models vary.

## Run it again

```sh
node scripts/memory-continuity.mjs                        # texts only, no model, a few seconds
node scripts/memory-continuity.mjs --set control --ask    # 36 questions to the three engines, about 180,000 tokens
```
