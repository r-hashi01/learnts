# Releasing learnts

For maintainers. Not shipped in the npm package (`files` in package.json does not list it).

Pushing an annotated tag `v<version>` to GitHub publishes that version to npm through
[`.github/workflows/release.yml`](.github/workflows/release.yml), authenticated by npm Trusted
Publishing (OIDC). No npm token is stored in the repository. Every push to `main` and every pull
request runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

## What the release workflow does

| job | credentials | what it does |
|---|---|---|
| `verify` | read-only | `scripts/release/guard.mjs` (below), `npm ci`, `npm run check`, `npm pack`, checks every `exports` target is in the tarball, uploads the tarball |
| `smoke` | read-only | installs that tarball into an empty project on Node 18, 20, 22, 24; imports every subpath; runs a small fit |
| `publish` | OIDC `id-token` only, environment `npm` | checks the tarball's sha512 is the one `verify` built, installs a pinned npm, `npm publish <tarball>` (or `npm stage publish`), reads the version back from the registry and compares the integrity and provenance |

The guard stops the release before anything is built unless all of these hold:

- the tag is `v` + a SemVer version and is an **annotated** tag;
- `package.json` `version` equals the tag version, and the package is not `private`;
- the checked-out commit is the tag's commit and `GITHUB_SHA`, and it is on `main`;
- `CHANGELOG.md` has a `## [<version>]` section;
- the version is not on the registry yet, and a non-prerelease is not lower than the current `latest`.

The publish job runs no project or dev-dependency code, so install scripts and test code never run
where the OIDC token can be minted. What is published is byte-for-byte the tarball that was checked
and smoke-tested; the job summary of `verify` shows its shasum and integrity.

Prereleases (`1.2.0-rc.1`) go to the `next` dist-tag; everything else to `latest`.

Repository variables (Settings > Secrets and variables > Actions > Variables), both optional:

- `NPM_PUBLISH_MODE`: `publish` (default) or `stage`. `stage` runs `npm stage publish`; the version
  goes live only after a maintainer approves it with 2FA (npmjs.com > Staged Packages, or
  `npm stage approve <stage-id>`).
- `NPM_PROVENANCE`: `true` (default) or `false`. Provenance is requested explicitly, so if it cannot
  be generated the publish fails instead of going out without it. Set `false` only as a deliberate
  decision (see "When something fails").

## The repository is SHA-256

Object IDs are 64 hex characters. What this needs, and why it works:

