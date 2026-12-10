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
| `verify` | read-only | always | checks the settings (`NPM_PUBLISH_MODE`, `NPM_PROVENANCE`), `scripts/release/guard.mjs` (below), `npm ci`, `npm run check`, `scripts/release/pack.mjs` (packs, checks sha512, name, version, file name and that every `exports` target is in the tarball, prints the content sha256 and the notice `pack values`), uploads the tarball; the summary shows commit, shasum, integrity and what the publish job will do |
| `smoke` | read-only | after `verify` | installs that tarball into an empty project on Node 18, 20, 22, 24; imports every subpath; runs a small fit |
| `publish` | OIDC `id-token`, environment `npm` | package on the registry | checks the tarball's sha512 is the one `verify` built, installs npm (sha512-checked), runs `npm stage publish <tarball>` (or `npm publish <tarball>` in mode (a)) from an empty directory; the notice `staged, not public` has the stage id, shasum, commit and dist-tag, and the summary lists the commands for approving |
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
size, can differ between Node builds while the content is identical. What decides it is which zlib
the Node binary uses, not the npm or Node version: the official Node builds (nodejs.org, which is also
what `actions/setup-node` installs) bundle their own zlib, while a Node built against the operating
system's zlib (Homebrew's Node on macOS) uses that one. Measured on 0.1.2 (f0ca708): Node 22.23.5
(bundled zlib 1.3.1-e00f703; npm 10.9.9 or 11.19.1) and the official Node 24.24.0 and 24.22.2 (x64)
give `c2ad52d7…` (109,480 B); Homebrew's Node 24.22.2 (arm64, system zlib 1.2.12), with either npm, gives
`7ebfaa0c1360693b20c7b82a71edda65c33cfa80` (108,898 B); the uncompressed tar is the same
(`534fb22f…`) in every case. The workflows pack on the official Node 24 of `setup-node` on
ubuntu-24.04, and for 0.1.1 that gave exactly the inspectors' bytes: the notice `first publish by
hand` of the `v0.1.1` Release run (run 48475138879, job 148909053618, read through the REST API on
2026-12-10) gives shasum `18ee4d5a7d5e7ff8879d1d2fd066b2ed734417bb` and integrity
`sha512-T7XJIvtoYeOQgYlaejqLI/tAtWxkzcbO5VrNGvvgNR7c1eAOAPGEzmA/7uswrk6qQCMx6vEamNOLJH981gaR0A==`,
the inspectors' 0.1.1 values in the table. So the run's shasum is expected to equal the inspectors'
for later versions too; for 0.1.2 it is first seen in the notice `pack values` of CI's
`check (Node 24)` job on the release commit ("Releasing a version", step 2). A tarball
packed on the owner's machine with Homebrew's Node will have another shasum; that alone is no reason
to stop. Therefore:

- **Approve or publish only if** the tarball's `shasum` equals the run's (for a staged version) **and**
  its content sha256 equals the one in this table. When the shasum also equals the inspectors'
  shasum, the content check passes as well.
- If either differs, do not approve or publish (the owner's blocks print `STOP` and do neither; reject
  the stage with the reject block in "Approving a staged version") and tell the maintainer.

The content sha256 is `gzip -dc <tgz> | shasum -a 256` of a tarball with exactly the inspected shasum
(last column). Anyone can recompute it from a clean clone of the judged commit:
`npm ci && npm run check && node scripts/release/pack.mjs`, then the command above on the tarball.
From 0.1.2's release commit on, `pack.mjs` prints it as well (`content   <sha256>`, computed with
Node's zlib; on GitHub Actions also in the notice `pack values`).

## Blocks the npm account owner pastes

The owner's blocks below ("First publish", "npm on the owner's machine", "Trusted publisher",
"Approving a staged version") are written to be pasted, as they are, into Terminal on macOS, whose
interactive shell is zsh (bash works too). So:

- They contain **no comments**. Interactive zsh does not treat `#` as a comment (its
  `interactivecomments` option is off by default): a `# …` becomes arguments of the command before it.
  The values to compare with are written in the text around each block, never inside it.
- The one step that cannot be undone (`npm publish`, `npm stage approve`) runs **only if the checks
  before it pass, in the same command**: `if <checks>; then <step>; else echo "STOP: …"; fi`. If a check
  fails, the block prints `STOP: …` and publishes or approves nothing. Do not run the step by hand after
  a `STOP`; tell the maintainer.
- That step is always the **last line** of its block, so its 2FA prompt reads the code from the
  keyboard and not from the rest of the paste. Paste one block at a time and wait until it has
  finished before pasting the next.
