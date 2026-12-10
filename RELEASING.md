# Releasing @r-hashi01/learnts

For maintainers. Not shipped in the npm package (`files` in package.json does not list it).

The npm package is **`@r-hashi01/learnts`** (the unscoped `learnts` is refused by npm as too similar to
`learn_ts`). `v0.1.0` is a git tag only; the first version on npm is **0.1.1**, published by hand.
The workflows and release scripts take the name from `package.json`; nothing else hard-codes it.

Pushing an annotated tag `v<version>` to GitHub runs [`.github/workflows/release.yml`](.github/workflows/release.yml).
The run builds, checks and smoke-tests the version and then **stages** it on npm (`npm stage publish`,
authenticated by npm Trusted Publishing, OIDC; no npm token is stored in the repository). A staged
version is not public: it goes public only when the npm account owner approves it with 2FA. A pushed
tag alone never makes anything public. Every push to `main` and every pull request runs
[`.github/workflows/ci.yml`](.github/workflows/ci.yml).

## Who pulls the lever

Decided by the npm account owner: **(b) staged**. The trusted publisher on npm allows only
`npm stage publish`, and the workflow stages by default, so no repository setting is needed for it.

| | mode | what makes a version public | trusted publisher allowed actions | `NPM_PUBLISH_MODE` (repository variable) |
|---|---|---|---|---|
| (b) **chosen** | staged | the npm account owner approves the staged version with 2FA | `npm stage publish` only | unset (default) or `stage` |
| (a) | direct | a maintainer pushes a `v*` tag | `npm publish` as well | `publish` |

The lever is on npm, not in this repository: with a stage-only trusted publisher, npm refuses a direct
`npm publish` from the workflow, so setting the variable to `publish` cannot make a version public by
itself; that run fails in the publish job and nothing is published. Any other value of the variable
fails the run before anything is built. Switching to (a) needs both: the trusted publisher allows
`npm publish`, and the variable is `publish`.

## What the release workflow does

| job | credentials | runs when | what it does |
|---|---|---|---|
| `verify` | read-only | always | checks the settings (`NPM_PUBLISH_MODE`, `NPM_PROVENANCE`), `scripts/release/guard.mjs` (below), `npm ci`, `npm run check`, `scripts/release/pack.mjs` (packs, checks sha512, name, version, file name and that every `exports` target is in the tarball), uploads the tarball; the summary shows commit, shasum, integrity and what the publish job will do |
| `smoke` | read-only | after `verify` | installs that tarball into an empty project on Node 18, 20, 22, 24; imports every subpath; runs a small fit |
| `publish` | OIDC `id-token`, environment `npm` | package on the registry | checks the tarball's sha512 is the one `verify` built, installs npm (sha512-checked), runs `npm stage publish <tarball>` (or `npm publish <tarball>` in mode (a)) from an empty directory; the summary lists the stage id, shasum and the commands for approving |
| `read-back` | read-only | mode (a) only, after `publish` | reads the version back from the registry: integrity, and the provenance statement (tarball digest, repository, workflow, tag, commit) |
| `first-publish` | none | only for `FIRST_NPM_VERSION` (0.1.1) while the package is not on the registry | publishes nothing; the summary lists the values for the hand-made first publish |

The publish job checks out nothing and runs no code from the repository: only the runner's tools, the
pinned actions and the pinned npm. So no install script, test or release script runs where the OIDC
token can be minted, and npm runs in an empty directory, where no `.npmrc` or `package.json` from the
repository can change what it does. What is staged or published is byte-for-byte the tarball that was
checked and smoke-tested.

In mode (b) the read-back runs after the approval, outside the workflow ("Releasing a version", step 5).

The guard stops the release before anything is built unless all of these hold:

- the tag is `v` + a SemVer version and is an **annotated** tag;
- `package.json` `version` equals the tag version, and the package is not `private`;
- the checked-out commit is the tag's commit and `GITHUB_SHA`, and it is on `main`; the tree is clean;
- `CHANGELOG.md` has a `## [<version>]` section;
- the registry answers for the package: 200 (it exists), or 404 **only** when the version is
  `FIRST_NPM_VERSION` (0.1.1). A 404 for any later version fails the run: 0.1.1 has not been published
  by hand yet, or the name in `package.json` is wrong. (Staging into a package that does not exist
  would also make npm publish a public placeholder `0.0.0-stage`.) Any other answer, or no answer, fails;
- the version is not on the registry yet, and a non-prerelease is not lower than the current `latest`.

Prereleases (`1.2.0-rc.1`) go to the `next` dist-tag; everything else to `latest`.

Repository variables (Settings > Secrets and variables > Actions > Variables), both optional and best
left unset:

- `NPM_PUBLISH_MODE`: unset or `stage` (default), or `publish`; see "Who pulls the lever".
- `NPM_PROVENANCE`: unset or `true` (default), or `false`. Provenance is requested explicitly, so if it
  cannot be generated the stage or publish fails instead of going out without it. Set `false` only as a
  deliberate decision (see "When something fails").

The variables are read once, by `verify`. After changing one, use **Re-run all jobs**; "Re-run failed
jobs" keeps the earlier `verify` outputs.

## The repository is SHA-256

Object IDs are 64 hex characters. What this needs, and why it works:

