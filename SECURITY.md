# Security Policy

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report security issues privately to **[contact@getnoyau.com](mailto:contact@getnoyau.com)** with:
- A clear description of the vulnerability and affected component (`server/`, `relay/`, `src/`, `bin/`, or mobile/desktop).
- Minimal reproduction steps or proof-of-concept.

We aim to acknowledge reports within 48 hours and coordinate a fix before public disclosure.

## Security Architecture Highlights

- **Per-user Linux sandboxing**: Non-admin profiles run agents inside `bwrap` + Landlock namespaces with restricted filesystem visibility ([`docs/securite-multi-utilisateurs.md`](docs/securite-multi-utilisateurs.md)).
- **Encrypted Project Vault**: Secrets and key files are encrypted on disk and injected without printing plaintext values in agent logs.
- **No Telemetry**: Noyau sends zero analytics or usage telemetry by default.
