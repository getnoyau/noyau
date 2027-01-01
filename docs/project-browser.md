# One browser per project

A project can have a Google Chrome of its own, with its own data folder (`<data>/project-browsers/<project>`, mode 0700). It is created from the project's settings; the person signs in to it themselves.

- Every page that project's agents open through screen control goes to it, comments and account checks included. A project without one is unchanged.
- A window is the project's by its process and that process's `--user-data-dir`, never by its title. The signed Mac helper is not involved.
- No agent acts in another project's browser. A comment is typed and sent only in its own project's, and only in a page the agent opened.
- One project browser is open at a time, and none when free memory is low. It is asked to quit (SIGTERM, after reading the process again) once it holds no window.
- No account is switched: the wrong account is refused, with the browser to sign in to.

## What it does not protect

- The data folder is refused to Claude agents (deny rules and the PreToolUse guard) and is left out of backups and copies. This guards against mistakes, not against a hostile program running as the same user. Other engines have no such rule.
- Two Chrome share one application identity: a link clicked elsewhere, or the Dock icon, may reach a project's browser. Not yet tried.
