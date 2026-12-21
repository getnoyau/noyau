# Voice assistant

Talk to Noyau: it opens pages, answers from your own data, and offers to start an agent for anything else.

## What you can say

- **Go somewhere**: "go to the home page", "open the Atlas conversation".
- **Act on tasks**: "create a task for project Atlas: call Paul", "mark it done". A card asks for a tap or a "yes" before anything changes.
- **Ask about your data**: "what do I have planned on Friday?" reads your tasks, reminders, automations, playbook runs and planned posts.
- **Ask a plugin**: plugins add their own pages and answers. With Social: "my followers over the last seven days".
- **Anything else**: a request no page or data can answer becomes a card with its goal, the engine and what to deliver (a report, a dashboard or a web page). Confirm, and the agent starts.

When you talk inside an agent's conversation, your words go to that agent. Start with "Noyau" to ask Noyau instead.

## Privacy

- Plain dictation never leaves your server.
- Requests that are not a known command go to a model only if *Let Noyau use a model for other voice requests* is on in Settings. The model gets the names of your views and projects, and reads your tasks, reminders and agents only to answer.
- *Keep a log of voice commands* keeps commands, never dictation, for 30 days on your server. You can clear it at any time.

## For plugin authors

A plugin can declare deep links and read-only queries in the `contributes.voice` block of its manifest: they become assistant tools. See the [plugin guide](plugins-guide.md).