- Values that change per release (stage id, the run's shasum) are set once, at the top of the block,
  by the maintainer before sending it.

No `sh` block in this file contains `#`, a backquote or `!`, the maintainer's and the guild's
included, so any of them can be pasted into an interactive shell. (Checked by pasting them into
`zsh -f -i` and `bash --norc -i` with npm, npx and gh-guild replaced by stubs: the approval and the first
publish run only when every check passes, and print `STOP` for a wrong shasum, a different content,
a trailing or second gzip member, a truncated tarball, another version, another commit or npm
account, a failed download, or an unfilled stage id.)

## First publish: 0.1.1, by hand (npm account owner, once)

npm can configure a trusted publisher only for a package that already exists, so 0.1.1 is published
by hand. Publishing is the only part the owner has to do; the maintainer does the rest.

1. (Done.) `main` and the annotated tag `v0.1.1` are on GitHub, and the `Release` run for `v0.1.1` is
   green with `publish` skipped and `first publish (by hand, not from CI)` showing the values CI built.
2. The npm account owner, logged in as `r-hashi01`, with **Node 22.14 or later** (22.23.5 reproduces
   the inspected tarball byte for byte; Node 24 also works, see "Inspected values"), in a directory
   where `learnts-0.1.1` does not exist yet, pastes block A, waits for it to finish, then pastes
   block B.

   Block A builds and packs (it changes nothing on npm):

```sh
git clone https://github.com/r-hashi01/learnts.git learnts-0.1.1 && cd learnts-0.1.1 && git checkout --detach v0.1.1 && npm ci && npm run check && node scripts/release/pack.mjs
git rev-parse HEAD
gzip -dc r-hashi01-learnts-0.1.1.tgz | shasum -a 256
```

   It ends with these lines (the commit, then the content sha256; with Node 22.23.5 the shasum,
   integrity and size from `pack.mjs` are also exactly these):

   - `r-hashi01-learnts-0.1.1.tgz: 144 files, 108544 B`
   - `shasum    18ee4d5a7d5e7ff8879d1d2fd066b2ed734417bb`
   - `integrity sha512-T7XJIvtoYeOQgYlaejqLI/tAtWxkzcbO5VrNGvvgNR7c1eAOAPGEzmA/7uswrk6qQCMx6vEamNOLJH981gaR0A==`
   - `a26917ab6b5f630a0b4d9c85413f98213ac4fb45692a6f062a6da3a8f5db3850`
   - `dd0750a25dbeca2944b5c60da02bd56d50e136e7d819293141acdf5a4debb32d  -`

   `npm run check` builds `dist/` (`npm pack` without it ships no `dist/`); `pack.mjs` runs `npm pack`
   and prints the full values.

   Block B checks the npm account, the commit and the content sha256, and publishes only if all three
   are right (2FA prompt; `access public` comes from `publishConfig`):

```sh
f=r-hashi01-learnts-0.1.1.tgz
commit=a26917ab6b5f630a0b4d9c85413f98213ac4fb45692a6f062a6da3a8f5db3850
content=dd0750a25dbeca2944b5c60da02bd56d50e136e7d819293141acdf5a4debb32d
if [ "$(npm whoami)" = r-hashi01 ] && [ "$(git rev-parse HEAD)" = "$commit" ] && gzip -t "$f" && [ "$(gzip -dc "$f" | shasum -a 256 | cut -c1-64)" = "$content" ]; then npm publish "./$f"; else echo "STOP: account, commit or content differs; nothing was published. Tell the maintainer."; fi
```

   The content sha256 is what ties the tarball to the inspected package; the commit makes sure it
   was built from `v0.1.1`. The shasum, integrity and size are not checked here: with a Node other
   than 22.23.5 they may differ (gzip only; see "Inspected values"), which alone is no reason to
   stop. The same holds for the Release run's first-publish summary, which says the tarball must match
   every value there: those are the bytes CI built (Linux, Node 24), so its shasum, integrity and size
   may differ from yours; its commit and file count may not. If block B prints `STOP`, do not publish
   by hand; tell the maintainer.

3. The maintainer reads it back (read-only; nothing for the owner to do). It checks the published
   bytes against the registry's metadata and their content against "Inspected values":

```sh
d="$(mktemp -d "${TMPDIR:-/tmp}/learnts.XXXXXX")" && curl -fsSL -o "$d/p.tgz" "$(npm view @r-hashi01/learnts@0.1.1 dist.tarball)" && node scripts/release/verify-published.mjs @r-hashi01/learnts 0.1.1 "sha512-$(openssl dgst -sha512 -binary "$d/p.tgz" | openssl base64 -A)" false && shasum "$d/p.tgz" && [ "$(gzip -dc "$d/p.tgz" | shasum -a 256 | cut -c1-64)" = dd0750a25dbeca2944b5c60da02bd56d50e136e7d819293141acdf5a4debb32d ] && echo "read-back OK: content is the inspected 0.1.1" || echo "STOP: read-back failed"
```

   It ends with `read-back OK: content is the inspected 0.1.1`. Note the published shasum (with the
   owner's Node 22.23.5 it is `18ee4d5a…`).

0.1.1 has no provenance (it is not built in CI). From 0.1.2 on, releases go through the workflow
(next sections).
Do not re-run the `v0.1.1` Release run after publishing by hand: its guard now fails ("already on the
registry"), which is expected and harmless.

## npm on the owner's machine

Use **Node 22.14.0 or later** (npm's staged publishing needs it; docs.npmjs.com, "Staged publishing"),
or Node 24. `npm trust` and every `npm stage` command also need **npm 11.15.0 or later**. Node 22 bundles
npm 10 and Node 24 an npm 11.x that may be older (`npm stage` is then "Unknown command"). To see what
is installed:

```sh
node --version
npm --version
```

The blocks for the trusted publisher run a pinned npm through `npx --yes npm@11.21.3`, whatever npm is
installed. The approval block picks by itself: the installed `npm` if it is 11.15.0 or later, otherwise
`npx --yes npm@11.21.3`. (npm 12 also works but needs Node ^22.22.2 or ^24.15.0.) The approval can
also be done on npmjs.com (avatar > Staged Packages), which shows each staged version's shasum; the
content check ("Approving a staged version") still needs the downloaded tarball, so use the block.

## Trusted publisher (npm account owner, once)

Create it only when the maintainer says the release is ready ("Releasing a version", table step 3): 0.1.1
read back, `main` pushed with CI green and read by the maintainer, the guard passing for `v0.1.2`.
Then tell the maintainer when it was created: **the tag of 0.1.2 must be pushed, and the staged 0.1.2
approved, within 2 days**. A new trusted publisher expires if it is not used for a successful publish
within 2 days; whether a stage alone counts is not documented, so approve within the same 2 days.

On npmjs.com: `@r-hashi01/learnts` > Settings > Trusted publishing > GitHub Actions:
owner `r-hashi01`, repository `learnts`, workflow `release.yml`, environment `npm`. Allowed actions:
leave `npm publish` and `npm dist-tag` **unticked** (`npm stage publish` is always allowed).
Or on the command line: paste this line alone (2FA prompt),

```sh
npx --yes npm@11.21.3 trust github @r-hashi01/learnts --repo r-hashi01/learnts --file release.yml --env npm --allow-stage-publish
```

then this one, which should list exactly one entry: repository `r-hashi01/learnts`, file
`release.yml`, environment `npm`, stage publish only:

```sh
npx --yes npm@11.21.3 trust list @r-hashi01/learnts
```

Without `--allow-publish`, a direct `npm publish` from the workflow is refused by npm.

After 0.1.2 is approved and read back: `@r-hashi01/learnts` > Settings > Publishing access >
"Require two-factor authentication and disallow tokens", and revoke publish tokens that are no longer
used. (Trusted publishing and staging keep working; they do not use tokens.)

## Releasing a version (0.1.2 and later)

Only release a commit whose package the inspectors have judged PASS, with its values in "Inspected
values". The npm account owner is asked only for what only the owner can do: publishing 0.1.1 by
hand, creating the trusted publisher, approving (or rejecting) the staged version with 2FA, and the
Publishing access setting. Everything else, including every read-only check and reading the Actions
runs, is the maintainer's. The order keeps the 2-day clock of the new trusted publisher for the tag,
the run and the approval:

| step | who | what |
|---|---|---|
| 1 | **npm account owner** | publishes 0.1.1 by hand ("First publish", step 2); can be done now |
| 2 | maintainer | reads 0.1.1 back ("First publish", step 3); pushes `main` with the release commit, waits for CI to pass and **reads the notice `pack values` of CI's `check (Node 24)` job** ("Reading a run", blocks 1 and 3; this is the rehearsal for steps 7 and 9: if the run cannot be read, stop here); compares it with "Inspected values"; tags `v0.1.2` locally and runs the guard |
| 3 | maintainer | tells the owner: ready, create the trusted publisher now |
| 4 | **npm account owner** | creates the trusted publisher, stage only ("Trusted publisher"), and tells the maintainer the time |
| 5 | maintainer | at once: pushes the tag `v0.1.2` |
| 6 | workflow | verify, smoke, `npm stage publish`; the publish job's notice `staged, not public` has the stage id |
| 7 | maintainer | reads the run's annotations ("Reading a run": `verify`'s `pack values` with commit, file count, shasum and content; the publish job's stage id), compares it with "Inspected values", fills in the approval block and sends it to the owner |
| 8 | **npm account owner** | pastes the approval block: it checks the staged tarball and approves with 2FA only if the checks pass, otherwise prints `STOP` ("Approving a staged version") |
| 9 | maintainer | reads 0.1.2 back from the registry, including provenance and content (needs nothing from the run) |
| 10 | **npm account owner** | Publishing access: require 2FA and disallow tokens ("Trusted publisher", last paragraph) |

The GitHub settings ("GitHub settings" below) were put in place by the guild on 2026-12-10 and read
back. They are not a prerequisite for 0.1.2's steps, but they apply to its run: only a `v*` tag can
deploy to the environment `npm`, the tag cannot be moved or deleted, and `main` cannot be
force-pushed.

### Reading a run (maintainer)

The guild reads GitHub Actions runs through the REST API with `gh-guild` (`~/.local/bin/gh-guild`; see
"How the guild runs them"). It can read check runs, jobs (step names and conclusions) and a job's
**annotations**: the `::notice`, `::warning` and `::error` lines its steps print. It **cannot read job
logs** (`gh-guild` refuses `actions/jobs/<id>/logs` as a download) or artifacts, and the job summaries
(the tables on the run's page) are not in the REST API at all. So every value the maintainer compares
is in an annotation, and nothing here asks the owner to read a run:

| run | job | annotation (title) | values in the message |
|---|---|---|---|
| CI (`ci.yml`, push to `main`) | `check (Node 24)` | notice `pack values` | `commit=… tarball=… files=… size=… shasum=… content=… integrity=…` |
| Release (`release.yml`, tag) | `verify` | notice `pack values` | the same, for the tarball that is staged |
| Release | `publish` | notice `staged, not public`; also a warning `stage id not found` if npm printed none | `stage_id=…` (`none` if npm printed none) `shasum=… commit=… dist-tag=…` |
| Release (0.1.1 only) | `first publish (by hand, not from CI)` | notice `first publish by hand` | shasum and integrity of the tarball CI built |
| any | a failed step | error `release guard` or `pack` (from the scripts), or GitHub's own `Process completed with exit code …` | the reason, where a script printed one |

`pack values` is printed by `scripts/release/pack.mjs` from 0.1.2's release commit on (it was added
after the inspected `f0ca708`). `commit=` is `GITHUB_SHA` (in the Release run, the tag's commit, which
the guard has checked against the tag and `main`); `content=` is the sha256 of the uncompressed tar,
the value in "Inspected values". CI runs of earlier commits have no such notice: the run of `8338aa8`
(48486300196, `check (Node 24)` = job 148945923446) has no annotations at all. So 0.1.2 is compared on
the CI run of the release commit itself (table step 2), and on its Release run (step 7).

`gh-guild`'s answers are cut off (`http.client.IncompleteRead`, nothing on stdout, exit status 1)
when they are larger than a few KB: on 2026-12-10 from about 5 KB up, and one workflow run is about
13 KB. So the blocks below never list workflow runs: they ask for one check run per request
(`per_page=1`), a single job, or a job's annotations, narrow the output with `--jq`, and try each
request up to three times (`ghr`). If a request still fails, run the block again. All of them are
read-only. Run them in a clone of the repository with the release commit checked out (`main` at the
commit that is tagged); replace `JOB_ID` with an id that block 1 prints.

Block 1: every job of the commit, from CI and from the Release run. A check run's id is its job's
id; `run=` is the workflow run, which tells CI's `smoke (Node N)` jobs from the Release run's.

```sh
ghr() { gh-guild api "$@" 2>/dev/null || gh-guild api "$@" 2>/dev/null || gh-guild api "$@"; }
sha="$(git rev-parse HEAD)"
n="$(ghr "repos/r-hashi01/learnts/commits/$sha/check-runs?filter=all&per_page=1" --jq .total_count)"
i=1; while [ "$i" -le "$n" ]; do ghr "repos/r-hashi01/learnts/commits/$sha/check-runs?filter=all&per_page=1&page=$i" --jq '.check_runs[] | "\(.id) run=\(.details_url | split("/")[-3]) \(.status) \(.conclusion) annotations=\(.output.annotations_count) \(.name)"'; i=$((i+1)); done
```

For the commit of `v0.1.1` it printed 14 lines (CI and Release), among them
`148909053618 run=48475138879 completed success annotations=1 first publish (by hand, not from CI)`.
CI is green when its seven jobs (`check (Node 20|22|24)`, `smoke (Node 18|20|22|24)`, one run id) are
`completed success`. The Release run is green when `verify`, its four `smoke` jobs and `publish` are,
and `read-back` and `first publish (by hand, not from CI)` are `completed skipped`. A job that is
still waiting for another may not be listed yet; run the block again when the run has finished.

Block 2: one job: workflow, run, attempt, branch or tag, commit, conclusion, steps, then all its
annotations.

```sh
ghr() { gh-guild api "$@" 2>/dev/null || gh-guild api "$@" 2>/dev/null || gh-guild api "$@"; }
job=JOB_ID
ghr "repos/r-hashi01/learnts/actions/jobs/$job" --jq '"\(.workflow_name) run=\(.run_id) attempt=\(.run_attempt) \(.head_branch) \(.head_sha) \(.conclusion) \(.name)", (.steps[] | "    \(.conclusion) \(.name)")'
ghr "repos/r-hashi01/learnts/check-runs/$job/annotations?per_page=20" --jq '.[] | "\(.annotation_level) \(.title): \(.message)"'
```

Block 3: the `pack values` of CI's `check (Node 24)` job or of the Release run's `verify` job,
compared with the checked-out commit and with "Inspected values". The three lines after `job=` are
the inspected values of the version (here 0.1.2).

```sh
ghr() { gh-guild api "$@" 2>/dev/null || gh-guild api "$@" 2>/dev/null || gh-guild api "$@"; }
job=JOB_ID
files=144
content=534fb22f44391ce57599403e5eab0af1e73a9d9570c337e0d7861156d20d8305
judged_shasum=c2ad52d74cd3238a2301276cd9e396971b71c95f
sha="$(git rev-parse HEAD)"
v="$(ghr "repos/r-hashi01/learnts/check-runs/$job/annotations?per_page=20" --jq '.[] | select(.title == "pack values") | .message')"
printf '%s\n' "$v" | tr ' ' '\n'
case " $v " in *" commit=$sha "*" files=$files "*" content=$content "*) echo "pack values OK: commit, file count and content are the inspected ones" ;; *) echo "STOP: commit, file count or content differs, or there is no pack values notice" ;; esac
case " $v " in *" shasum=$judged_shasum "*) echo "shasum: equal to the inspectors' shasum" ;; *) echo "shasum: not the inspectors' shasum (gzip only if the content is OK; see Inspected values)" ;; esac
```

It prints the seven values one per line, then `pack values OK: …` or `STOP: …`, then whether the
shasum is the inspectors'.

Block 4: the publish job's stage id, shasum, commit and dist-tag (from its `staged, not public`
notice), and the warning if npm printed no stage id.

```sh
ghr() { gh-guild api "$@" 2>/dev/null || gh-guild api "$@" 2>/dev/null || gh-guild api "$@"; }
job=JOB_ID
ghr "repos/r-hashi01/learnts/check-runs/$job/annotations?per_page=20" --jq '.[] | select(.title | startswith("staged")) | .message | split(" ") | .[] | select(test("^(stage_id|shasum|commit|dist-tag)="))'
ghr "repos/r-hashi01/learnts/check-runs/$job/annotations?per_page=20" --jq '.[] | select(.title == "stage id not found") | "warning: \(.message)"'
```

It prints `stage_id=<uuid>` (or `stage_id=none`), `shasum=…`, `commit=…`, `dist-tag=latest`. (The
title is written `staged%2C not public` in `release.yml`, an escaped comma, because the properties of
a workflow command are separated by commas; the block matches any title that starts with `staged`.
This notice has not been seen on GitHub yet; 0.1.2 is its first run.)

If the run cannot be read (`gh-guild` refused, `api.github.com` not reachable, the answers stay cut
off, or the notice is missing), the guild does not ask the owner to read it: the maintainer stops at
that step and hands the problem to the guild's 聞き取り役 (intake), who arranges the access. The same
holds for a failed step whose reason is only in its log (npm's own errors in the publish job, for
example), since the guild cannot read logs. Table step 2 reads the CI run exactly this way **before**
the owner is asked for the trusted publisher, so a missing access stops the release before the 2-day
clock starts. Steps 7 and 9 do not depend on it for safety: the owner's approval block checks the
staged tarball against "Inspected values" by itself, and the read-back in step 9 uses the published
tarball, not the run.

### Steps (maintainer)

The numbered steps below are the maintainer's part: step 1 comes before the table; steps 2, 3, 4
and 5 are table steps 2 and 3, 5, 7, and 9.

1. (Version, CHANGELOG, checks; already done for 0.1.2.) On `main`, with a clean tree, bump the
   version, add `## [0.1.2] - YYYY-MM-DD` to `CHANGELOG.md` (Keep a Changelog), and check and pack
   (`pack.mjs` prints file count, size, shasum, integrity and the content sha256):

   ```sh
   npm version 0.1.2 --no-git-tag-version
   npm run check
   node scripts/release/pack.mjs
   ```

   The inspectors judge the package; add their values to "Inspected values" (one row per version).

2. Before the owner creates the trusted publisher (table steps 2 and 3):

   - 0.1.1 is on npm and reads back ("First publish", step 3).
   - The release commit differs from the judged commit only outside the package. For 0.1.2 the
     judged commit is `f0ca708`, and `git diff --name-only f0ca708 HEAD` lists exactly
     `.github/workflows/release.yml`, `RELEASING.md` and `scripts/release/pack.mjs`. None of them is
     packed (`files` is `dist`, `src`, `README.md`, `CHANGELOG.md`, `LICENSE`, and npm adds
     `package.json`), and none is a build input (`src`, `tsconfig*.json`, `package.json`,
     `package-lock.json`): the workflow and `pack.mjs` changes only add the values the guild reads
     ("Candidates for the next workflow change"), and the release inspector judges them with the
     release commit. Any other file in the list stops the release until the inspectors have judged it.
   - Push `main` and wait for CI to pass on that commit ("Reading a run", block 1: the seven CI jobs
     `completed success`). Run block 3 with the id of CI's `check (Node 24)` job: it must print
     `pack values OK` (the pushed commit, 144 files, the inspected content), and it says whether the
     shasum of the tarball built on Linux is the inspectors'. Equal means the Release run will very
     likely stage the inspectors' exact bytes; different means the gzip differs (see "Inspected
     values") and the owner's content check at the approval is what ties the staged tarball to the
     inspected one. Note which, and the shasum, for step 4.
     **If the run cannot be read, or block 3 prints `STOP`, stop here** and hand it to the 聞き取り役
     ("Reading a run"); do not go on to the trusted publisher.
   - Tag the commit with an annotated tag and run the guard locally (the same checks as the workflow,
     including the registry); do **not** push the tag yet:

   ```sh
   git fetch origin
   git tag -a v0.1.2 -m "@r-hashi01/learnts 0.1.2"
   node scripts/release/guard.mjs v0.1.2
   ```

   If the guard fails, the tag exists only locally: `git tag -d v0.1.2`, fix, and repeat. In
   particular, while 0.1.1 is not on npm the guard fails with "not on the registry ... publish 0.1.1 by
   hand first". Then tell the owner the release is ready for the trusted publisher.

3. As soon as the owner says the trusted publisher exists (and it is less than 2 days old), push only
   the tag:

   ```sh
   git push origin refs/tags/v0.1.2
   ```

4. Watch the `Release` run ("Reading a run", block 1, in the clone at the tagged commit, which is
   `main`'s): `verify`, its four `smoke` jobs and `publish` `completed success`, `read-back` and
   `first publish (by hand, not from CI)` `completed skipped`. Then compare (blocks 2 to 4):

   - `verify`, block 3 with its job id: `pack values OK`, that is, `commit=` is the tagged commit
     (`git rev-parse 'v0.1.2^{commit}'`, the same as `HEAD` here), the file count and the content are
     the inspected ones (144 and `534fb22f…` for 0.1.2); and its `shasum=` equals CI's from step 2
     (and the inspectors', or not, as in step 2);
   - `publish`, block 4 with its job id: `stage_id=<uuid>`, `shasum=` the `verify` shasum, `commit=`
     the tagged commit, `dist-tag=latest`; block 2 with its job id shows the step
     `npm stage publish @r-hashi01/learnts@0.1.2 (dist-tag latest)`.

   Then fill in the first two lines of the approval block ("Approving a staged version") with the
   stage id and the run's shasum (`shasum=` of `verify`'s `pack values`), and send the owner the filled block,
   the run's URL, and whether the run's shasum equals the inspectors' shasum. If the commit, the file
   count or the dist-tag is wrong, do not send the block: ask the owner to reject the stage (the
   reject block in "Approving a staged version"), and release the next patch version after the cause
   is found. If npm printed no stage id (`stage_id=none` and the warning `stage id not found`), ask the owner to paste the
   list block in "Approving a staged version" and send back the id of the 0.1.2 entry whose shasum is
   the run's.

5. After the approval, read it back (read-only). This needs nothing from the run: the integrity
   passed to the script is computed from the tarball downloaded from the registry, as for 0.1.1:

   ```sh
   d="$(mktemp -d "${TMPDIR:-/tmp}/learnts.XXXXXX")" && curl -fsSL -o "$d/p.tgz" "$(npm view @r-hashi01/learnts@0.1.2 dist.tarball)" && node scripts/release/verify-published.mjs @r-hashi01/learnts 0.1.2 "sha512-$(openssl dgst -sha512 -binary "$d/p.tgz" | openssl base64 -A)" true --repo r-hashi01/learnts --commit "$(git rev-parse 'v0.1.2^{commit}')" --ref refs/tags/v0.1.2 --workflow .github/workflows/release.yml && shasum "$d/p.tgz" && [ "$(gzip -dc "$d/p.tgz" | shasum -a 256 | cut -c1-64)" = 534fb22f44391ce57599403e5eab0af1e73a9d9570c337e0d7861156d20d8305 ] && echo "read-back OK: content is the inspected 0.1.2" || echo "STOP: read-back failed"
   ```

   The script checks that the registry's integrity is that of the published bytes, and that the
   provenance statement's subject is this tarball and names this repository, workflow, tag and
   (64-hex) commit: so the published bytes are the ones the workflow built for `v0.1.2`. The content
   check ties them to the inspected package. The printed `shasum` should equal the run's shasum read in
   step 4 (and the one in the approval block); if the run could be read, compare. Passing the run's
   integrity instead (`integrity=` of `verify`'s `pack values`) also works and adds the check that the
   registry has the run's bytes. To also verify the Sigstore signatures, in an empty directory:
   `npm init -y >/dev/null && npm install @r-hashi01/learnts@0.1.2 && npm audit signatures`
   (it should report a verified registry signature and a verified attestation for the package).

Push `main` first, then the tag: the guard refuses a tag whose commit is not on `main`.
One tag per push (GitHub sends no push event when more than 3 tags are pushed at once).

## Approving a staged version (npm account owner)

Needs Node 22.14.0 or later, logged in to npm as `r-hashi01`; the block picks a new enough npm by
itself ("npm on the owner's machine"). The maintainer sends the block with its first two lines filled
in: the stage id and the shasum of the tarball the run built. The third line is the inspected content
sha256 from "Inspected values" (0.1.2: `534fb22f44391ce57599403e5eab0af1e73a9d9570c337e0d7861156d20d8305`).
Paste it whole:

```sh
stage_id=STAGE_ID
run_shasum=RUN_SHASUM
content=534fb22f44391ce57599403e5eab0af1e73a9d9570c337e0d7861156d20d8305
f="r-hashi01-learnts-0.1.2-$stage_id.tgz"
case "$(npm --version 2>/dev/null)" in 1[2-9].*|11.1[5-9].*|11.[2-9][0-9].*) npm_s() { npm "$@"; } ;; *) npm_s() { npx --yes npm@11.21.3 "$@"; } ;; esac
d="$(mktemp -d "${TMPDIR:-/tmp}/learnts.XXXXXX")" && cd "$d" && npm_s stage view "$stage_id" && npm_s stage download "$stage_id" && shasum "$f" && gzip -dc "$f" | shasum -a 256
if gzip -t "$f" && [ "$(shasum "$f" | cut -c1-40)" = "$run_shasum" ] && [ "$(gzip -dc "$f" | shasum -a 256 | cut -c1-64)" = "$content" ]; then npm_s stage approve "$stage_id"; else echo "STOP: do not approve. Nothing was published. Tell the maintainer."; fi
```

It shows the staged version (`npm stage view`: package name, version `0.1.2`, tag `latest`, shasum),
downloads it into a new empty directory, prints its shasum and content sha256, and then approves
(2FA prompt; the version goes public) **only if** the tarball is intact, its shasum is the run's, and
its content is the inspected package. Otherwise it prints `STOP: …` and approves nothing. The file
name carries the version read from the tarball, so a stage of another version is not found and also
stops. If the shasum equals the inspectors' shasum too (`c2ad52d7…` for 0.1.2), all the better; it
is not required (see "Inspected values").

The run's summary on GitHub also shows approval commands; use this block instead (the summary's
commands check only the shasum, not the content).

To reject a stage (after a `STOP`, or when the maintainer asks; 2FA prompt), with the stage id filled
in by the maintainer:

```sh
stage_id=STAGE_ID
case "$(npm --version 2>/dev/null)" in 1[2-9].*|11.1[5-9].*|11.[2-9][0-9].*) npm_s() { npm "$@"; } ;; *) npm_s() { npx --yes npm@11.21.3 "$@"; } ;; esac
npm_s stage reject "$stage_id"
```

To list what is staged (read-only; each entry shows id, version, tag, staged by, shasum):

```sh
case "$(npm --version 2>/dev/null)" in 1[2-9].*|11.1[5-9].*|11.[2-9][0-9].*) npm_s() { npm "$@"; } ;; *) npm_s() { npx --yes npm@11.21.3 "$@"; } ;; esac
npm_s stage list @r-hashi01/learnts
```

On npmjs.com, the Staged Packages tab shows the same list with shasums, and has Approve / Reject;
approving there skips the content check, so use the block.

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
| approval | the staged shasum differs from the run's, the content sha256 differs from "Inspected values", or the version or dist-tag is not the expected one | Do not approve (the approval block prints `STOP`). The owner rejects the stage with the reject block in "Approving a staged version" (2FA) and tells the maintainer. The maintainer finds the cause (a different content means the runner built a package other than the inspected one) and releases the next patch version after it is inspected. |
| read-back | registry integrity or shasum differs from the run's, the content sha256 differs from "Inspected values", provenance missing, or provenance names another build | Stop. Do not re-run. Investigate; if the published version is wrong, `npm deprecate @r-hashi01/learnts@<v> "<reason>"` and release the next patch version. If only the provenance is missing (the version is otherwise right), record it and decide whether to release the next patch with provenance. |
| after release | a bug in a published version | Never unpublish. Deprecate it and release a fix. |

Backports (a lower version after a higher one is `latest`) are refused by the guard and by npm.
Releasing one needs its own dist-tag; decide case by case.

## GitHub settings (gh commands)

Run by the guild with `gh-guild` on 2026-12-10 (blocks 0 to 6) and read back with the checks below;
the values read back are in the next table. They change repository settings only; **no secrets** are
read or written. Each block can be run again safely (it creates what is missing and leaves what is
already right), and each has a read-only check. REST endpoints as documented on docs.github.com (REST
API: Actions variables, Actions permissions, Deployment environments, Deployment branch policies,
Repository rules), checked 2026-12-10.

All of them are within the delegation to the guild (delegation.md: the repository's Actions,
environment, Releases and rulesets settings, 2026-12-10), and the guild runs all of them; nothing here
is for the account owner. Rulesets 3 and 4 have no bypass, so they bind the account owner as well: no
one can move or delete a `v*` tag, or force-push or delete `main`.

| block | setting | read back on 2026-12-10 |
|---|---|---|
| 0 | account and repository (read-only) | `r-hashi01`; `r-hashi01/learnts public admin=true` |
| 1 | Actions variable `NPM_PUBLISH_MODE` | no Actions variables at all: unset, which means stage (nothing was written) |
| 2 | environment `npm`, deployments only from `v*` tags | `npm custom_branch_policies=true protected_branches=false rules=["branch_policy"]`; one deployment branch policy, `tag v*` (id 70314638); no reviewers, no wait timer |
| 3 | tag ruleset: `v*` tags cannot be moved or deleted | ruleset 29173216 `release tags v*`: target tag, active, include `["refs/tags/v*"]`, exclude `[]`, rules `["update","deletion"]`, bypass 0 |
| 4 | branch ruleset: `main` cannot be force-pushed or deleted | ruleset 29173217 `main: no force push, no deletion`: target branch, active, include `["refs/heads/main"]`, rules `["non_fast_forward","deletion"]`, bypass 0; rules in force on `main` (`rules/branches/main`): `["non_fast_forward","deletion"]` |
| 5 | Actions: `GITHUB_TOKEN` read-only by default | `read can_approve_pull_request_reviews=false` (already so; nothing was written) |
| 6 | Actions: require actions pinned to a full SHA | `enabled=true allowed_actions=all sha_pinning_required=true` |

### How the guild runs them: `gh-guild`

The guild's only way to GitHub is `gh-guild` (`~/.local/bin/gh-guild`, set up by the account owner;
its source is `tools/gh-guild` in the guild's repository). It is a Python script: it asks `gh` only for
the token of `r-hashi01` (`gh auth token -u r-hashi01`) and makes the HTTPS requests itself, because
`gh` cannot verify TLS inside the Claude Code sandbox. The guild runs it **inside** the sandbox, with
`api.github.com` in the command's allowed domains, and not outside.

- It accepts only `gh-guild api <endpoint> [-X METHOD] [-f key=string] [-F key=typed] [-H 'Name: value'] [--input -] [--jq EXPR] [--paginate]`.
  Other subcommands (`run`, `variable`, `ruleset`, `repo`, …) and other options (`--silent`, `-i`, …)
  are refused. The answer goes to stdout, filtered by `--jq` when given.
- It always acts as `r-hashi01`, and only on `r-hashi01`'s repositories (`repos/r-hashi01/…`; besides
  that only `GET user`, and creating a public repository). So the blocks need no account check of
  their own and must not set `GH_TOKEN`.
- It refuses `DELETE`; changing the repository itself (rename, visibility, archive, transfer);
  secrets; `@file` arguments (a request body is passed only as `--input -` on stdin); and downloads:
  zipballs and tarballs, artifact zips, and every endpoint that ends in `/logs`, which includes **job
  and run logs** (`actions/jobs/<id>/logs`; refused with `gh-guild: not allowed: downloads`). Runs are
  read through annotations instead ("Reading a run").
- Answers larger than a few KB can be cut off (`http.client.IncompleteRead`; nothing on stdout, exit
  status 1). Keep `per_page` small, narrow the output with `--jq`, and run a read again when it is cut
  off. A write (`POST`, `PUT`, `PATCH`) is not repeated blindly: run its read-only check first.

The guild runs the blocks below as they are written (each line is a `gh-guild` command; the blocks
with more than one step run in a subshell with `set -eu`, so they stop at the first failing command).
Because `DELETE` is refused, block 1 sets a leftover `NPM_PUBLISH_MODE` to `stage` (the same as unset)
instead of deleting it.

**0. Account and repository** (read-only)

```sh
gh-guild api user --jq .login
gh-guild api repos/r-hashi01/learnts --jq '"\(.full_name) \(.visibility) admin=\(.permissions.admin)"'
```

It prints `r-hashi01`, then `r-hashi01/learnts public admin=true`. Stop if it prints anything else.

**1. Variable `NPM_PUBLISH_MODE` (optional; best left unset)**

The workflow stages when the variable is unset, so nothing needs to be set for mode (b). Check that no
leftover value is there:

```sh
gh-guild api repos/r-hashi01/learnts/actions/variables --jq '.total_count, (.variables[] | "\(.name)=\(.value)")'
```

It prints `0` (2026-12-10), or the number of variables followed by them, which may only be
`NPM_PUBLISH_MODE=stage` / `NPM_PROVENANCE=true`. If `NPM_PUBLISH_MODE` has any other value, or to
make the choice explicit anyway, set it to `stage` (creates or updates):

```sh
(
  set -eu
  if gh-guild api repos/r-hashi01/learnts/actions/variables/NPM_PUBLISH_MODE --jq .name >/dev/null 2>&1; then
    gh-guild api -X PATCH repos/r-hashi01/learnts/actions/variables/NPM_PUBLISH_MODE -f name=NPM_PUBLISH_MODE -f value=stage
  else
    gh-guild api -X POST repos/r-hashi01/learnts/actions/variables -f name=NPM_PUBLISH_MODE -f value=stage
  fi
  gh-guild api repos/r-hashi01/learnts/actions/variables --jq '.total_count, (.variables[] | "\(.name)=\(.value)")'
)
```

(`gh-guild` cannot delete the variable; `stage` is the same as unset.) If the first read is cut off,
the block takes the `POST` branch, which fails with HTTP 409 when the variable exists and stops the
block; run it again.

**2. Environment `npm`: deployments only from `v*` tags**

The publish job uses environment `npm`, and the trusted publisher names it. Without this, any ref whose
workflow names the environment can deploy to it. No required reviewers: the approval on npm is the gate.
The block creates the environment, or switches it to "selected branches and tags", unless it already
is; then adds the tag rule `v*`, unless it is already there:

```sh
(
  set -eu
  if [ "$(gh-guild api repos/r-hashi01/learnts/environments/npm --jq '.deployment_branch_policy.custom_branch_policies' 2>/dev/null || true)" = true ]; then
    :
  else
    printf '%s\n' '{"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}' | gh-guild api -X PUT repos/r-hashi01/learnts/environments/npm --input - --jq .name
  fi
  if [ -z "$(gh-guild api repos/r-hashi01/learnts/environments/npm/deployment-branch-policies --jq '.branch_policies[] | select(.type == "tag" and .name == "v*") | .id')" ]; then
    gh-guild api -X POST repos/r-hashi01/learnts/environments/npm/deployment-branch-policies -f name='v*' -f type=tag --jq '"\(.id) \(.type) \(.name)"'
  fi
)
```

The `PUT` sends only `deployment_branch_policy` and runs only when the environment is missing or not
yet restricted; if the environment already exists with a wait timer or reviewers, look at the check
first (the docs do not say whether `PUT` keeps fields it is not sent). Check (read-only):

```sh
gh-guild api repos/r-hashi01/learnts/environments/npm --jq '"\(.name) custom_branch_policies=\(.deployment_branch_policy.custom_branch_policies) protected_branches=\(.deployment_branch_policy.protected_branches) rules=\([.protection_rules[]?.type])"'
gh-guild api repos/r-hashi01/learnts/environments/npm/deployment-branch-policies --jq '.branch_policies[] | "\(.id) \(.type) \(.name)"'
```

It prints `npm custom_branch_policies=true protected_branches=false rules=["branch_policy"]`, then
exactly one line, `70314638 tag v*`.

**3. Tag ruleset: `v*` tags cannot be updated (moved, force-pushed) or deleted**

Creating tags stays allowed. No bypass: the rule binds the repository owner too. The block creates the
ruleset, or puts the same content into the existing one of that name. If the listing fails, `set -e`
stops the block before anything is created.

```sh
(
  set -eu
  id="$(gh-guild api 'repos/r-hashi01/learnts/rulesets?targets=tag&includes_parents=false&per_page=100' --jq '.[] | select(.name == "release tags v*") | .id')"
  if [ -z "$id" ]; then method=POST; url=repos/r-hashi01/learnts/rulesets; else method=PUT; url="repos/r-hashi01/learnts/rulesets/$id"; fi
  gh-guild api -X "$method" "$url" --input - --jq '"\(.id) \(.target) \(.enforcement) \(.name)"' <<'JSON'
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

**4. Branch ruleset: `main` cannot be force-pushed or deleted**

Normal (fast-forward) pushes to `main` stay allowed. No bypass.

```sh
(
  set -eu
  id="$(gh-guild api 'repos/r-hashi01/learnts/rulesets?targets=branch&includes_parents=false&per_page=100' --jq '.[] | select(.name == "main: no force push, no deletion") | .id')"
  if [ -z "$id" ]; then method=POST; url=repos/r-hashi01/learnts/rulesets; else method=PUT; url="repos/r-hashi01/learnts/rulesets/$id"; fi
  gh-guild api -X "$method" "$url" --input - --jq '"\(.id) \(.target) \(.enforcement) \(.name)"' <<'JSON'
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
  gh-guild api 'repos/r-hashi01/learnts/rulesets?includes_parents=false&per_page=100' --jq '.[] | "\(.id) \(.target) \(.enforcement) \(.name)"'
  for id in $(gh-guild api 'repos/r-hashi01/learnts/rulesets?includes_parents=false&per_page=100' --jq '.[].id'); do
    gh-guild api "repos/r-hashi01/learnts/rulesets/$id" --jq '"\(.name): include=\(.conditions.ref_name.include) exclude=\(.conditions.ref_name.exclude) rules=\([.rules[].type]) bypass=\(.bypass_actors | length)"'
  done
  gh-guild api repos/r-hashi01/learnts/rules/branches/main --jq '[.[].type] | tojson'
)
```

It printed (2026-12-10; the order of the rulesets may differ):

```text
29173217 branch active main: no force push, no deletion
29173216 tag active release tags v*
main: no force push, no deletion: include=["refs/heads/main"] exclude=[] rules=["non_fast_forward","deletion"] bypass=0
release tags v*: include=["refs/tags/v*"] exclude=[] rules=["update","deletion"] bypass=0
["non_fast_forward","deletion"]
```

The last line is the rules in force on `main`.

**5. Actions: `GITHUB_TOKEN` read-only by default; Actions cannot create or approve pull requests**

Both workflows already declare their permissions; this covers workflows added later.

```sh
(
  set -eu
  gh-guild api -X PUT repos/r-hashi01/learnts/actions/permissions/workflow -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false
  gh-guild api repos/r-hashi01/learnts/actions/permissions/workflow --jq '"\(.default_workflow_permissions) can_approve_pull_request_reviews=\(.can_approve_pull_request_reviews)"'
)
```

It prints `read can_approve_pull_request_reviews=false`.

**6. Optional: require actions to be pinned to a full commit SHA** (all actions here are)

```sh
(
  set -eu
  cur="$(gh-guild api repos/r-hashi01/learnts/actions/permissions --jq .allowed_actions)"
  [ -n "$cur" ] || { echo "stop: could not read allowed_actions" >&2; exit 1; }
  gh-guild api -X PUT repos/r-hashi01/learnts/actions/permissions -F enabled=true -f allowed_actions="$cur" -F sha_pinning_required=true
  gh-guild api repos/r-hashi01/learnts/actions/permissions --jq '"enabled=\(.enabled) allowed_actions=\(.allowed_actions) sha_pinning_required=\(.sha_pinning_required)"'
)
```

It prints `enabled=true allowed_actions=all sha_pinning_required=true`.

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

### Candidates for the next workflow change

0.1.2's release commit changes the workflows and release scripts in two places after the inspected
`f0ca708`, only so that the guild can read a run through annotations (`gh-guild` cannot read job
logs): `scripts/release/pack.mjs` prints the content sha256 and the notice `pack values` (in CI's
`check (Node 24)` and in the Release run's `verify`), and the publish job's notice `staged, not
public` carries the stage id (or `none`), shasum, commit and dist-tag. Nothing else changed; these wait
for a later version:

- The publish job's approval commands in the summary become the same block as "Approving a staged
  version" (no comments, content check, approve only behind the checks).
- The first-publish summary stops saying the hand-made tarball must match "every value": the commit,
  file count and content must, the gzip bytes need not ("Inspected values").
- `npm stage publish` / `npm publish` run with `--loglevel verbose`, so a failed OIDC token exchange
  shows its reason in the log ("When something fails"). The guild cannot read logs, so this helps
  only whoever reads the run's page.
