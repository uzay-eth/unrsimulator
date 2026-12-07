# Contributing to UNR Simulator

Thanks for your interest in contributing to UNR Simulator! Please read these guidelines before opening an issue or pull request.

By participating in this project, you agree to abide by the [Code of Conduct](CODE_OF_CONDUCT.md).

## Local Development Setup

You need **Node.js 24+** and **npm**. No private accounts, credentials, or external services are required.

```sh
npm ci
npm run dev        # client dev server at http://127.0.0.1:5173/
```

To test multiplayer features locally, start the presence server in a second terminal:

```sh
npm run server     # ws://127.0.0.1:8510/ws
```

Then open `http://127.0.0.1:5173/?server=ws://127.0.0.1:8510/ws`.

## Testing and Building Before You Open a PR

Run the test suite and a production build locally and include the results in your pull request description:

```sh
npm test
npm run build
VITE_PRESENCE_URL=wss://unrsimulator.com/ws npm run build
```

If you touch `server/ambient/corpus/`, also run the corpus lint:

```sh
node server/ambient/talk/lint.mjs
```

If you touch `public/real/` or `ASSETS.md`, `npm run build` automatically verifies every asset checksum and transfer budget (`tools/real/assets.mjs` and `tools/real/budgets.mjs`).

## Pull Request & Review Rules

- **Maintainers review every PR:** All pull requests — including from outside contributors — require maintainer review and approval before merge into `main`.
- **Nothing deploys from a PR:** Pull requests run automated read-only CI checks (`npm ci`, `npm test`, and the public build) only. Nothing is deployed to production from a pull request or fork.
- **Keep PRs focused:** One clear change per PR. Explain *why* the change is needed, summarize what changed, and list the tests/checks you ran.
- **Respect existing contracts:** See [`docs/ENGINE-API.md`](docs/ENGINE-API.md), [`docs/PROTOCOL.md`](docs/PROTOCOL.md), [`docs/WORLD-FORMAT.md`](docs/WORLD-FORMAT.md), and [`docs/SAFETY.md`](docs/SAFETY.md) before changing cross-module interfaces.

## Security & Privacy Rules

- **No secrets anywhere:** Never post API keys, passwords, SMTP credentials, session tokens, private keys, `.env` files, or private personal data in GitHub issues, pull requests, screenshots, logs, or commits.
- **Report security vulnerabilities privately:** Do **not** open a public issue for security bugs, anti-cheat bypasses, or privacy concerns. Follow [`SECURITY.md`](SECURITY.md) and email `hi@canuzay.com`.

## Assets, Licensing, and Trademarks

- **Code licence:** Contributions to source code are licensed under the project's [MIT License](LICENSE). Original artwork and documentation are licensed under [CC BY 4.0](LICENSE-ASSETS.md).
- **Third-party assets:** Only contribute third-party models, textures, or data that are freely redistributable in a public repository under permissive licences (e.g., CC0 1.0, MIT, Public Domain) compatible with [`LICENSE-ASSETS.md`](LICENSE-ASSETS.md). Record full provenance (source URL, author, licence, transformations, and SHA-256) in [`ASSETS.md`](ASSETS.md) and [`THIRD-PARTY.md`](THIRD-PARTY.md).
- **No official university marks:** UNR Simulator is an independent fan project. Do **not** add official University of Nevada, Reno logos, seals, wordmarks, mascots, or trademarked athletics artwork.
- **No real student/staff personal data:** Do not include real student or staff email addresses, private chat logs, or personal details in code, fixtures, or documentation.
