# Security Policy

## Reporting a Vulnerability

Please report security vulnerabilities, privacy issues, or abuse/anti-cheat bypasses **privately** by emailing:

- **hi@canuzay.com**

**Do not open a public GitHub issue or pull request** for a suspected security vulnerability.

## What to Include

To help us reproduce and fix the issue quickly, please include:

- A clear description of the vulnerability and its potential impact.
- Affected files, endpoints, or protocol messages (if known).
- Minimal steps to reproduce against a **local** development instance (`npm run dev` / `npm run server`).
- Any suggested fix or mitigation (optional).

Please never include real user data, third-party credentials, or live account tokens in your report.

## Testing Guidelines

- Test exclusively against your own local instance (`127.0.0.1`).
- Do **not** run denial-of-service floods, credential stuffing, email-code spraying, or automated exploitation against any live public deployment (such as `unrsimulator.com`).

## Response Process

- We aim to acknowledge receipt within **3 business days**.
- We will investigate, confirm severity, and coordinate a fix before any public disclosure.
- Once a fix is released, we are happy to credit reporters who wish to be acknowledged.

## Scope

In scope:
- Browser client security (XSS, Content Security Policy bypasses, unsafe rendering of untrusted server/player strings).
- Presence server (`server/`): WebSocket/HTTP handling, authentication and session handling, rate limits, moderation controls, database/file permissions, SMTP/mail client handling, and hunt integrity checks.
- Build and CI workflows.

Out of scope:
- Issues requiring physical/root access to a self-hosted server.
- Intentional design trade-offs documented in [`docs/SAFETY.md`](docs/SAFETY.md) (such as the public off-season hunt seed `unr-hunt-1` when no season is active).
