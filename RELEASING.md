# Releasing `pitchapi` to npm

## Trusted publishing, no token

Uploads go through npm's trusted publisher. npm trusts `release.yml` running on
`pitchapi/sdk-typescript` and exchanges that job's OIDC token for a short-lived
publish credential, so there is no npm token in the repository, in CI secrets, or
on any machine. Losing a laptop cannot block a release, and there is nothing to
rotate.

Setup, once, on npmjs.com → the `pitchapi` package → Settings → Trusted
publishing → GitHub Actions:

| Field | Value |
|---|---|
| Organization | `pitchapi` |
| Repository | `sdk-typescript` |
| Workflow filename | `release.yml` |
| Environment | `npm` |
| Allowed actions | `npm stage publish` **and** `npm publish` |

Three things bite here and none of them fail until publish time:

- **Allowed actions.** Configurations created after 2026-09-03 default to staged
  publishing only. Direct `npm publish` is refused until that box is ticked.
- **Expiry.** A new trusted publisher must complete one successful publish within
  **two days**, or it expires and cannot be edited — only deleted and recreated.
- **Repository match.** npm requires `repository.url` in `package.json` to match
  the GitHub repository exactly. That is why it is set, and it must stay set.

A trusted-publisher publish generates the provenance statement automatically, so
there is no `--provenance` flag in the workflow. npm only does it for a public
repository publishing a public package, which this is. The provenance is the
reason the repository is public at all: it ties the tarball to this workflow and
this commit, and puts that link on the package page.

## If you need to publish by hand

There is no stored token, so a local upload means creating one deliberately:
npmjs.com → Access Tokens → generate a **granular** token scoped to `pitchapi`
with read and write, publish, then revoke it. Break-glass only; the routine is a
tag.

The account's 2FA is a passkey on a phone (npm no longer accepts new
authenticator-app setups), which has three consequences:

- **Run `npm publish` in a real terminal.** npm only offers the browser 2FA link
  when stdin and stdout are a TTY; from a script, CI, or an editor's embedded
  shell it fails with `EOTP` and asks for a code a passkey account does not have.
- **Open the printed links on the phone**, not with ENTER. The passkey lives
  there.
- **Publishing is staged.** The upload answers `202` and the version waits under
  npmjs.com → Staged Packages until a maintainer approves it with 2FA.

```bash
npm ci
npm run gen && git diff --exit-code -- src/generated   # types current with the spec
npm pack --dry-run                                     # inspect the file list
npm publish --access public                            # prepublishOnly verifies first
```

`prepublishOnly` runs the typecheck, the tests, the build, `publint` and `attw`,
so a broken package cannot be published from this directory.

Verify before telling anyone — `--prefer-online`, because npm caches package
metadata for a few minutes:

```bash
cd "$(mktemp -d)" && npm init -y && npm i --prefer-online pitchapi@latest
node -e 'import("pitchapi").then(m => console.log(m.VERSION))'
```

## What the published package does and does not say

`package.json` carries `repository` and `bugs` pointing at the public repository
and its issue tracker. `homepage` points at `pitchapi.dev`.

Keep these true:

- `author` is the organisation, not a person, and carries no email.
- `files` lists what ships explicitly (`dist`, `README.md`, `LICENSE`), so a file
  dropped into this directory later — notes, this runbook — does not ship by
  accident. Run `npm pack --dry-run` to see the exact contents.

The maintainer username on npm is public, and so is the account **email**: the
registry metadata (`npm view pitchapi maintainers`) carries it, and every version
records it permanently as its publisher. Keep the account on the role address
`sdk@pitchapi.dev`, never a personal one — changing it later does not rewrite
versions already published.

## Releasing

1. Bump `version` in `package.json` **and** `VERSION` in `src/version.ts`. The
   tests fail when the two disagree, and `VERSION` is what the client reports as
   its `User-Agent`.
2. Commit, tag, push:

   ```bash
   git tag v0.1.4
   git push origin v0.1.4
   ```

`release.yml` refuses to publish when the tag disagrees with `package.json`.

## When the API changes

The response types are generated from `openapi/openapi.yaml`, a copy of the spec
in the API repository. After the contract changes, re-copy that file here, run
`npm run gen`, and commit both it and `src/generated/` — CI regenerates and fails
when the committed types differ. A new endpoint also needs its method in
`src/client.ts`, a row in the README, and an entry in the docs site's
`SDK_NAMESPACES_TS`.

## If something is wrong after publish

An npm version is immutable. `npm unpublish` works only within 72 hours and the
number can never be reused, so fix forward: bump the version and publish again.
`npm deprecate pitchapi@<version> "<reason>"` marks a bad release.
