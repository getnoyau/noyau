# 0011 Dictation stays on Parakeet; Whisper was measured and not adopted

## Context
Parakeet TDT v3 garbles some words of long French sentences that mix English terms. Whisper large-v3-turbo (faster-whisper, int8, CPU, language pinned to French) was measured against it on the same synthetic sentences (6 short, 3 of 15 to 23 seconds, French with English technical words, neutral content, generated with the Piper French voice). Machine: 8 cores, about 3 GB free, other agents running (load around 20, so latencies are pessimistic for both).

## Decision
Keep Parakeet, with Vosk as the fallback. Whisper is not added.

| | Parakeet v3 int8 | Whisper large-v3-turbo int8 |
|---|---|---|
| Word error rate, all 9 | 8.3 % | 7.3 % |
| Short / long | 8.1 % / 8.3 % | 6.7 % / 7.8 % |
| Time to read, per second of audio | 0.12 | 1.23 |
| Peak memory | 1.0 GB | 2.3 GB |
| Live preview while speaking | yes (re-reads the open sentence) | no, whole segments only |

Whisper is about one point better, within the noise of nine synthetic sentences: it fixes "owner" and "sprint planning" and breaks others ("timeout" became "T-Mode", "safe" became "SAF"). It costs ten times the time and more than twice the memory on a machine with 3 GB free, and it would lose the live preview.

## Consequences
- Dictation quality work goes into the pipeline around the engine (no lost words, send word variants), not a second engine.
- Revisit with a GPU-backed or smaller Whisper, or real recordings: the fixtures here are synthetic and French-accented.
