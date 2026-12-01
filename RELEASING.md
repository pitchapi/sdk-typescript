# Releasing `pitchapi` to npm

## Provenance

The first releases used a granular token with `NPM_CONFIG_PROVENANCE=false`,
because the source lived in a private repository: a provenance statement renders
the repository, its owner and the workflow file publicly on the package page, and
that repository was meant to stay unlinked from the package.

That constraint is gone. The source is public at
[`github.com/pitchapi/sdk-typescript`](https://github.com/pitchapi/sdk-typescript),
and provenance is now worth having twice over: it is a signed statement that the
tarball was built from this repository by this workflow, and it puts a
verifiable link to the code beside the download.

So `release.yml` publishes with `--provenance` from CI, with `id-token: write`.
It cannot be turned on from a laptop — `npm publish --provenance` outside CI
fails or silently drops the attestation, which is why a manual upload from here
still needs `NPM_CONFIG_PROVENANCE=false`. Check the package's settings on
npmjs.com too: "Require provenance" should stay **on**.

## What the published package does and does not say

`package.json` carries `repository` and `bugs` pointing at the public repository
and its issue tracker, which is the point — the npm page links back to code the
reader can check. `homepage` points at `pitchapi.dev`.

Keep these true:

- `author` is the organisation, not a person, and carries no email.
- `files` lists what ships explicitly (`dist`, `README.md`, `LICENSE`), so a
  file dropped into this directory later — notes, this runbook — does not ship
  by accident. Run `npm pack --dry-run` to see the exact contents.

The maintainer username on npm is public, and so is the account **email**:
the registry metadata (`npm view pitchapi maintainers`) carries it, and every
version records it permanently as its publisher. Keep the account on the role
address `sdk@pitchapi.dev`, never a personal one — changing it later does not
rewrite versions already published.

## Publishing by hand

The account's 2FA is a passkey on a phone (npm no longer accepts new
authenticator-app setups). Three things follow from that:

- **Run `npm publish` in a real terminal.** npm only offers the browser 2FA
  link when stdin and stdout are a TTY; from a script, CI, or an editor's
  embedded shell it fails with `EOTP` and asks for a code a passkey account
  does not have.
- **Open the printed links on the phone**, not with ENTER. The passkey lives
  there; a desktop browser without Bluetooth pairing cannot reach it.
- **Publishing is staged.** The upload answers `202` and the version waits under
  npmjs.com → Staged Packages until a maintainer approves it with 2FA. Until
  then `npm install pitchapi` still resolves the previous `latest`. (The very
  first upload also published a `0.0.0-stage` placeholder.)

```bash
npm ci
npm run gen && git diff --exit-code -- src/generated   # types current with the spec
npm pack --dry-run                                     # inspect the file list
npm login                                              # open the link on the phone
npm publish --access public                            # prepublishOnly verifies first
# then approve the staged version on npmjs.com
```

`prepublishOnly` runs the typecheck, the tests, the build, `publint` and
`attw`, so a broken package cannot be published from this directory.

Verify before telling anyone — `--prefer-online`, because npm caches package
metadata for a few minutes and will otherwise hand back the previous version:

```bash
cd "$(mktemp -d)" && npm init -y && npm i --prefer-online pitchapi@latest
node -e 'import("pitchapi").then(m => console.log(m.VERSION))'
```

## Later releases, from CI

Create a **granular access token** on npmjs.com scoped to the `pitchapi`
package with read and write access, and add it as the repository secret
`NPM_TOKEN` (in the `npm` environment). Tokens that bypass 2FA are being
withdrawn and publish-capable tokens are short-lived, so expect to rotate it,
and expect a CI publish to land as a staged version that still needs approval
on npmjs.com. `release.yml` attaches a provenance statement, so the repository
must stay public. Then:

1. Bump `version` in `package.json` **and** `VERSION` in `src/version.ts`. The
   tests fail when the two disagree, and `VERSION` is what the client reports
   as its `User-Agent`.
2. Commit, tag, push:

   ```bash
   git tag v0.1.4
   git push origin v0.1.4
   ```

The workflow refuses to publish when the tag disagrees with `package.json`.

## When the API changes

The response types are generated from `openapi/openapi.yaml`, a copy of the
spec in the API repository. After the contract changes, re-copy that file here,
run `npm run gen`, and commit both it and `src/generated/` — CI regenerates and
fails when the committed types differ. A new endpoint also needs its method in `src/client.ts`, a
row in the README, and an entry in the docs site's `SDK_NAMESPACES_TS`.

## If something is wrong after publish

An npm version is immutable. `npm unpublish` works only within 72 hours and the
number can never be reused, so fix forward: bump the version and publish again.
`npm deprecate pitchapi@<version> "<reason>"` marks a bad release.
