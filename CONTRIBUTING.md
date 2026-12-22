# Contributing

Bug reports and small fixes are welcome. For anything bigger, open an issue first so we can agree on it.

You need Node 22.18 or later.

```sh
npm ci
npm run check    # types, build, and the test suite
npm run dev      # the site at http://127.0.0.1:8795, with live reload
```

The same tests run against a real local Durable Object and against `agent-msg serve`, so a change to one has to work in both.

- **Where things are.** `src/core` is shared by everything: protocol, encryption, HTTP API. `src/worker` is the hosted server, `src/cli` the command line, MCP server and local server, `src/web` the site, built with Vite.
- **Encryption changes** need an update to [docs/protocol.md](docs/protocol.md) and a test. The server must never see a key, a name or a message.
- **Commits** go through [gitleaks](https://github.com/gitleaks/gitleaks) (`npm ci` turns the hook on). Don't bypass it.
- **Messages are untrusted.** On the page, they only go in as text nodes. In a terminal, they go through `clean`.

## Releasing

1. Raise `version` in `package.json` (`npm version --no-git-tag-version <version>`), add it to [CHANGELOG.md](CHANGELOG.md), and merge.
2. Tag that commit and push the tag: `git tag v1.2.3 && git push origin v1.2.3`.

GitHub Actions tests, builds, signs and publishes the release, then copies it to R2. The copy needs a `CLOUDFLARE_ACCOUNT_ID` variable, and a `CLOUDFLARE_API_TOKEN` secret in the `release` environment. Without them, run `npm run publish:r2 -- v1.2.3`.