- `actions/checkout` v6.0.3 or later. Older versions run a plain `git init` (SHA-1) and the fetch
  fails with `fatal: mismatched algorithms: client sha1; server sha256`. Since v6.0.3
  (actions/checkout#2439) it runs `git init --object-format=sha256` when `GITHUB_SHA` is 64 hex.
  The workflows pin v7.0.1 by commit.
- Git 2.30 or later locally (2.41+ to clone an empty SHA-256 repository).
- npm provenance records `GITHUB_SHA` as `gitCommit`; the in-toto spec allows a 64-hex SHA-256 there.
- Any script or action that parses object IDs must accept both 40 and 64 hex. Do not infer the
  format from the length; use `git rev-parse --show-object-format`.

## Releasing a version

Only release a commit that the inspector has judged PASS.

1. On `main`, with a clean tree, set the version without tagging:

   ```sh
   npm version 0.1.1 --no-git-tag-version
   ```

2. Add `## [0.1.1] - YYYY-MM-DD` to `CHANGELOG.md` (Keep a Changelog: Added / Changed / Fixed / Removed).
3. Run the checks and look at what would ship:

   ```sh
   npm run check
   npm pack --dry-run
   ```

4. Commit (`Release 0.1.1`), push `main`, and wait for CI to pass on that commit.
5. Tag the same commit with an annotated tag, run the guard locally, then push only that tag:

   ```sh
   git fetch origin
   git tag -a v0.1.1 -m "learnts 0.1.1"
   node scripts/release/guard.mjs v0.1.1    # same checks as the workflow, including the registry
   git push origin refs/tags/v0.1.1
   ```

   If the guard fails here, the tag exists only locally: `git tag -d v0.1.1`, fix, and repeat.

6. Watch the `Release` run. When it is green, check
   <https://www.npmjs.com/package/learnts/v/0.1.1> (provenance is shown under the version).
   In stage mode, approve the staged version with 2FA.

Push `main` first, then the tag: the guard refuses a tag whose commit is not on `main`.
One tag per push.

## When something fails

Tags are never deleted or moved once pushed. A failed release leaves its tag in place; the fix goes
out under the next patch version.

| where | what happened | what to do |
|---|---|---|
| `verify` guard | version / tag / CHANGELOG mismatch, lightweight tag, not on `main` | Nothing was built or published. Fix on `main`, bump to the next patch version, tag again. |
| `verify` check, `smoke` | tests, build, dist or install failed | Nothing was published. Fix, bump to the next patch version, tag again. |
| `publish`: `ENEEDAUTH` / `E401` / `E403` before upload | trusted publisher does not match (owner, repo, workflow file `release.yml`, environment `npm`, allowed action), or the config expired before its first use | Fix the trusted publisher on npmjs.com, then **Re-run failed jobs** on the same run: it publishes the same tarball. |
| `publish`: provenance / Sigstore error | provenance could not be generated or was rejected | Nothing was published. Decide whether to ship without provenance; if so set `NPM_PROVENANCE=false` and re-run failed jobs. Record the decision. |
| `publish`: version already exists | it was published by an earlier attempt | Check the registry; if its integrity equals the run's, it is done. |
| read-back check | registry integrity differs, or provenance missing | Stop. Do not re-run. Investigate; if the published version is wrong, `npm deprecate learnts@<v> "<reason>"` and release the next patch version. |
| after release | a bug in a published version | Never unpublish. Deprecate it and release a fix. |

Re-running the whole workflow (not just failed jobs) rebuilds the tarball; that is fine as long as
the guard still passes, because the build is reproducible (same commit, same lockfile).

Backports (a lower version after a higher one is `latest`) are refused by the guard and by npm.
Releasing one needs its own dist-tag; decide case by case.

## First publish (0.1.0, done once by the npm account owner)

npm can configure a trusted publisher only for a package that already exists, and `v0.1.0` points at
a commit that predates this workflow, so 0.1.0 is published by hand from a clean checkout of the tag:

```sh
git clone https://github.com/r-hashi01/learnts.git learnts-0.1.0 && cd learnts-0.1.0
git checkout --detach v0.1.0
git rev-parse HEAD     # 7a31cba432d1c829590b467b4cea5022c11d9c5a195248ea75c7a1bd4052b46f
npm ci
npm run check          # builds dist/; `npm pack` without it ships no dist/
npm pack               # learnts-0.1.0.tgz: 144 files, 108357 B
shasum learnts-0.1.0.tgz   # 43024138b4cfd9c7b64f4421ae2de92c1b408b15
npm publish ./learnts-0.1.0.tgz --access public
```

0.1.0 has no provenance (it is not built in CI). From 0.1.1 on, releases go through the workflow.

## Trusted publisher (once, by the npm account owner)

Create it after 0.1.0 is on npm and **no more than 2 days before the first tag push**: a new trusted
publisher expires if it is not used for a successful publish within 2 days. Configurations created
after 2026-09-03 allow only `npm stage publish` unless direct publishing is ticked.

On npmjs.com: learnts > Settings > Trusted publishing > GitHub Actions: owner `r-hashi01`,
repository `learnts`, workflow `release.yml`, environment `npm`, allowed actions: `npm publish` and
`npm stage publish`. Or with npm 11.15+ (2FA required):

```sh
npm trust github learnts --repo r-hashi01/learnts --file release.yml --env npm --allow-publish --allow-stage-publish
```

After the first release through the workflow succeeds: learnts > Settings > Publishing access >
"Require two-factor authentication and disallow tokens", and revoke publish tokens that are no longer used.

## Maintaining the workflows

- Actions are pinned by commit SHA (the action repositories are SHA-1, so 40 hex) with the version
  in a comment. To update, look up the new tag's commit (`git ls-remote https://github.com/actions/<name> refs/tags/<tag>`)
  and keep `actions/checkout` at v6.0.3 or later.
- `NPM_VERSION` in `release.yml` pins the npm used to publish. Trusted publishing needs npm 11.5.1+,
  `npm stage` 11.15.0+, OIDC dist-tags 11.21.0+ / 12.2.0+; npm 12 needs Node ^22.22.2 or ^24.15.0.
- The trusted publisher on npmjs.com names `release.yml` and environment `npm`. Renaming either
  breaks publishing until the trusted publisher is recreated.
- Lint locally with [actionlint](https://github.com/rhysd/actionlint): `actionlint`.
- The release scripts run on Node 18+ without dependencies:
  `node scripts/release/guard.mjs v<version> [--offline]`, `node scripts/release/smoke.mjs <tarball>`.
  Behind an HTTP proxy, set `NODE_USE_ENV_PROXY=1` so their `fetch` uses it.
