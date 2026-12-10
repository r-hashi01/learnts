# Releasing @r-hashi01/learnts

For maintainers. Not shipped in the npm package (`files` in package.json does not list it).

The npm package is **`@r-hashi01/learnts`** (the unscoped `learnts` is refused by npm as too similar to
`learn_ts`). `v0.1.0` is a git tag only; the first version on npm is **0.1.1**. The workflows and
release scripts take the name from `package.json`; nothing else hard-codes it.

Pushing an annotated tag `v<version>` to GitHub runs [`.github/workflows/release.yml`](.github/workflows/release.yml).
If the package already exists on npm, the run publishes that version, authenticated by npm Trusted
Publishing (OIDC); no npm token is stored in the repository. If the package does not exist yet (the
first version, 0.1.1), the run only builds, checks and smoke-tests, skips publishing on purpose, and
lists the values the npm account owner's hand-made tarball must match. Every push to `main` and every
pull request runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

## Who pulls the lever (decided by the npm account owner)

| | mode | what makes a version public | trusted publisher allowed actions | repository variable |
|---|---|---|---|---|
| (a) | direct (default) | a maintainer pushes a `v*` tag | `npm publish` (and `npm stage publish`, always allowed) | none (`NPM_PUBLISH_MODE` unset or `publish`) |
| (b) | staged | the workflow stages it; the npm account owner approves it with 2FA | `npm stage publish` only (leave `npm publish` unticked) | `NPM_PUBLISH_MODE` = `stage` |

In (b) a pushed tag alone never makes anything public. Both modes use the same workflow; the setting
must match the trusted publisher: a direct `npm publish` against a stage-only trusted publisher is
refused (nothing is published), so set the variable before the first CI release.

## What the release workflow does

| job | credentials | runs when | what it does |
|---|---|---|---|
| `verify` | read-only | always | `scripts/release/guard.mjs` (below), `npm ci`, `npm run check`, `scripts/release/pack.mjs` (packs, checks sha512, name, version, file name and that every `exports` target is in the tarball), uploads the tarball |
| `smoke` | read-only | after `verify` | installs that tarball into an empty project on Node 18, 20, 22, 24; imports every subpath; runs a small fit |
| `first-publish` | none | package not on the registry (guard saw HTTP 404) | publishes nothing; the job summary lists commit, tarball name, file count, size, shasum and integrity for the hand-made first publish |
| `publish` | OIDC `id-token` only, environment `npm` | package on the registry | checks the tarball's sha512 is the one `verify` built, installs npm (sha512-checked), `npm publish <tarball>` (or `npm stage publish`) from an empty directory, reads the version back from the registry and compares the integrity and provenance |

`publish` runs only when the guard positively saw the package on the registry; if the registry cannot
be reached or answers with anything other than 200 or 404, the guard fails and nothing is published.

The guard stops the release before anything is built unless all of these hold:

- the tag is `v` + a SemVer version and is an **annotated** tag;
- `package.json` `version` equals the tag version, and the package is not `private`;
- the checked-out commit is the tag's commit and `GITHUB_SHA`, and it is on `main`; the tree is clean;
- `CHANGELOG.md` has a `## [<version>]` section;
- the version is not on the registry yet, and a non-prerelease is not lower than the current `latest`.

The publish job runs no project or dev-dependency code, so install scripts and test code never run
where the OIDC token can be minted. Its checkout is a non-cone sparse checkout of `scripts/release/`
only, and npm runs in an empty directory, so no `.npmrc` or `package.json` in the repository can
change what npm does there. What is published is byte-for-byte the tarball that was checked and
smoke-tested; the job summary of `verify` shows its shasum and integrity.

Prereleases (`1.2.0-rc.1`) go to the `next` dist-tag; everything else to `latest`.

Repository variables (Settings > Secrets and variables > Actions > Variables), both optional:

- `NPM_PUBLISH_MODE`: `publish` (default) or `stage`; see "Who pulls the lever".
- `NPM_PROVENANCE`: `true` (default) or `false`. Provenance is requested explicitly, so if it cannot
  be generated the publish fails instead of going out without it. Set `false` only as a deliberate
  decision (see "When something fails").