- `actions/checkout` v6.0.3 or later. Older versions run a plain `git init` (SHA-1) and the fetch
  fails with `fatal: mismatched algorithms: client sha1; server sha256`. Since v6.0.3
  (actions/checkout#2439) it runs `git init --object-format=sha256` when `GITHUB_SHA` is 64 hex.
  The workflows pin v7.0.1 by commit. CI prints `object format: sha256`; the release summary shows it too.
- Git 2.30 or later locally (2.41+ to clone an empty SHA-256 repository).
- npm provenance records `GITHUB_SHA` as `gitCommit`; the in-toto spec allows a 64-hex SHA-256 there.
  Whether npm's registry accepts it is first seen with 0.1.2 (the read-back checks `gitCommit`).
- Any script or action that parses object IDs must accept both 40 and 64 hex. Do not infer the
  format from the length; use `git rev-parse --show-object-format`.

## Inspected values (what a release is checked against)

Only a tarball the inspectors judged PASS is released, and the checks before publishing or approving
compare against **these** values, not only against what CI printed. For every version, the maintainer
copies the values from the inspectors' judgment into this table before the tag is pushed (RELEASING.md
is not in the package, so adding a row does not change the tarball). The maintainer compares the CI
run with them before asking the npm account owner for anything; the owner compares the downloaded
tarball with them before publishing or approving.

| version | commit judged | files | content sha256 (`gzip -dc <tgz> \| shasum -a 256`) | tarball as judged by the inspectors (reproduced with Node 22.23.5, npm 10.9.9) |
|---|---|---|---|---|
| 0.1.1 | `a26917ab6b5f…3850` (tag `v0.1.1`) | 144 | `dd0750a25dbeca2944b5c60da02bd56d50e136e7d819293141acdf5a4debb32d` | 108,544 B, shasum `18ee4d5a7d5e7ff8879d1d2fd066b2ed734417bb`, integrity `sha512-T7XJIvtoYeOQgYlaejqLI/tAtWxkzcbO5VrNGvvgNR7c1eAOAPGEzmA/7uswrk6qQCMx6vEamNOLJH981gaR0A==` |
| 0.1.2 | `f0ca708917ce…4d84b` (package files as in `b7bd1ca`) | 144 | `534fb22f44391ce57599403e5eab0af1e73a9d9570c337e0d7861156d20d8305` | 109,480 B, shasum `c2ad52d74cd3238a2301276cd9e396971b71c95f`, integrity `sha512-6cVsDNwhVEvDUevJX/hTw6kl8rz6gJIduk2PF3epjCdTNaUM5/PAQicJAPk1+zetU7cpQlYbp3Y+yFyg1ComQw==` |

Why two kinds of value: `npm pack` writes a tar (fixed dates, owners, modes; reproducible) and
gzips it with the zlib of the Node that runs npm. The gzip bytes, and so `shasum`, `integrity` and the
size, can differ between Node builds while the content is identical. Measured on 0.1.2 (f0ca708): Node
22.23.5 with npm 10.9.9 or 11.19.1 gives `c2ad52d7…` (109,480 B); a Node 24 linked to zlib 1.2.12, with
either npm, gives `7ebfaa0c1360693b20c7b82a71edda65c33cfa80` (108,898 B); the uncompressed tar is the
same (`534fb22f…`). The workflow packs on Node 24, ubuntu-24.04, so the run's shasum may or may not
equal the inspectors' (not yet seen on GitHub; the `v0.1.1` Release run's first-publish summary and
the `check (Node 24)` job of CI show the Linux values). Therefore:

- **Approve or publish only if** the tarball's `shasum` equals the run's (for a staged version) **and**
  its content sha256 equals the one in this table. When the shasum also equals the inspectors'
  shasum, the content check passes as well.
- If either differs, do not approve or publish (`npm stage reject <stage-id>`) and tell the maintainer.

The content sha256 is `gzip -dc <tgz> | shasum -a 256` of a tarball with exactly the inspected shasum
(last column). Anyone can recompute it from a clean clone of the judged commit:
`npm ci && npm run check && node scripts/release/pack.mjs`, then the command above on the tarball.

## First publish: 0.1.1, by hand (npm account owner, once)

npm can configure a trusted publisher only for a package that already exists, so 0.1.1 is published
by hand. Publishing is the only part the owner has to do; the maintainer does the rest.

1. (Done.) `main` and the annotated tag `v0.1.1` are on GitHub, and the `Release` run for `v0.1.1` is
   green with `publish` skipped and `first publish (by hand, not from CI)` showing the values CI built.
2. The npm account owner, logged in as `r-hashi01` (`npm whoami`), with **Node 22.14 or later** (22.23.5
   reproduces the inspected tarball byte for byte; Node 24 also works, see "Inspected values"):

