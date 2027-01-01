# One browser per project

A project can have a Google Chrome of its own, with its own data folder (`<data>/project-browsers/<project>`, mode 0700). It is created from the Project browser tab of the project page (`/?view=projects&project=<id>&tab=browser`), from the project's settings or from its Comments page; the person signs in to it themselves, on any of the social networks listed there. A computer that cannot have one says what is missing.

- Comments, account checks and the social sites that project's agents open through screen control go to it; other sites open as before, unless the project sends every page there. A project without one is unchanged.
- A window is the project's by its process and that process's `--user-data-dir`, never by its title. The signed Mac helper is not involved.
- No agent acts in another project's browser. A comment is typed and sent only in its own project's, and only in a page the agent opened.
- Empty project browsers are closed before another opens; those still holding pages stay, three at most, and each opens only if free memory stays above the floor once it is loaded. One is asked to quit (SIGTERM, after reading the process again) only once it has no window anywhere, hidden and minimized ones included.
- A Chrome window whose owner cannot be read while a project browser runs is not acted in.
- No account is switched: the wrong account is refused, with the browser to sign in to.

## What it does not protect

- The data folder is refused to Claude agents (deny rules and the PreToolUse guard) and is left out of backups and copies. Agents already running when Noyau is updated get the rules at their next start. This guards against mistakes, not against a hostile program running as the same user. Codex, Gemini and the other engines have no such rule.
- Two Chrome share one application identity: a link clicked elsewhere, or the Dock icon, may reach a project's browser. Not yet tried.