## The repository is SHA-256

Object IDs are 64 hex characters. What this needs, and why it works:

- `actions/checkout` v6.0.3 or later. Older versions run a plain `git init` (SHA-1) and the fetch
  fails with `fatal: mismatched algorithms: client sha1; server sha256`. Since v6.0.3
  (actions/checkout#2439) it runs `git init --object-format=sha256` when `GITHUB_SHA` is 64 hex.
  The workflows pin v7.0.1 by commit. CI prints `object format: sha256`; the release summary shows it too.
- Git 2.30 or later locally (2.41+ to clone an empty SHA-256 repository).
- npm provenance records `GITHUB_SHA` as `gitCommit`; the in-toto spec allows a 64-hex SHA-256 there.
  Whether npm's registry accepts it is first seen with the first CI publish (0.1.2 or later).
- Any script or action that parses object IDs must accept both 40 and 64 hex. Do not infer the
  format from the length; use `git rev-parse --show-object-format`.

## First publish: 0.1.1, by hand (npm account owner, once)

npm can configure a trusted publisher only for a package that already exists, so 0.1.1 is published
by hand. Order:

1. A maintainer pushes `main` and the annotated tag `v0.1.1` (after the inspectors' PASS).
2. The `Release` run for `v0.1.1` must be green with the `publish` job **skipped** and the
   `first publish (by hand, not from CI)` job showing the values. (This run is also the first check
   of the SHA-256 checkout on GitHub.)
3. The npm account owner, logged in as `r-hashi01` (`npm whoami`), with Node 22 or 24:

```sh
git clone https://github.com/r-hashi01/learnts.git learnts-0.1.1 && cd learnts-0.1.1
git checkout --detach v0.1.1
git rev-parse HEAD     # must equal the commit in the Release run's first-publish summary
                       # (and: git ls-remote origin 'refs/tags/v0.1.1^{}')
npm ci
npm run check          # builds dist/; `npm pack` without it ships no dist/
node scripts/release/pack.mjs   # runs `npm pack` and checks it; prints the full values:
# r-hashi01-learnts-0.1.1.tgz: 144 files, 108544 B
# shasum    18ee4d5a7d5e7ff8879d1d2fd066b2ed734417bb
# integrity sha512-T7XJIvtoYeOQgYlaejqLI/tAtWxkzcbO5VrNGvvgNR7c1eAOAPGEzmA/7uswrk6qQCMx6vEamNOLJH981gaR0A==
shasum r-hashi01-learnts-0.1.1.tgz        # independent check: 18ee4d5a7d5e7ff8879d1d2fd066b2ed734417bb
shasum -a 256 r-hashi01-learnts-0.1.1.tgz # 3f543ebd92fc53caa9952653a87b10e4b39f61220cf6a7043c594ccdfe979645
npm publish ./r-hashi01-learnts-0.1.1.tgz    # access public comes from publishConfig; 2FA prompt
```

Publish only if the commit, file count, size, shasum and integrity all equal the Release run's
first-publish summary (and the values above). If anything differs, stop and report; do not publish.

4. Read it back:

```sh
npm view @r-hashi01/learnts@0.1.1 dist.shasum dist.integrity    # same two values as above
node scripts/release/verify-published.mjs @r-hashi01/learnts 0.1.1 \
  sha512-T7XJIvtoYeOQgYlaejqLI/tAtWxkzcbO5VrNGvvgNR7c1eAOAPGEzmA/7uswrk6qQCMx6vEamNOLJH981gaR0A== false
```

0.1.1 has no provenance (it is not built in CI). From 0.1.2 on, releases go through the workflow.
Do not re-run the `v0.1.1` Release run after publishing by hand: its guard now fails ("already on the
registry"), which is expected and harmless.

## Trusted publisher (npm account owner, once)

Create it after 0.1.1 is on npm, **at most 2 days before the tag of the first CI release (0.1.2 or
later) is pushed**: a new trusted publisher expires if it is not used for a successful publish within
2 days. Tell the maintainer when it is created. In mode (b), also approve the staged version within
those 2 days (whether staging alone validates the configuration is not documented).

On npmjs.com: `@r-hashi01/learnts` > Settings > Trusted publishing > GitHub Actions:
owner `r-hashi01`, repository `learnts`, workflow `release.yml`, environment `npm`,
allowed actions: (a) tick `npm publish`; (b) leave `npm publish` unticked. Leave `npm dist-tag` unticked.
Or with npm 11.15+ (2FA required):

```sh
# (a) direct
npm trust github @r-hashi01/learnts --repo r-hashi01/learnts --file release.yml --env npm --allow-publish --allow-stage-publish
# (b) staged
npm trust github @r-hashi01/learnts --repo r-hashi01/learnts --file release.yml --env npm --allow-stage-publish
```

For (b), also set the repository variable `NPM_PUBLISH_MODE` = `stage` (Settings > Secrets and
variables > Actions > Variables) before pushing the tag.

After the first release through the workflow succeeds: `@r-hashi01/learnts` > Settings > Publishing
access > "Require two-factor authentication and disallow tokens", and revoke publish tokens that are
no longer used.

## Releasing a version (0.1.2 and later)

Only release a commit that the inspectors have judged PASS.

1. On `main`, with a clean tree, set the version without tagging:

   ```sh
   npm version 0.1.2 --no-git-tag-version
   ```

2. Add `## [0.1.2] - YYYY-MM-DD` to `CHANGELOG.md` (Keep a Changelog: Added / Changed / Fixed / Removed).
3. Run the checks and look at what would ship:

   ```sh
   npm run check
   node scripts/release/pack.mjs      # file count, size, shasum, integrity
   ```

4. Commit (`Release 0.1.2`), push `main`, and wait for CI to pass on that commit.
5. Make sure the trusted publisher exists and is less than 2 days old if it has never been used.
6. Tag the same commit with an annotated tag, run the guard locally, then push only that tag:

   ```sh
   git fetch origin
   git tag -a v0.1.2 -m "@r-hashi01/learnts 0.1.2"
   node scripts/release/guard.mjs v0.1.2    # same checks as the workflow, including the registry
   git push origin refs/tags/v0.1.2
   ```

   If the guard fails here, the tag exists only locally: `git tag -d v0.1.2`, fix, and repeat.

7. Watch the `Release` run.
   - (a) When it is green, check <https://www.npmjs.com/package/@r-hashi01/learnts/v/0.1.2>
     (provenance is shown under the version).
   - (b) The run ends with the version staged. The npm account owner checks the staged tarball and
     approves it with 2FA:

     ```sh
     npm stage list @r-hashi01/learnts          # stage id of 0.1.2
     npm stage download <stage-id>              # then: shasum <downloaded .tgz>
     # the shasum must equal the one in the Release run's summary; otherwise: npm stage reject <stage-id>
     npm stage approve <stage-id>
     node scripts/release/verify-published.mjs @r-hashi01/learnts 0.1.2 <integrity from the run> true
     ```

Push `main` first, then the tag: the guard refuses a tag whose commit is not on `main`.
One tag per push (GitHub sends no push event when more than 3 tags are pushed at once).

## When something fails

Tags are never deleted or moved once pushed. A failed release leaves its tag in place; the fix goes
out under the next patch version.

| where | what happened | what to do |
|---|---|---|
| `verify` guard | version / tag / CHANGELOG mismatch, lightweight tag, not on `main` | Nothing was built or published. Fix on `main`, bump to the next patch version, tag again. |
| `verify` guard | registry lookup failed or returned an unexpected status | Nothing was published. Re-run the workflow when the registry is reachable. |
| `verify` check / pack, `smoke` | tests, build, dist, pack or install failed | Nothing was published. Fix, bump to the next patch version, tag again. |
| `publish` skipped, `first-publish` ran | the package is not on npm | Expected for 0.1.1 only (see "First publish"). For a later version it means the registry returned 404 for the package: check the name in package.json and the registry before doing anything. |
| `publish`: `ENEEDAUTH` / `E401` / `E403` before upload | trusted publisher does not match (owner, repo, workflow file `release.yml`, environment `npm`, allowed action vs `NPM_PUBLISH_MODE`), or the config expired before its first use | Fix the trusted publisher on npmjs.com (an expired one must be deleted and created again), then **Re-run failed jobs** on the same run: it publishes the same tarball. |
| `publish`: npm install check | the npm tarball's sha512 differs from `NPM_INTEGRITY` | Nothing was published. Do not edit the value to make it pass; check the registry's `npm/<version>` `dist.integrity` first. |
| `publish`: provenance / Sigstore error | provenance could not be generated or was rejected | Nothing was published. Decide whether to ship without provenance; if so set `NPM_PROVENANCE=false` and re-run failed jobs. Record the decision. |
| `publish`: version already exists | it was published by an earlier attempt | Check the registry; if its integrity equals the run's, it is done. |
| read-back check | registry integrity differs, or provenance missing | Stop. Do not re-run. Investigate; if the published version is wrong, `npm deprecate @r-hashi01/learnts@<v> "<reason>"` and release the next patch version. |
| after release | a bug in a published version | Never unpublish. Deprecate it and release a fix. |

Re-running the whole workflow (not just failed jobs) rebuilds the tarball; that is fine as long as
the guard still passes, because the build is reproducible (same commit, same lockfile).

Backports (a lower version after a higher one is `latest`) are refused by the guard and by npm.
Releasing one needs its own dist-tag; decide case by case.

## GitHub settings (recommended, repository owner)

- Settings > Environments > New environment `npm` (otherwise the first publish job creates it without
  protection) > Deployment branches and tags: "Selected branches and tags", add the tag rule `v*`.
- Settings > Rules > Rulesets > New tag ruleset, target `v*`, active: restrict updates and restrict
  deletions (tags are never moved or deleted). Optionally restrict creations, with the owner on the bypass list.
- Settings > Rules > Rulesets > New branch ruleset, target `main`: block force pushes, restrict deletions.
- Settings > Actions > General: Workflow permissions "Read repository contents and packages
  permissions"; "Allow GitHub Actions to create and approve pull requests" off. If offered,
  require actions to be pinned to a full-length commit SHA (all actions here are).

## Maintaining the workflows

- Actions are pinned by commit SHA (the action repositories are SHA-1, so 40 hex) with the version
  in a comment. To update, look up the new tag's commit (`git ls-remote https://github.com/actions/<name> refs/tags/<tag>`)
  and keep `actions/checkout` at v6.0.3 or later.
- `NPM_VERSION` and `NPM_INTEGRITY` in `release.yml` pin the npm used to publish; update both together
  (`https://registry.npmjs.org/npm/<version>` > `dist.integrity`). Trusted publishing needs npm 11.5.1+,
  `npm stage` 11.15.0+, OIDC dist-tags 11.21.0+ / 12.2.0+; npm 12 needs Node ^22.22.2 or ^24.15.0.
- The trusted publisher on npmjs.com names `release.yml` and environment `npm`. Renaming either
  breaks publishing until the trusted publisher is recreated. The registry keeps one trusted
  publisher per package via `npm trust` (the web page says up to 10); to replace one with the CLI,
  `npm trust list` then `npm trust revoke --id <id>` first.
- `npm pack --json` is an array in npm <= 11 and an object keyed by package name in npm 12;
  `scripts/release/pack.mjs` accepts both.
- Lint locally with [actionlint](https://github.com/rhysd/actionlint): `actionlint`.
- The release scripts run on Node 18+ without dependencies:
  `node scripts/release/guard.mjs v<version> [--offline]`, `node scripts/release/pack.mjs`,
  `node scripts/release/smoke.mjs <tarball>`,
  `node scripts/release/verify-published.mjs <name> <version> <integrity> <provenance>`.
  Behind an HTTP proxy, set `NODE_USE_ENV_PROXY=1` so their `fetch` uses it.