```sh
git clone https://github.com/r-hashi01/learnts.git learnts-0.1.1 && cd learnts-0.1.1
git checkout --detach v0.1.1
git rev-parse HEAD     # a26917ab6b5f630a0b4d9c85413f98213ac4fb45692a6f062a6da3a8f5db3850
npm ci
npm run check          # builds dist/; `npm pack` without it ships no dist/
node scripts/release/pack.mjs   # runs `npm pack` and checks it; prints the full values:
# r-hashi01-learnts-0.1.1.tgz: 144 files, 108544 B
# shasum    18ee4d5a7d5e7ff8879d1d2fd066b2ed734417bb
# integrity sha512-T7XJIvtoYeOQgYlaejqLI/tAtWxkzcbO5VrNGvvgNR7c1eAOAPGEzmA/7uswrk6qQCMx6vEamNOLJH981gaR0A==
gzip -dc r-hashi01-learnts-0.1.1.tgz | shasum -a 256
# dd0750a25dbeca2944b5c60da02bd56d50e136e7d819293141acdf5a4debb32d  -
npm publish ./r-hashi01-learnts-0.1.1.tgz    # access public comes from publishConfig; 2FA prompt
```

   Publish only if the commit, the file count (144) and the content sha256 (`dd0750a2…`) are as
   above. With Node 22.23.5 the shasum, integrity and size are also as above; with another Node they
   may differ (gzip only; see "Inspected values"), which alone is no reason to stop. The same holds
   for the Release run's first-publish summary, which says the tarball must match every value there:
   those are the bytes CI built (Linux, Node 24), so its shasum, integrity and size may differ from
   yours; its commit and file count may not. If the commit, file count or content differs, stop and
   tell the maintainer; do not publish.

3. The maintainer reads it back (read-only; nothing for the owner to do). It checks the published
   bytes against the registry's metadata and their content against "Inspected values":

```sh
d="$(mktemp -d)" && curl -fsSL -o "$d/p.tgz" "$(npm view @r-hashi01/learnts@0.1.1 dist.tarball)"
gzip -dc "$d/p.tgz" | shasum -a 256    # dd0750a25dbeca2944b5c60da02bd56d50e136e7d819293141acdf5a4debb32d
node scripts/release/verify-published.mjs @r-hashi01/learnts 0.1.1 \
  "sha512-$(openssl dgst -sha512 -binary "$d/p.tgz" | openssl base64 -A)" false
```

0.1.1 has no provenance (it is not built in CI). From 0.1.2 on, releases go through the workflow
(next sections).
Do not re-run the `v0.1.1` Release run after publishing by hand: its guard now fails ("already on the
registry"), which is expected and harmless.

## npm on the owner's machine

Use **Node 22.14.0 or later** (npm's staged publishing needs it; docs.npmjs.com, "Staged publishing"),
or Node 24. `npm trust` and every `npm stage` command also need **npm 11.15.0 or later**. Node 22 bundles
npm 10 and Node 24 an npm 11.x that may be older (`npm stage` is then "Unknown command"). Check
`node --version` and `npm --version`; if npm is lower, run the commands through a pinned newer npm:

```sh
npx --yes npm@11.21.3 --version    # 11.21.3
npx --yes npm@11.21.3 stage list @r-hashi01/learnts
```

(npm 12 also works but needs Node ^22.22.2 or ^24.15.0.) The approval can also be done on npmjs.com
(avatar > Staged Packages), which shows each staged version's shasum; the content check ("Approving
a staged version") still needs the downloaded tarball.

## Trusted publisher (npm account owner, once)

Create it only when the maintainer says the release is ready ("Releasing a version", table step 3): 0.1.1
read back, `main` pushed with CI green, the guard passing for `v0.1.2`. Then tell the maintainer when
it was created: **the tag of 0.1.2 must be pushed, and the staged 0.1.2 approved, within 2 days**. A
new trusted publisher expires if it is not used for a successful publish within 2 days; whether a
stage alone counts is not documented, so approve within the same 2 days.

On npmjs.com: `@r-hashi01/learnts` > Settings > Trusted publishing > GitHub Actions:
owner `r-hashi01`, repository `learnts`, workflow `release.yml`, environment `npm`. Allowed actions:
leave `npm publish` and `npm dist-tag` **unticked** (`npm stage publish` is always allowed).
Or on the command line (2FA required):

```sh
npx --yes npm@11.21.3 trust github @r-hashi01/learnts --repo r-hashi01/learnts --file release.yml --env npm --allow-stage-publish
npx --yes npm@11.21.3 trust list @r-hashi01/learnts   # one entry: r-hashi01/learnts, release.yml, env npm, stage publish only
```

Without `--allow-publish`, a direct `npm publish` from the workflow is refused by npm.

After 0.1.2 is approved and read back: `@r-hashi01/learnts` > Settings > Publishing access >
"Require two-factor authentication and disallow tokens", and revoke publish tokens that are no longer
used. (Trusted publishing and staging keep working; they do not use tokens.)

## Releasing a version (0.1.2 and later)

Only release a commit whose package the inspectors have judged PASS, with its values in "Inspected
values". The npm account owner is asked only for what only the owner can do: publishing 0.1.1 by
hand, creating the trusted publisher, approving (or rejecting) the staged version with 2FA, and the
Publishing access setting. Everything else, including every read-only check, is the maintainer's.
The order keeps the 2-day clock of the new trusted publisher for the tag, the run and the approval:

| step | who | what |
|---|---|---|
| 1 | **npm account owner** | publishes 0.1.1 by hand ("First publish", step 2); can be done now |
| 2 | maintainer | reads 0.1.1 back ("First publish", step 3); pushes `main` with the release commit and waits for CI to pass; compares CI's tarball with "Inspected values"; tags `v0.1.2` locally and runs the guard |
| 3 | maintainer | tells the owner: ready, create the trusted publisher now |
| 4 | **npm account owner** | creates the trusted publisher, stage only ("Trusted publisher"), and tells the maintainer the time |
| 5 | maintainer | at once: pushes the tag `v0.1.2` |
| 6 | workflow | verify, smoke, `npm stage publish`; the run's summary shows the stage id and shasum |
| 7 | maintainer | compares the run with "Inspected values" and sends the owner the values to check |
| 8 | **npm account owner** | checks the staged tarball against those values and approves with 2FA, or rejects ("Approving a staged version") |
| 9 | maintainer | reads 0.1.2 back from the registry, including provenance and content |
| 10 | **npm account owner** | Publishing access: require 2FA and disallow tokens ("Trusted publisher", last paragraph) |

GitHub settings ("GitHub settings" below) are not a prerequisite for 0.1.2. The ones within the
guild's delegation should be in place before the tag is pushed if they can be.

The numbered steps below are the maintainer's part: step 1 comes before the table; steps 2, 3, 4
and 5 are table steps 2 and 3, 5, 7, and 9.

1. (Version, CHANGELOG, checks; already done for 0.1.2.) On `main`, with a clean tree:

   ```sh
   npm version 0.1.2 --no-git-tag-version
   # add "## [0.1.2] - YYYY-MM-DD" to CHANGELOG.md (Keep a Changelog)
   npm run check
   node scripts/release/pack.mjs      # file count, size, shasum, integrity
   ```

   The inspectors judge the package; add their values to "Inspected values" (one row per version).

2. Before the owner creates the trusted publisher (table steps 2 and 3):

   - 0.1.1 is on npm and reads back ("First publish", step 3).
   - The release commit differs from the judged commit only outside the package (for 0.1.2:
     `git diff --stat f0ca708 HEAD` lists only files such as `RELEASING.md` that are not in `files`
     and not build inputs).
   - Push `main` and wait for CI to pass on that commit. In the CI run, the `check (Node 24)` job's
     Pack summary shows the tarball built on Linux. Compare it with "Inspected values": same file
     count; shasum equal to the inspectors' or not. Equal means the Release run will very likely
     stage the inspectors' exact bytes; different means the gzip differs (see "Inspected values") and
     the owner's content check at the approval is what ties the staged tarball to the inspected one.
     Note which, for the message in step 4.
   - Tag the commit with an annotated tag and run the guard locally; do **not** push the tag yet:

   ```sh
   git fetch origin
   git tag -a v0.1.2 -m "@r-hashi01/learnts 0.1.2"
   node scripts/release/guard.mjs v0.1.2    # same checks as the workflow, including the registry
   ```

   If the guard fails, the tag exists only locally: `git tag -d v0.1.2`, fix, and repeat. In
   particular, while 0.1.1 is not on npm the guard fails with "not on the registry ... publish 0.1.1 by
   hand first". Then tell the owner the release is ready for the trusted publisher.

3. As soon as the owner says the trusted publisher exists (and it is less than 2 days old), push only
   the tag:

   ```sh
   git push origin refs/tags/v0.1.2
   ```

4. Watch the `Release` run. `verify` and `smoke` green, `publish` green with the step
   `npm stage publish @r-hashi01/learnts@0.1.2 (dist-tag latest)`, `read-back` and `first-publish`
   skipped. The `publish` job summary says "staged, not public" and lists stage id, commit, shasum,
   integrity, and commands. Before writing to the owner, compare:

   - the summary's commit is the tagged commit, and the file count in `verify`'s Pack summary is the
     inspected one (144 for 0.1.2);
   - the summary's shasum with the inspectors' shasum in "Inspected values", and with CI's shasum
     from step 2.

   Then send the owner: the run's URL, the stage id, the run's shasum, and the inspected content
   sha256 (for 0.1.2: `534fb22f44391ce57599403e5eab0af1e73a9d9570c337e0d7861156d20d8305`), and say
   whether the run's shasum equals the inspectors' shasum. If the commit or file count is wrong, do
   not ask for an approval: ask the owner to reject the stage id (`npm stage reject <stage-id>`), and
   release the next patch version after the cause is found.

5. After the approval, read it back (read-only):

   ```sh
   node scripts/release/verify-published.mjs @r-hashi01/learnts 0.1.2 <integrity> true \
     --repo r-hashi01/learnts --commit "$(git rev-parse 'v0.1.2^{commit}')" --ref refs/tags/v0.1.2 \
     --workflow .github/workflows/release.yml
   d="$(mktemp -d)" && curl -fsSL -o "$d/p.tgz" "$(npm view @r-hashi01/learnts@0.1.2 dist.tarball)"
   shasum "$d/p.tgz"                    # the run's shasum
   gzip -dc "$d/p.tgz" | shasum -a 256  # the inspected content sha256
   ```

   `<integrity>` is the run's. The script checks that the registry's integrity is the run's, and that
   the provenance statement's subject is this tarball and names this repository, workflow, tag and
   (64-hex) commit; the last two lines tie the published bytes to the run and their content to the
   inspected package. To also verify the Sigstore signatures, in an empty directory:
   `npm init -y >/dev/null && npm install @r-hashi01/learnts@0.1.2 && npm audit signatures`
   (it should report a verified registry signature and a verified attestation for the package).

Push `main` first, then the tag: the guard refuses a tag whose commit is not on `main`.
One tag per push (GitHub sends no push event when more than 3 tags are pushed at once).

## Approving a staged version (npm account owner)

Needs Node 22.14.0+ and npm 11.15.0+ ("npm on the owner's machine"), logged in as `r-hashi01`. The
values come from the maintainer's message (run URL, stage id, the run's shasum, the inspected content
sha256) and from "Inspected values" in this file:

```sh
npm stage list @r-hashi01/learnts       # one entry: id, version 0.1.2, tag latest, staged by, shasum
npm stage download <stage-id>           # writes r-hashi01-learnts-0.1.2-<stage-id>.tgz to the current directory
shasum r-hashi01-learnts-0.1.2-<stage-id>.tgz                     # = the run's shasum
gzip -dc r-hashi01-learnts-0.1.2-<stage-id>.tgz | shasum -a 256   # = the inspected content sha256:
                                        # 534fb22f44391ce57599403e5eab0af1e73a9d9570c337e0d7861156d20d8305 (0.1.2)
npm stage approve <stage-id>            # 2FA; the version goes public now
```

Approve only if the version and the dist-tag (`latest`) are as expected, the shasum equals the run's
(the run's summary shows it too), and the content sha256 equals the one in "Inspected values" (and in
the maintainer's message). If the run's shasum equals the inspectors' shasum (`c2ad52d7…` for 0.1.2),
the content check passes as well. The run's summary lists only the shasum check; the content check is
the one that ties the tarball to the inspected package, so do it too. If anything differs, do not
approve: `npm stage reject <stage-id>` (2FA) and tell the maintainer. On npmjs.com, the Staged Packages
tab shows the same list with shasums, and has Approve / Reject.

## Staging and provenance (what is known)

- `npm stage publish` is `npm publish` with a different last request: in npm 12.2.3,
  `lib/commands/stage/publish.js` subclasses `publish.js`, which runs the same OIDC token exchange and
  the same provenance step (`libnpmpublish` `buildMetadata`: with provenance on, it signs an SLSA
  provenance statement for the tarball's sha512 through Sigstore, using the job's GitHub OIDC
  identity, and attaches the bundle). Only the request differs: `POST /-/stage/package/<name>`
  instead of `PUT /<name>`. So provenance is generated and signed in CI, at stage time, and sent with
  the staged version. Because `NPM_CONFIG_PROVENANCE=true` is explicit, a failure to generate it fails
  the stage (nothing is staged), instead of npm's automatic mode silently skipping it.
- npm's docs (staged-publishing, trusted-publishers, `npm stage`) do not say whether the registry
  keeps the attestation through approval; the trusted publishers page says provenance is generated
  automatically for trusted publishing from a public repository, without distinguishing stage. This
  is checked after approval by step 5 of "Releasing a version" (provenance `true`): if the attestation
  is missing, it fails loudly.
- The provenance names the CI run that staged the version (tag, commit, workflow), not the approval.
- `gitCommit` in the statement is `GITHUB_SHA`, 64 hex here (SHA-256 repository); whether npm accepts
  that is first seen with 0.1.2.

## When something fails

Tags are never deleted or moved once pushed. A failed release leaves its tag in place; the fix goes
out under the next patch version. (A run that failed before anything was staged or published can be
re-run for the same tag; see the table.)

| where | what happened | what to do |
|---|---|---|
| `verify` settings | `NPM_PUBLISH_MODE` / `NPM_PROVENANCE` has another value | Nothing was built. Fix or delete the variable, then **Re-run all jobs**. |
| `verify` guard | version / tag / CHANGELOG mismatch, lightweight tag, not on `main` | Nothing was built or published. Fix on `main`, bump to the next patch version, tag again. |
| `verify` guard | "not on the registry ... is not the first npm version" (HTTP 404) | Nothing was built. 0.1.1 has not been published by hand yet, or the name in `package.json` is wrong. Once 0.1.1 is on npm, **Re-run all jobs** of the same run (the guard asks the registry again). |
| `verify` guard | registry lookup failed or returned an unexpected status | Nothing was published. Re-run all jobs when the registry is reachable. |
| `verify` check / pack, `smoke` | tests, build, dist, pack or install failed | Nothing was published. Fix, bump to the next patch version, tag again. |
| `publish`: `ENEEDAUTH` / `E401` / `E403` / `E404` before upload | the trusted publisher does not match (owner, repo, workflow file `release.yml`, environment `npm`), does not allow the action (a direct `npm publish` against the stage-only publisher), or expired before its first use | Nothing was staged or published. Fix the trusted publisher on npmjs.com (an expired one must be deleted and created again; the 2-day clock restarts) or the variable, then **Re-run failed jobs** (trusted publisher) or **Re-run all jobs** (variable). npm prints the reason of a failed token exchange only at `verbose` (`silly` for a missing `id-token` permission; npm 12.2.3 `lib/utils/oidc.js`), and the workflow runs npm at the default level; the runner's npm debug log is not kept. If the trusted publisher matches and it still fails, the reason needs `--loglevel verbose` on the npm line of `release.yml`: a workflow change, so it is inspected and goes out with the next patch version. |
| `publish`: tarball sha512 check, or the artifact cannot be downloaded | the tarball is not the one `verify` built, or (on "Re-run failed jobs") the earlier attempt's artifact is not available | Nothing was published. **Re-run all jobs**: it rebuilds the tarball (the build is reproducible) and checks it again. Whether a re-run attempt can read an earlier attempt's artifact is not documented by GitHub; the sha512 check makes either way safe. |
| `publish`: npm install check | the npm tarball's sha512 differs from `NPM_INTEGRITY` | Nothing was published. Do not edit the value to make it pass; check the registry's `npm/<version>` `dist.integrity` first. |
| `publish`: provenance / Sigstore error | provenance could not be generated or was rejected | Nothing was staged or published. Decide whether to ship without provenance; if so set `NPM_PROVENANCE=false`, **Re-run all jobs**, and record the decision. |
| `publish`: version already exists / already staged | an earlier attempt staged or published it | Check `npm stage list` and the registry; if the staged or published shasum equals the run's, continue from the approval or the read-back. |
| approval | the staged shasum differs from the run's, the content sha256 differs from "Inspected values", or the version or dist-tag is not the expected one | Do not approve. `npm stage reject <stage-id>` (owner, 2FA) and tell the maintainer. The maintainer finds the cause (a different content means the runner built a package other than the inspected one) and releases the next patch version after it is inspected. |
| read-back | registry integrity or shasum differs from the run's, the content sha256 differs from "Inspected values", provenance missing, or provenance names another build | Stop. Do not re-run. Investigate; if the published version is wrong, `npm deprecate @r-hashi01/learnts@<v> "<reason>"` and release the next patch version. If only the provenance is missing (the version is otherwise right), record it and decide whether to release the next patch with provenance. |
| after release | a bug in a published version | Never unpublish. Deprecate it and release a fix. |

Backports (a lower version after a higher one is `latest`) are refused by the guard and by npm.
Releasing one needs its own dist-tag; decide case by case.

## GitHub settings (gh commands)

Not run yet. They change repository settings only; **no secrets** are read or written. Each block can
be run again safely (it creates what is missing and leaves what is already right), and each has a
read-only check. REST endpoints as documented on docs.github.com (REST API: Actions variables, Actions
permissions, Deployment environments, Deployment branch policies, Repository rules), checked
2026-12-10.

Who runs which:

| block | setting | who |
|---|---|---|
| 0 | read-only check of account and repository | the guild |
| 1 | Actions variable `NPM_PUBLISH_MODE` | the guild (Actions settings are delegated) |
| 2 | environment `npm`, deployments only from `v*` tags | the guild (environments are delegated) |
| 3 | tag ruleset: `v*` tags cannot be moved or deleted | **not delegated** (see below) |
| 4 | branch ruleset: `main` cannot be force-pushed or deleted | **not delegated** (see below) |
| 5 | Actions: `GITHUB_TOKEN` read-only by default | the guild (Actions settings are delegated) |
| 6 | Actions: require actions pinned to a full SHA (optional) | the guild (Actions settings are delegated) |

The delegation to the guild covers the Actions, environment and Releases settings of the repository.
Rulesets (3 and 4) protect branches and tags, which is none of those, and with no bypass they also
bind the account owner. So the guild does not run 3 and 4: either the account owner runs them
(optional; they are not needed for any release), or the delegation is extended to rulesets first,
and then the guild runs them. Until then, the rules they would enforce are kept by practice: no
force push to `main`, tags are never moved or deleted ("When something fails").

Before running:

- `gh` 2.40 or later (for `gh auth token --user`), logged in to github.com as `r-hashi01` among its
  accounts (`gh auth status`). **The default gh account on the guild's machine is someone else.** Each
  block therefore runs in a subshell `( ... )` that first takes the token of `r-hashi01` once, stops if
  there is none or if it is not `r-hashi01` (otherwise gh would silently fall back to the default
  account), and exits at the first failing command (`set -eu`). Nothing outside the block changes.
- The token needs admin on `r-hashi01/learnts` (classic token or OAuth: the `repo` scope).
- The blocks work in bash and zsh. Run them in order, one block at a time; paste a whole block at once.
  A block that stops prints `stop: …` or gh's error, and changes nothing after that point.

**0. Account and repository** (read-only)

```sh
(
  set -eu
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)"; export GH_TOKEN
  [ -n "$GH_TOKEN" ] && [ "$(gh api user --jq .login)" = r-hashi01 ] || { echo "stop: no gh token of r-hashi01, or not r-hashi01"  >&2; exit 1; }
  gh api user --jq .login
  gh api repos/r-hashi01/learnts --jq '"\(.full_name) \(.visibility) admin=\(.permissions.admin)"'
)
# r-hashi01
# r-hashi01/learnts public admin=true
```

Stop if it prints anything other than shown.

**1. Variable `NPM_PUBLISH_MODE` (optional; best left unset)**

The workflow stages when the variable is unset, so nothing needs to be set for mode (b). Check that no
leftover value is there:

```sh
(
  set -eu
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)"; export GH_TOKEN
  [ -n "$GH_TOKEN" ] && [ "$(gh api user --jq .login)" = r-hashi01 ] || { echo "stop: no gh token of r-hashi01, or not r-hashi01"  >&2; exit 1; }
  gh api repos/r-hashi01/learnts/actions/variables --jq '.variables[] | "\(.name)=\(.value)"'
)
# no output, or only NPM_PUBLISH_MODE=stage / NPM_PROVENANCE=true
```

If `NPM_PUBLISH_MODE=publish` (or anything else) is listed, delete it:

```sh
(
  set -eu
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)"; export GH_TOKEN
  [ -n "$GH_TOKEN" ] && [ "$(gh api user --jq .login)" = r-hashi01 ] || { echo "stop: no gh token of r-hashi01, or not r-hashi01"  >&2; exit 1; }
  gh api -X DELETE repos/r-hashi01/learnts/actions/variables/NPM_PUBLISH_MODE
)
```

To make the choice explicit anyway (optional; creates or updates):

```sh
(
  set -eu
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)"; export GH_TOKEN
  [ -n "$GH_TOKEN" ] && [ "$(gh api user --jq .login)" = r-hashi01 ] || { echo "stop: no gh token of r-hashi01, or not r-hashi01"  >&2; exit 1; }
  if gh api repos/r-hashi01/learnts/actions/variables/NPM_PUBLISH_MODE --silent 2>/dev/null; then
    gh api -X PATCH repos/r-hashi01/learnts/actions/variables/NPM_PUBLISH_MODE -f name=NPM_PUBLISH_MODE -f value=stage
  else
    gh api -X POST repos/r-hashi01/learnts/actions/variables -f name=NPM_PUBLISH_MODE -f value=stage
  fi
)
```

**2. Environment `npm`: deployments only from `v*` tags**

The publish job uses environment `npm`, and the trusted publisher names it. Without this, any ref whose
workflow names the environment can deploy to it. No required reviewers: the approval on npm is the gate.

```sh
(
  set -eu
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)"; export GH_TOKEN
  [ -n "$GH_TOKEN" ] && [ "$(gh api user --jq .login)" = r-hashi01 ] || { echo "stop: no gh token of r-hashi01, or not r-hashi01"  >&2; exit 1; }
  # Create the environment, or switch it to "selected branches and tags", unless it already is.
  if [ "$(gh api repos/r-hashi01/learnts/environments/npm --jq '.deployment_branch_policy.custom_branch_policies' 2>/dev/null || true)" != true ]; then
    gh api -X PUT repos/r-hashi01/learnts/environments/npm --input - <<'JSON'
{"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
JSON
  fi
  # Add the tag rule v*, unless it is already there.
  if ! gh api repos/r-hashi01/learnts/environments/npm/deployment-branch-policies --jq '.branch_policies[] | select(.type == "tag" and .name == "v*") | .id' | grep -q .; then
    gh api -X POST repos/r-hashi01/learnts/environments/npm/deployment-branch-policies -f name='v*' -f type=tag
  fi
)
```

The `PUT` sends only `deployment_branch_policy` and runs only when the environment is missing or not
yet restricted; if the environment already exists with a wait timer or reviewers, look at the check
first (the docs do not say whether `PUT` keeps fields it is not sent).

```sh
(
  set -eu
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)"; export GH_TOKEN
  [ -n "$GH_TOKEN" ] && [ "$(gh api user --jq .login)" = r-hashi01 ] || { echo "stop: no gh token of r-hashi01, or not r-hashi01"  >&2; exit 1; }
  gh api repos/r-hashi01/learnts/environments/npm --jq '"\(.name) custom_branch_policies=\(.deployment_branch_policy.custom_branch_policies) rules=\([.protection_rules[]?.type])"'
  gh api repos/r-hashi01/learnts/environments/npm/deployment-branch-policies --jq '.branch_policies[] | "\(.type) \(.name)"'
)
# npm custom_branch_policies=true rules=["branch_policy"]
# tag v*            (exactly this one line)
```

**3. Tag ruleset: `v*` tags cannot be updated (moved, force-pushed) or deleted** (not delegated; see above)

Creating tags stays allowed. No bypass: the rule binds the repository owner too.

```sh
(
  set -eu
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)"; export GH_TOKEN
  [ -n "$GH_TOKEN" ] && [ "$(gh api user --jq .login)" = r-hashi01 ] || { echo "stop: no gh token of r-hashi01, or not r-hashi01"  >&2; exit 1; }
  id="$(gh api 'repos/r-hashi01/learnts/rulesets?targets=tag&includes_parents=false&per_page=100' --jq '.[] | select(.name == "release tags v*") | .id')"
  if [ -z "$id" ]; then method=POST; url=repos/r-hashi01/learnts/rulesets; else method=PUT; url="repos/r-hashi01/learnts/rulesets/$id"; fi
  gh api -X "$method" "$url" --input - <<'JSON'
{
  "name": "release tags v*",
  "target": "tag",
  "enforcement": "active",
  "bypass_actors": [],
  "conditions": { "ref_name": { "include": ["refs/tags/v*"], "exclude": [] } },
  "rules": [ { "type": "update" }, { "type": "deletion" } ]
}
JSON
)
```

If the listing fails, `set -e` stops the block before anything is created.

**4. Branch ruleset: `main` cannot be force-pushed or deleted** (not delegated; see above)

Normal (fast-forward) pushes to `main` stay allowed. No bypass.

```sh
(
  set -eu
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)"; export GH_TOKEN
  [ -n "$GH_TOKEN" ] && [ "$(gh api user --jq .login)" = r-hashi01 ] || { echo "stop: no gh token of r-hashi01, or not r-hashi01"  >&2; exit 1; }
  id="$(gh api 'repos/r-hashi01/learnts/rulesets?targets=branch&includes_parents=false&per_page=100' --jq '.[] | select(.name == "main: no force push, no deletion") | .id')"
  if [ -z "$id" ]; then method=POST; url=repos/r-hashi01/learnts/rulesets; else method=PUT; url="repos/r-hashi01/learnts/rulesets/$id"; fi
  gh api -X "$method" "$url" --input - <<'JSON'
{
  "name": "main: no force push, no deletion",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [],
  "conditions": { "ref_name": { "include": ["refs/heads/main"], "exclude": [] } },
  "rules": [ { "type": "non_fast_forward" }, { "type": "deletion" } ]
}
JSON
)
```

Check 3 and 4 (read-only; exactly one ruleset of each name):

```sh
(
  set -eu
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)"; export GH_TOKEN
  [ -n "$GH_TOKEN" ] && [ "$(gh api user --jq .login)" = r-hashi01 ] || { echo "stop: no gh token of r-hashi01, or not r-hashi01"  >&2; exit 1; }
  gh api 'repos/r-hashi01/learnts/rulesets?includes_parents=false&per_page=100' --jq '.[] | "\(.id) \(.target) \(.enforcement) \(.name)"'
  for id in $(gh api 'repos/r-hashi01/learnts/rulesets?includes_parents=false&per_page=100' --jq '.[].id'); do
    gh api "repos/r-hashi01/learnts/rulesets/$id" --jq '"\(.name): include=\(.conditions.ref_name.include) rules=\([.rules[].type]) bypass=\(.bypass_actors | length)"'
  done
  gh api repos/r-hashi01/learnts/rules/branches/main --jq '[.[].type]'
)
# <id> tag active release tags v*
# <id> branch active main: no force push, no deletion
# release tags v*: include=["refs/tags/v*"] rules=["update","deletion"] bypass=0
# main: no force push, no deletion: include=["refs/heads/main"] rules=["non_fast_forward","deletion"] bypass=0
# ["non_fast_forward","deletion"]   (the rules in force on main)
```

**5. Actions: `GITHUB_TOKEN` read-only by default; Actions cannot create or approve pull requests**

Both workflows already declare their permissions; this covers workflows added later.

```sh
(
  set -eu
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)"; export GH_TOKEN
  [ -n "$GH_TOKEN" ] && [ "$(gh api user --jq .login)" = r-hashi01 ] || { echo "stop: no gh token of r-hashi01, or not r-hashi01"  >&2; exit 1; }
  gh api -X PUT repos/r-hashi01/learnts/actions/permissions/workflow -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false
  gh api repos/r-hashi01/learnts/actions/permissions/workflow --jq '"\(.default_workflow_permissions) can_approve_pull_request_reviews=\(.can_approve_pull_request_reviews)"'
)
# read can_approve_pull_request_reviews=false
```

**6. Optional: require actions to be pinned to a full commit SHA** (all actions here are)

```sh
(
  set -eu
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)"; export GH_TOKEN
  [ -n "$GH_TOKEN" ] && [ "$(gh api user --jq .login)" = r-hashi01 ] || { echo "stop: no gh token of r-hashi01, or not r-hashi01"  >&2; exit 1; }
  cur="$(gh api repos/r-hashi01/learnts/actions/permissions --jq .allowed_actions)"
  [ -n "$cur" ] || { echo "stop: could not read allowed_actions" >&2; exit 1; }
  gh api -X PUT repos/r-hashi01/learnts/actions/permissions -F enabled=true -f allowed_actions="$cur" -F sha_pinning_required=true
  gh api repos/r-hashi01/learnts/actions/permissions --jq '"enabled=\(.enabled) allowed_actions=\(.allowed_actions) sha_pinning_required=\(.sha_pinning_required)"'
)
# enabled=true allowed_actions=all sha_pinning_required=true
```

## Maintaining the workflows

- Actions are pinned by commit SHA (the action repositories are SHA-1, so 40 hex) with the version
  in a comment. To update, look up the new tag's commit with
  `git ls-remote https://github.com/actions/<name> refs/tags/<tag> 'refs/tags/<tag>^{}'`: for an
  annotated tag the plain ref is the tag object and the `^{}` line is the commit, which is what
  `uses:` must pin; for a lightweight tag only the plain line is printed and it is the commit.
  Keep `actions/checkout` at v6.0.3 or later.
- The gzip bytes of a packed tarball depend on the zlib of the Node that ran `npm pack`, not on npm
  ("Inspected values"). The workflows pack on Node 24 (`verify`; CI's `check (Node 24)`). Changing that
  Node line can change the shasum of later releases (never their content); the content sha256 in
  "Inspected values" stays the check.
- `NPM_VERSION` and `NPM_INTEGRITY` in `release.yml` pin the npm used to publish; update both together
  (`https://registry.npmjs.org/npm/<version>` > `dist.integrity`). Trusted publishing needs npm 11.5.1+,
  `npm stage` 11.15.0+, OIDC dist-tags 11.21.0+ / 12.2.0+; npm 12 needs Node ^22.22.2 or ^24.15.0.
- `FIRST_NPM_VERSION` in `release.yml` is the only version the guard lets through while the package is
  not on the registry (0.1.1). Leave it; it has no effect once the package exists.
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
  `node scripts/release/verify-published.mjs <name> <version> <integrity> <provenance> [--repo ...] [--commit ...] [--ref ...] [--workflow ...]`.
  Behind an HTTP proxy, set `NODE_USE_ENV_PROXY=1` so their `fetch` uses it.
