# Releasing @r-hashi01/learnts

For maintainers. Not shipped in the npm package (`files` in package.json does not list it).

The npm package is **`@r-hashi01/learnts`** (the unscoped `learnts` is refused by npm as too similar to
`learn_ts`). `v0.1.0` is a git tag only; the first version on npm is **0.1.1**, published by hand; 0.1.2
was the first version staged by CI. The workflows and release scripts take the name from `package.json`.

**From 0.2.0 on, a version is released by merging its release pull request into `main`.** Every push to
`main` runs [`.github/workflows/release.yml`](.github/workflows/release.yml). If `package.json` has a
version `V` whose tag `v<V>` does not exist yet, the run checks the merge, builds, checks that the packed
content is the inspected one, smoke-tests it, creates the annotated tag `v<V>` at the merge commit and
**stages** it on npm (`npm stage publish`, npm Trusted Publishing, OIDC; no npm token is stored in the
repository). Otherwise the run does nothing and succeeds. A staged version is not public: it goes public
only when the npm account owner approves it with 2FA. Pushing a tag does nothing any more. Every push to
`main` and every pull request also runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

## Who does what

| who | what |
|---|---|
| maintainer | decides when and which version is released; opens the release pull request (version, `CHANGELOG.md`, inspected values) and stops there: does not set the commit status `inspection`; when the owner's intake asks, merges it with `gh-guild`, naming the head that has `inspection` (`sha=`); reads the Release run through annotations; fills in the first four lines of the approval block and sends it to the owner; reads the version back after the approval |
| inspectors (in the build team) | judge the package (content sha256, file count) and the pull request head |
| external verifiers (outside the build team) | judge the pull request head too, without the build team's records; called by the owner's intake, not by the maintainer |
| the owner's intake (outside the build team) | calls the external verifiers; after the PASS of both the inspectors and the external verifiers on the same head, sets the commit status `inspection` on that head and asks the maintainer to merge it |
| workflow | everything between the merge and the stage (below); creates the tag |
| **npm account owner** | pastes the approval block (it checks the staged tarball and approves with 2FA only if the checks pass), or the reject block when asked. Nothing else per release |

The lever is on npm: the trusted publisher allows only `npm stage publish`, so nothing the guild or the
workflow does can make a version public without the owner's approval. The guild does not start, re-run
or approve workflow runs, and does not create, push or move tags. `gh-guild` refuses starting and approving
runs (`workflows/<id>/dispatches`, `runs/<id>/approve`, `pending_deployments`), re-running a run or job
(`POST actions/runs/<id>/rerun`, `actions/runs/<id>/rerun-failed-jobs`, `actions/jobs/<id>/rerun`), and
creating a ref with `POST git/refs` and moving one with `PATCH`/`PUT` on `git/refs/heads|tags/…`; the
re-runs and `POST git/refs` since 2026-12-13. Since later on 2026-12-13 it also refuses every
non-GET call on `releases` (a new `tag_name` would create a lightweight tag) and re-requesting a check
suite or check run (`POST check-suites|check-runs/<id>/rerequest`). A `git push` of a tag is outside
`gh-guild`; the guild does not do it: that part stays the guild's rule.

## What the release workflow does

| job | credentials | runs when | what it does |
|---|---|---|---|
| `plan` | read-only | every push to `main` | `scripts/release/plan.mjs`: reads `version` V from `package.json`; if the annotated tag `v<V>` exists (and its commit is in `main`'s history) there is nothing to release, and every other job is skipped (the run is green); otherwise this push releases V. Notice `release plan` |
| `verify` | read-only | plan says release | `scripts/release/guard.mjs` (below), `npm ci`, `npm run check`, `scripts/release/pack.mjs` (notice `pack values`), `scripts/release/inspected.mjs check`: the packed content sha256 and file count must be the inspected values of V, or the run stops. Uploads the tarball |
| `smoke` | read-only | after `verify` | installs that tarball into an empty project on Node 18, 20, 22, 24; imports every subpath; runs a small fit |
| `tag` | `contents: write` only | after `smoke` | creates the annotated tag `v<V>` at the merge commit and pushes it. Refuses if `v<V>` exists on GitHub; the push is not forced. Checks nothing out and runs no code from the repository (git fetches the one commit as data). Notice `tag created` |
| `publish` | OIDC `id-token`, environment `npm` | after `tag`, only if the tag is at the verified commit | checks the tarball's sha512 is the one `verify` built, installs npm (sha512-checked), runs `npm stage publish <tarball> --loglevel verbose` with provenance, from an empty directory. Notice `staged, not public` (version, stage id, shasum, content, commit, tag, dist-tag); the summary has the approval block filled in from the run |

The tag is the lock: it is created only after the inspected-values check and smoke, and before anything
is staged; since the next run sees the tag, a version is never staged twice. The publish job checks out
nothing and runs no code from the repository: only the runner's tools, the pinned actions and the pinned
npm, in an empty directory where no `.npmrc` or `package.json` can change what npm does. What is staged
is byte-for-byte the tarball that was checked and smoke-tested.

The guard (`node scripts/release/guard.mjs`) stops the run before anything is built unless all hold:

1. V is SemVer; the package is not `private`.
2. The tag `v<V>` does not exist.
3. The commit is the run's `GITHUB_SHA` and is on `main`; the working tree is clean.
4. The commit is a **merge commit with two parents** (a pull request merged with the "merge" method), and
   its tree is the tree of its second parent, the pull request head the inspectors judged (the pull
   request was up to date with `main`).
5. `CHANGELOG.md` has a `## [V]` section.
6. `release/inspected-values.json` is well-formed and has values for V (not `withdrawn`), and the judged
   commit named there is in the history of the merge.
7. V is higher than every existing `v<semver>` tag.
8. No version was passed over: every `package.json` version on `main`'s first-parent history since the
   commit of the highest tag is V, is tagged, or is `withdrawn` in the inspected values.
9. The registry answers 200 for the package (a 404 fails: there is no first-publish path any more; a stage
   into a missing package would publish a placeholder `0.0.0-stage`); V is not on it; a non-prerelease V
   is not lower than `latest`; and the version of the highest tag is on the registry or `withdrawn` (so a
   version that is staged and not yet approved blocks the next one). Any other answer, or none, fails.

Prereleases (`1.2.0-rc.1`) go to the `next` dist-tag; everything else to `latest` (`--tag` is left off
for `latest`, so npm's own refusal to move `latest` backwards stays on). Provenance is always requested
explicitly (`NPM_CONFIG_PROVENANCE=true` in the workflow; there is no repository variable for it any
more): if it cannot be generated, the stage fails instead of going out without it. The workflow reads no
repository variables (`NPM_PUBLISH_MODE` and `NPM_PROVENANCE` are gone, with the direct `npm publish`
mode, the read-back job and the first-publish path for 0.1.1).

All of these, and the plan's rules, are exercised by `node scripts/release/test/selftest.mjs` (on
throwaway SHA-256 repositories with a mocked registry; CI runs it in `check (Node 24)`).

## Which merge is a release

Let V be the `version` in `package.json` of the commit pushed to `main`.

- **`v<V>` exists**: not a release. The run succeeds, builds nothing, creates nothing, sends nothing. This
  is every ordinary merge, and the merge that introduced this workflow (0.1.2, `v0.1.2` exists). For V
  after 0.1.2 the tag must look like the one the workflow's `tag` job made (tagger `github-actions[bot]`,
  `merge commit <commit>` in its message); a `v<V>` made by hand or by mistake fails `plan` ("When a
  release run fails").
- **`v<V>` does not exist**: a release of V from this merge commit. Every check above must pass or the run
  fails loudly; it never skips silently.

A **release pull request** changes `version` to V, adds the `## [V]` section to `CHANGELOG.md`, and adds
V's entry to `release/inspected-values.json`. On every pull request, CI's `check (Node 24)` job prints
the notice `release plan` (what merging it does) and, if merging it would release, runs the guard with
`--preview` (all checks but "on `main`") and `inspected.mjs check` on the tarball it packed. So a pull
request that would release a version it has no inspected values for, or with other content, is red and
cannot be merged (the ruleset requires that job).

Merges that follow each other:

- Runs of `release.yml` are serialized (`concurrency` on `main`, a running release is never cancelled).
  The next run starts after the previous one finished and sees its tag.
- GitHub keeps at most one pending run and cancels an older pending one when a newer push arrives. The
  newer run's plan sees the same untagged V and releases it from its own merge commit, still only if the
  content is the inspected one (checks 4 and 6, and `inspected.mjs check`). If the newer merge changed
  the version too, check 8 fails and names the version that was passed over: nothing is dropped
  silently.
- A version that is staged and not yet approved blocks the next release (check 9) until the owner has
  approved it, or rejected it and it is recorded as `withdrawn`.

### When a release run fails

Nobody re-runs a release run; the next merge is the retry (the owner's decision: a release starts only
from a merge). `gh-guild` refuses the re-run endpoints (`POST actions/runs/<id>/rerun`,
`actions/runs/<id>/rerun-failed-jobs`, `actions/jobs/<id>/rerun`; "re-running workflow runs or jobs") and
re-requesting check suites or check runs. Someone with the
run's page (the owner) could re-run, and should not. A re-run would make
nothing public (the owner's approval on npm is the gate), but re-running only a failed `publish` reuses the
earlier attempt's `tag` outputs and could stage V a second time.

| where | state | what to do |
|---|---|---|
| `plan` | nothing built or tagged (bad version, a lightweight `v<V>` tag, or `v<V>` outside `main`'s history) | fix with a pull request |
| `plan`: `v<V> exists but was not made by the release workflow` (V after 0.1.2) | someone created `v<V>` by hand or by mistake (creating `v*` tags cannot be limited to GitHub Actions here, "GitHub settings", 3b); no release run staged V (a run stages only after creating the tag itself). Every Release run and every pull request's CI fails at `plan` until `package.json` moves past V | read the tag (tagger, message, commit). If it is the object a Release run's notice `tag created` named, the `tag` job made it and `plan.mjs` (`WORKFLOW_TAGGER`, `merge commit`) does not match what the job writes: fix `plan.mjs` and `release.yml` to agree with the tag (step 5 of "Releasing a version" reads it) in a pull request before any other. Otherwise V is used (the tag cannot be moved or deleted): a pull request to the next patch version with V recorded as `withdrawn` unless V is on npm. The check compares the tagger (`github-actions[bot]`) and the line `merge commit <commit>` of the message with what the `tag` job writes; both can be forged, so it catches mistakes, not attacks |
| `verify` (guard, check, pack, inspected values), `smoke` | nothing tagged or staged; V is still untagged | fix with a pull request that keeps V in `package.json`. Merging it is the retry (its CI already shows `release plan` for V). If the fix changes the package, V's inspected values are judged again and changed in the same pull request (V was never tagged or staged, so it can be). If V should not be released at all, the pull request moves to the next version and records V as `withdrawn` (check 8) |
| `plan` says `release=false` for a release merge (its pull request's CI said `release=true`) | a `v<V>` that looks like the `tag` job's (tagger and message, which can be forged) was created between the pull request's CI and the merge; nothing built or staged | creating `v*` tags cannot be limited to GitHub Actions in this repository ("GitHub settings", 3b), so anyone with write access could have done it. Read the tag (tagger, message, commit); the version is used: next patch version, V `withdrawn` unless it is on npm |
| `tag`: `tag exists` | `v<V>` exists on GitHub but this run did not create it; nothing staged by this run | the same as the row above |
| `tag`: `tag check failed` | the job could not list GitHub's tags (`git ls-remote` failed); nothing tagged or staged | if `v<V>` is not on GitHub, V is still unused: the next merge retries V (as after a failed `verify`). If it is, as for `tag exists` |
| `tag`: push refused or failed | nothing tagged or staged | read the job's annotations; if GitHub refused the push, a ruleset now covers tag creation (ruleset 3 must stay `update` and `deletion` only); fix it, then any merge retries V |
| `publish` (sha512, npm install, `npm stage publish`: `ENEEDAUTH`, `E401`, `E403`, `E404`, provenance) | `v<V>` exists; normally nothing staged | the version is used. Ask the owner for the list block ("Approving a staged version"); if V is staged anyway, decide: approve with the approval block, or reject. Then the next patch version with V recorded as `withdrawn` (unless it was approved). npm's reason for a failed token exchange is in the job log at `verbose`, which only someone reading the run's page sees (`gh-guild` cannot read logs) |
| approval prints `STOP` | V staged, not public | the owner rejects it (reject block); next patch version with V `withdrawn` after the cause is found |
| read-back fails | V public | stop; if V is wrong, `npm deprecate @r-hashi01/learnts@V "<reason>"` (owner) and release the next patch version. Never unpublish |

`withdrawn` is an entry `"V": { "withdrawn": "<reason>" }` in `release/inspected-values.json` (it may keep
the values it had). Record it only when V cannot become public any more: never staged, or rejected.

## The repository is SHA-256

Object IDs are 64 hex characters. What this needs, and why it works:

- `actions/checkout` v6.0.3 or later (`git init --object-format=sha256` when `GITHUB_SHA` is 64 hex,
  actions/checkout#2439); the workflows pin v7.0.1 by commit. CI prints `object format: sha256`. The tag
  job runs `git init --object-format=<format the guard read>`.
- Git 2.30 or later locally (2.41+ to clone an empty SHA-256 repository).
- npm provenance records `GITHUB_SHA` as `gitCommit`. **npm accepts the 64-hex SHA-256 commit, and the
  attestation stays after the approval**: 0.1.2 (staged by run 48507965224, approved by the owner,
  public at 2026-12-10 08:58:41 UTC) was read back after the approval with integrity, shasum `c2ad52d7…`,
  content `534fb22f…`, and an SLSA v1 provenance statement whose subject, repository, workflow
  `.github/workflows/release.yml` @ `refs/tags/v0.1.2`, commit `e74f479b…aab84` (64 hex) and run
  48507965224 all matched.
- Any script that parses object IDs accepts 40 and 64 hex; the format is read with
  `git rev-parse --show-object-format`, not inferred from the length.

## Inspected values (what a release is checked against)

Only a package the inspectors judged PASS is released. The values are in
**[`release/inspected-values.json`](release/inspected-values.json)**, one entry per version; that file is
the only place they are kept (this document lists none, so the two cannot drift apart). It is not in the
package (`files` does not list it), so adding an entry does not change the tarball. Each entry has:

| field | meaning | checked by |
|---|---|---|
| `content_sha256` | sha256 of the uncompressed tar, `gzip -dc <tgz> \| shasum -a 256` | the workflow (`inspected.mjs check`, after pack), the maintainer, and the owner's approval block |
| `files` | the file count of the tarball (`npm pack` entryCount) | the workflow |
| `judged_commit` | the commit at which the inspectors judged the package (full id) | the guard: it must be in the history of the merge |
| `judgment` | what passed inspection and at which commit, in plain words (no names of internal records): `inspected (pass): <what> at <first 7 hex of judged_commit>`, e.g. `inspected (pass): package contents, release workflow and numerical results at 2a3e4c6` | read by people (printed by the guard and `inspected.mjs`) |
| `tarball` (optional) | `shasum`, `size`, `integrity` of the tarball as the inspectors built it | reported only (see below) |
| `withdrawn` | instead of the values: why this version will never be public | the guard (checks 6, 8, 9) |

`node scripts/release/inspected.mjs show` prints them; `get <version> <field>` prints one value (the
maintainer's blocks below use it). CI checks the file is well-formed on every push and pull request.

Why two kinds of value: `npm pack` writes a tar (fixed dates, owners, modes; reproducible) and gzips it
with the zlib of the Node that runs npm. The gzip bytes, and so `shasum`, `integrity` and the size, can
differ between Node builds while the content is identical; the zlib decides (the official Node builds,
which `setup-node` installs, bundle their own; Homebrew's Node uses the system's). Measured on 0.1.2: Node
22.23.5 and the official Node 24 builds give `c2ad52d7…` (109,480 B), Homebrew's Node 24.22.2 gives
`7ebfaa0c…` (108,898 B), the tar is the same (`534fb22f…`). On GitHub Actions (ubuntu-24.04, Node 24) the
packed bytes were exactly the inspectors' for 0.1.1 (`18ee4d5a…`, run 48475138879) and for 0.1.2
(`c2ad52d7…`, CI run 48497228411 and Release run 48507965224). So:

- The workflow stages only a tarball whose **content and file count** are the inspected ones.
- The owner **approves only if** the staged tarball's `shasum` equals the run's **and** its content
  sha256 equals the inspected value. When the shasum is also the inspectors', all the better.

## Blocks the npm account owner pastes

The owner's blocks ("Approving a staged version") are written to be pasted, as they are, into Terminal on
macOS, whose interactive shell is zsh (bash works too). So:

- They contain **no comments**. Interactive zsh does not treat `#` as a comment (`interactivecomments` is
  off by default): a `# …` becomes arguments of the command before it. The values to compare with are in
  the text around each block.
- The step that cannot be undone (`npm stage approve`) runs **only if the checks before it pass, in the
  same command**: `if <checks>; then <step>; else echo "STOP: …"; fi`. After a `STOP`, do not run the step
  by hand; tell the maintainer.
- That step is the **last line** of its block, so its 2FA prompt reads from the keyboard, not from the
  rest of the paste. Paste one block at a time and wait until it has finished.
- The values that change per release are the **first four lines** (`version`, `stage_id`, `run_shasum`,
  `content`); the maintainer fills them in before sending. Placeholders are plain words (`STAGE_ID`), never
  `<…>`; an unfilled one makes the block print `STOP`.
- When several lines are pasted, zsh (bracketed paste, the macOS default) shows them and waits: **press
  Return once** to run them.

No `sh` block in this file contains `#`, a backquote or `!`, the maintainer's and the guild's included, so
any of them can be pasted into an interactive shell.

## npm on the owner's machine

Use **Node 22.14.0 or later** (npm's staged publishing needs it), or Node 24. Every `npm stage` command
needs **npm 11.15.0 or later**; the blocks pick by themselves: the installed `npm` if it is 11.15.0 or
later, otherwise `npx --yes npm@11.21.3`. To see what is installed:

```sh
node --version
npm --version
```

## Trusted publisher (done)

Created by the owner on 2026-12-10 (about 08:46 UTC) and validated by the first CI stage (0.1.2): package
`@r-hashi01/learnts`, GitHub Actions, owner `r-hashi01`, repository `learnts`, workflow `release.yml`,
environment `npm`, **stage publish only**. It stays as it is: npm's trusted publisher for GitHub Actions
has exactly these fields (organization or user, repository, workflow filename, environment, allowed
actions; docs.npmjs.com, "Trusted publishing", 2026-12-10) and none for the branch or tag, so the run on
`refs/heads/main` matches it as the run on `refs/tags/v0.1.2` did. (Whether the registry checks anything
beyond the documented fields cannot be seen from outside; 0.2.0's run is the first on a branch.) Renaming
`release.yml` or the environment `npm` breaks staging until the trusted publisher is recreated.

To look at it (owner, 2FA may be asked):

```sh
npx --yes npm@11.21.3 trust list @r-hashi01/learnts
```

Still to do by the owner (case record): `@r-hashi01/learnts` > Settings > Publishing access > "Require
two-factor authentication and disallow tokens" (staging keeps working; it does not use tokens).

## Releasing a version (0.2.0 and later)

The maintainer's steps, except step 3 (the owner's intake sets `inspection`). Commands run in a clone of
`r-hashi01/learnts`; `gh-guild` is the guild's only way to GitHub ("GitHub settings", "How the guild runs
them").

1. **Release pull request.** On a branch from `main`: `npm version V --no-git-tag-version`, add
   `## [V] - YYYY-MM-DD` to `CHANGELOG.md`, commit; `npm ci && npm run check && node scripts/release/pack.mjs`
   prints file count, shasum, integrity and the content sha256. The inspectors judge the package at that
   commit. Then add V's entry to `release/inspected-values.json` (their content sha256 and file count,
   `judged_commit` = that commit, `judgment` = what passed at that commit, as in "Inspected values",
   `tarball` = their shasum, size, integrity),
   commit, push the branch, and open the pull request:

   ```sh
   branch=BRANCH
   title=TITLE
   gh-guild api -X POST repos/r-hashi01/learnts/pulls -f base=main -f head="$branch" -f title="$title" -f body="Release pull request. RELEASING.md." --jq '"\(.number) \(.head.sha)"'
   ```

2. **CI of the pull request.** When it is green ("Reading a run", block 1 with the head), read `check (Node
   24)`: block 2 shows the notice `release plan` (it must say `release=true version=V`); block 3 compares
   its `pack values` with the inspected values of V (`pack values OK`) and checks `head=` is the head.
3. **Inspection (the owner's intake).** The inspectors judge the pull request head (the workflow and
   script changes included, if any), and so do the external verifiers (outside the build team) whom the
   owner's intake calls. The maintainer stops here and does not set the status. With the PASS of both on
   exactly that head, the owner's intake sets the status on it and asks the maintainer to merge:

   ```sh
   head=PR_HEAD
   judgment=JUDGMENT
   gh-guild api -X POST "repos/r-hashi01/learnts/statuses/$head" -f state=success -f context=inspection -f description="$judgment" --jq '"\(.context) \(.state) \(.description)"'
   ```

   `judgment` says in plain words what passed on that head (at most 140 characters, no names of internal
   records), e.g. `inspected and externally verified (pass) at <first 7 hex of the head>`. If the head
   changes afterwards (new commits, or brought up to date with `main`), it needs new judgments of both and
   a new status: the ruleset requires `inspection` on the head that is merged, and the branch to be up to date.
4. **Merge** (the maintainer, when the owner's intake asks), naming the head that has `inspection`; GitHub
   refuses (HTTP 409) if the head has moved, and the ruleset refuses any method but "merge" and any head
   without the required checks:

   ```sh
   n=PR_NUMBER
   head=PR_HEAD
   if [ "$(gh-guild api "repos/r-hashi01/learnts/pulls/$n" --jq .head.sha)" = "$head" ]; then gh-guild api -X PUT "repos/r-hashi01/learnts/pulls/$n/merge" -f merge_method=merge -f sha="$head" --jq '"merged=\(.merged) \(.sha)"'; else echo "STOP: the head of pull request $n is not $head"; fi
   ```

   It prints `merged=true <merge commit>`. Then check the merge commit (read-only; in the clone):

   ```sh
   merge=MERGE_COMMIT
   head=PR_HEAD
   git fetch -q origin
   if [ "$(git rev-parse "$merge^2")" = "$head" ] && [ "$(git rev-parse "$merge^{tree}")" = "$(git rev-parse "$head^{tree}")" ] && git merge-base --is-ancestor "$merge" origin/main; then echo "merge OK: second parent is the inspected head, same tree, on main"; else echo "STOP: the merge commit is not the inspected head merged into main"; fi
   ```

5. **The Release run of the merge commit** ("Reading a run"): block 1 with the merge commit lists `plan`,
   `verify`, `smoke (Node 18|20|22|24)`, `tag`, `publish`, all `completed success` (and CI's seven jobs).
   Block 3 on `verify` (`pack values OK`; `commit=` and `head=` are the merge commit there), block 2 on
   `tag` (notice `tag created`, `commit=` the merge commit), block 4 on `publish` (`stage_id`, `shasum`,
   `content`, `version`, `dist-tag`). Read the tag that `tag created` names (read-only; the first time
   the workflow's real tagger is seen): `object=` and `commit=` of the notice. `tag OK` means `plan.mjs`
   recognises it; on `STOP` merge nothing else and fix `plan.mjs` first ("When a release run fails", row
   `plan: v<V> exists but was not made by the release workflow`), or every later merge's `plan` fails:

   ```sh
   object=TAG_OBJECT
   merge=MERGE_COMMIT
   t="$(gh-guild api "repos/r-hashi01/learnts/git/tags/$object" --jq '"tagger \(.tagger.name) <\(.tagger.email)>", "object \(.object.type) \(.object.sha)", (.message | split("\n")[])')"; printf '%s\n' "$t"; if [ -n "$merge" ] && printf '%s\n' "$t" | grep -qxF "tagger github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>" && printf '%s\n' "$t" | grep -qxF "object commit $merge" && printf '%s\n' "$t" | grep -qxF "merge commit $merge"; then echo "tag OK: the tag job's tagger and merge commit $merge"; else echo "STOP: the tag is not what plan.mjs expects (or it could not be read)"; fi
   ```

   Then fill in the first four lines of the approval block
   ("Approving a staged version") with V, the stage id, the run's shasum (`shasum=` of `verify`'s `pack
   values`) and V's `content_sha256` (`node scripts/release/inspected.mjs get V content_sha256`), and send
   it to the owner with the run's URL and whether the shasum is the inspectors'. If a value is wrong, do
   not send the block: ask the owner to reject (reject block) and continue as in "When a release run
   fails". If there is no stage id (block 4 prints `STOP`), ask the owner for the list block and use the
   id of the V entry whose shasum is the run's.
6. **After the approval, read V back** (read-only; in a clone of `main` with `release/inspected-values.json`
   of V; needs nothing from the run: the integrity passed to the script is computed from the tarball
   downloaded from the registry):

   ```sh
   version=VERSION
   git fetch -q origin --tags
   content="$(node scripts/release/inspected.mjs get "$version" content_sha256)"
   commit="$(git rev-parse "v$version^{commit}")"
   d="$(mktemp -d "${TMPDIR:-/tmp}/learnts.XXXXXX")" && curl -fsSL -o "$d/p.tgz" "$(npm view "@r-hashi01/learnts@$version" dist.tarball)" && node scripts/release/verify-published.mjs @r-hashi01/learnts "$version" "sha512-$(openssl dgst -sha512 -binary "$d/p.tgz" | openssl base64 -A)" true --repo r-hashi01/learnts --commit "$commit" --ref refs/heads/main --workflow .github/workflows/release.yml && shasum "$d/p.tgz" && [ -n "$content" ] && [ "$(gzip -dc "$d/p.tgz" | shasum -a 256 | cut -c1-64)" = "$content" ] && echo "read-back OK: content is the inspected $version" || echo "STOP: read-back failed"
   ```

   The script checks that the registry's integrity is that of the published bytes, and that the
   provenance statement's subject is this tarball and names this repository, workflow, `refs/heads/main`
   and the merge commit (the commit of `v<V>`; 64 hex). The content check ties the bytes to the inspected
   package. The printed shasum should be the run's. To also verify the Sigstore signatures, in an empty
   directory: `npm init -y >/dev/null && npm install @r-hashi01/learnts@V && npm audit signatures`.

**0.1.2 (record; released by the tag push that this workflow replaced).** Its provenance names
`refs/tags/v0.1.2`, and its content is checked against the literal value. Read back on 2026-12-10 after the
approval with:

```sh
d="$(mktemp -d "${TMPDIR:-/tmp}/learnts.XXXXXX")" && curl -fsSL -o "$d/p.tgz" "$(npm view @r-hashi01/learnts@0.1.2 dist.tarball)" && node scripts/release/verify-published.mjs @r-hashi01/learnts 0.1.2 "sha512-$(openssl dgst -sha512 -binary "$d/p.tgz" | openssl base64 -A)" true --repo r-hashi01/learnts --commit "$(git rev-parse 'v0.1.2^{commit}')" --ref refs/tags/v0.1.2 --workflow .github/workflows/release.yml && shasum "$d/p.tgz" && [ "$(gzip -dc "$d/p.tgz" | shasum -a 256 | cut -c1-64)" = 534fb22f44391ce57599403e5eab0af1e73a9d9570c337e0d7861156d20d8305 ] && echo "read-back OK: content is the inspected 0.1.2" || echo "STOP: read-back failed"
```

## Reading a run (maintainer)

The guild reads GitHub Actions runs through the REST API with `gh-guild`. It can read check runs, jobs
(step names and conclusions) and a job's **annotations** (the `::notice`, `::warning` and `::error` lines
its steps print). It cannot read job logs (`gh-guild` refuses every endpoint ending in `/logs` as a
download) or artifacts, and job summaries are not in the REST API. So every value the maintainer compares
is in an annotation, and the owner is never asked to read a run:

| run | job | annotation (title) | values in the message |
|---|---|---|---|
| CI (`ci.yml`) | `check (Node 24)` | notice `pack values` | `commit=… head=… tree=… version=… tarball=… files=… size=… shasum=… content=… integrity=…`. On a pull request `commit=` is GitHub's merge of the head into `main` (`refs/pull/<n>/merge`), `head=` the pull request head, `tree=` the packed tree (the head's tree when the head is up to date) |
| CI, pull request | `check (Node 24)` | notice `release plan` | `release=true\|false version=… commit=… reason=…` |
| Release (`release.yml`) | `plan` | notice `release plan` | the same, for the pushed commit |
| Release | `verify` | notice `pack values` | as above; `commit=` and `head=` are the merge commit |
| Release | `tag` | notice `tag created` | `tag=v… object=… commit=…` |
| Release | `publish` | notice `staged, not public`; warning `stage id not found` if npm printed none | `version=… stage_id=… shasum=… content=… commit=… tag=… dist-tag=…` (`stage_id=none` if npm printed none) |
| any | a failed step | error `release plan`, `release guard`, `inspected values`, `pack`, `tag exists`, `tag check failed`, or GitHub's `Process completed with exit code …` | the reason, where a script printed one |

`gh-guild`'s answers are sometimes cut off (`http.client.IncompleteRead`; nothing on stdout, exit status
1). This is not a size threshold: on 2026-12-10 `actions/runs` was cut off even with `per_page=1`, and the
same check-runs list went through at one time and was cut off at another. So the blocks never use
`actions/runs`; they ask for one check run per request (`per_page=1`), a single job, or a job's
annotations, narrow the output with `--jq`, and try each request up to three times (`ghr`). If a block
still fails, run it again. All of them are read-only. Fill in the first lines (the commit, a job id from
block 1, the version, the inspected head).

Block 1: every job of a commit (a pull request head, or a merge commit on `main`), from CI and from the
Release run. A check run's id is its job's id; `run=` is the workflow run.

```sh
ghr() { gh-guild api "$@" 2>/dev/null || gh-guild api "$@" 2>/dev/null || gh-guild api "$@"; }
sha=COMMIT
n="$(ghr "repos/r-hashi01/learnts/commits/$sha/check-runs?filter=all&per_page=1" --jq .total_count)"
i=1; while [ "$i" -le "$n" ]; do ghr "repos/r-hashi01/learnts/commits/$sha/check-runs?filter=all&per_page=1&page=$i" --jq '.check_runs[] | "\(.id) run=\(.details_url | split("/")[-3]) \(.status) \(.conclusion) annotations=\(.output.annotations_count) \(.name)"'; i=$((i+1)); done
```

CI is green when its seven jobs (`check (Node 20|22|24)`, `smoke (Node 18|20|22|24)`) are `completed
success`. A Release run that releases is green when `plan`, `verify`, the four `smoke` jobs, `tag` and
`publish` are; one that releases nothing has `plan` `completed success` and the others `completed
skipped`. A job still waiting may not be listed yet; run the block again when the run has finished.

Block 2: one job (workflow, run, attempt, branch, commit, conclusion, steps), then all its annotations.

```sh
ghr() { gh-guild api "$@" 2>/dev/null || gh-guild api "$@" 2>/dev/null || gh-guild api "$@"; }
job=JOB_ID
ghr "repos/r-hashi01/learnts/actions/jobs/$job" --jq '"\(.workflow_name) run=\(.run_id) attempt=\(.run_attempt) \(.head_branch) \(.head_sha) \(.conclusion) \(.name)", (.steps[] | "    \(.conclusion) \(.name)")'
ghr "repos/r-hashi01/learnts/check-runs/$job/annotations?per_page=20" --jq '.[] | "\(.annotation_level) \(.title): \(.message)"'
```

Block 3: the `pack values` of CI's `check (Node 24)` (pull request or `main`) or of the Release run's
`verify`, compared with the inspected values of the version (read from `release/inspected-values.json` of
the clone, which must be at the pull request head or at `main` after the merge) and with the tree of the
inspected head:

```sh
ghr() { gh-guild api "$@" 2>/dev/null || gh-guild api "$@" 2>/dev/null || gh-guild api "$@"; }
job=JOB_ID
version=VERSION
head=PR_HEAD
git fetch -q origin
files="$(node scripts/release/inspected.mjs get "$version" files)"
content="$(node scripts/release/inspected.mjs get "$version" content_sha256)"
judged_shasum="$(node scripts/release/inspected.mjs get "$version" tarball.shasum)"
tree="$(git rev-parse "$head^{tree}")"
v="$(ghr "repos/r-hashi01/learnts/check-runs/$job/annotations?per_page=20" --jq '.[] | select(.title == "pack values") | .message')"
printf '%s\n' "$v" | tr ' ' '\n'
case " $v " in *" tree=$tree "*"version=$version "*"files=$files "*"content=$content "*) echo "pack values OK: the tree of $head, and the version, file count and content inspected for $version" ;; *) echo "STOP: tree, version, file count or content differs, or there is no pack values notice" ;; esac
case " $v " in *" head=$head "*) echo "head: $head" ;; *) echo "head: not $head (expected in the Release run, where head= is the merge commit)" ;; esac
case " $v " in *" shasum=$judged_shasum "*) echo "shasum: equal to the inspectors' shasum" ;; *) echo "shasum: not the inspectors' shasum (gzip only if the content is OK; see Inspected values)" ;; esac
```

It prints the values one per line, then `pack values OK: …` or `STOP: …`, the head line, and whether the
shasum is the inspectors'.

Block 4: the publish job's notice, and `STOP` if it has no stage id:

```sh
ghr() { gh-guild api "$@" 2>/dev/null || gh-guild api "$@" 2>/dev/null || gh-guild api "$@"; }
job=JOB_ID
v="$(ghr "repos/r-hashi01/learnts/check-runs/$job/annotations?per_page=20" --jq '.[] | select(.title | startswith("staged")) | .message')"
printf '%s\n' "$v" | tr ' ' '\n' | grep -E '^(version|stage_id|shasum|content|commit|tag|dist-tag)='
case " $v " in *" stage_id="[0-9a-f]*) echo "stage id found" ;; *) echo "STOP: no stage id in the notice (or no notice); ask the owner for the list block" ;; esac
ghr "repos/r-hashi01/learnts/check-runs/$job/annotations?per_page=20" --jq '.[] | select(.title == "stage id not found") | "warning: \(.message)"'
```

(The title is written `staged%2C not public` in `release.yml`: workflow command properties are separated
by commas; on 0.1.2's run the title arrived as `staged, not public`. The block matches any title that
starts with `staged`.)

If a run cannot be read (`gh-guild` refused, `api.github.com` not reachable, the answers stay cut off, or a
notice is missing), the maintainer does not ask the owner to read it: the release stops at that step and
the problem goes to the owner's intake. The owner's approval block checks the staged tarball
against the inspected content by itself, so safety does not depend on reading the run.

## Approving a staged version (npm account owner)

Needs Node 22.14.0 or later, logged in to npm as `r-hashi01`; the block picks a new enough npm by itself.
The maintainer sends the block with its **first four lines** filled in: the version, the stage id, the
shasum of the tarball the run built, and the inspected content sha256 of that version. Paste it whole
(then Return, if zsh waits):

```sh
version=VERSION
stage_id=STAGE_ID
run_shasum=RUN_SHASUM
content=CONTENT_SHA256
f="r-hashi01-learnts-$version-$stage_id.tgz"
case "$(npm --version 2>/dev/null)" in 1[2-9].*|11.1[5-9].*|11.[2-9][0-9].*) npm_s() { npm "$@"; } ;; *) npm_s() { npx --yes npm@11.21.3 "$@"; } ;; esac
d="$(mktemp -d "${TMPDIR:-/tmp}/learnts.XXXXXX")" && cd "$d" && npm_s stage view "$stage_id" && npm_s stage download "$stage_id" && shasum "$f" && gzip -dc "$f" | shasum -a 256
if gzip -t "$f" && [ "$(shasum "$f" | cut -c1-40)" = "$run_shasum" ] && [ "$(gzip -dc "$f" | shasum -a 256 | cut -c1-64)" = "$content" ]; then npm_s stage approve "$stage_id" --auth-type=web; else echo "STOP: do not approve. Nothing was published. Tell the maintainer."; fi
```

It shows the staged version (`npm stage view`: package name, version, tag `latest`, shasum), downloads it
into a new empty directory, prints its shasum and content sha256, and then approves **only if** the
tarball is intact, its shasum is the run's, and its content is the inspected package. The approval asks
for 2FA in the browser (`--auth-type=web`: npm prints a URL, or asks to press Return to open it); the
version goes public. Otherwise it prints `STOP: …` and approves nothing. The file name carries the version
read from the tarball, so a stage of another version is not found and also stops.

The run's summary on GitHub shows the same block with the four lines filled in from the run; the
maintainer still compares them with the inspected values before sending it.

To reject a stage (after a `STOP`, or when the maintainer asks; 2FA in the browser), with the stage id
filled in by the maintainer:

```sh
stage_id=STAGE_ID
case "$(npm --version 2>/dev/null)" in 1[2-9].*|11.1[5-9].*|11.[2-9][0-9].*) npm_s() { npm "$@"; } ;; *) npm_s() { npx --yes npm@11.21.3 "$@"; } ;; esac
npm_s stage reject "$stage_id" --auth-type=web
```

To list what is staged (read-only; each entry shows id, version, tag, staged by, shasum):

```sh
case "$(npm --version 2>/dev/null)" in 1[2-9].*|11.1[5-9].*|11.[2-9][0-9].*) npm_s() { npm "$@"; } ;; *) npm_s() { npx --yes npm@11.21.3 "$@"; } ;; esac
npm_s stage list @r-hashi01/learnts
```

On npmjs.com, the Staged Packages tab shows the same list with shasums and has Approve / Reject; approving
there skips the content check, so use the block.

## Staging and provenance (what is known)

- `npm stage publish` is `npm publish` with a different last request: in npm 12.2.3,
  `lib/commands/stage/publish.js` subclasses `publish.js` (same OIDC token exchange, same provenance step,
  `libnpmpublish` `buildMetadata`); only the request differs (`POST /-/stage/package/<name>` instead of
  `PUT /<name>`). Provenance is generated and signed in CI at stage time and sent with the staged version.
- The registry keeps the attestation through the approval, and accepts the 64-hex commit: seen on 0.1.2
  ("The repository is SHA-256").
- The provenance names the CI run that staged the version (workflow, ref, commit), not the approval. From
  0.2.0 the ref is `refs/heads/main` and the commit is the merge commit (the commit of `v<V>`).

## GitHub settings (gh-guild)

Put in place by the guild with `gh-guild` and read back with the checks below; the values read back are
in the table. They change repository settings only; no secrets are read or written. Each block can be run
again (it creates what is missing and leaves what is right) and has a read-only check. REST endpoints as in
docs.github.com and the OpenAPI description (github/rest-api-description), checked 2026-12-10. All of them
are within what the owner delegated to the guild (Actions, environment, Releases, rulesets).

| block | setting | read back |
|---|---|---|
| 0 | account and repository (read-only) | `r-hashi01`; `r-hashi01/learnts public admin=true merge_commit=true` (2026-12-13) |
| 2 | environment `npm`: deployments only from the branch `main` | `npm custom_branch_policies=true protected_branches=false rules=["branch_policy"]`; one policy, `70328317 branch main` (the former `70314638 tag v*` is gone) (2026-12-13) |
| 3 | tag ruleset: `v*` tags cannot be updated or deleted (no bypass) | ruleset `29173216` "release tags v*", active, `refs/tags/v*`, rules `update`, `deletion`, bypass none (2026-12-13) |
| 3b | tag ruleset: `v*` tags can be created only by GitHub Actions | **not possible here**: GitHub refuses the GitHub Actions app as a bypass actor in a repository owned by a user account (HTTP 422, 2026-12-13; below). Not set |
| 4 | branch ruleset on `main`: pull request (no approval needed, merge commit only), required checks (CI's seven jobs from GitHub Actions, and `inspection`; up to date), no force push, no deletion; no bypass | ruleset `29173217` "main: pull request, checks, inspection", active, `refs/heads/main`, rules `non_fast_forward`, `deletion`, `pull_request` (approvals 0, methods `["merge"]`, `require_extra_approval_for_unattributed_changes: true`: GitHub's default, not sent by block 4, for pull requests by Copilot; with 0 approvals it has no effect), `required_status_checks` (strict; the seven CI jobs `@15368`, `inspection@null`), bypass none; `rules/branches/main` lists the same four types (2026-12-13) |
| 5 | Actions: `GITHUB_TOKEN` read-only by default; Actions cannot approve pull requests | `read can_approve_pull_request_reviews=false` (2026-12-13) |
| 6 | Actions: actions pinned to a full SHA | `enabled=true allowed_actions=all sha_pinning_required=true` (2026-12-13) |

(Block 1, the `NPM_PUBLISH_MODE` variable, is gone: the workflow reads no variables. There were none.)

### How the guild runs them: `gh-guild`

The guild's only way to GitHub is `gh-guild` (`~/.local/bin/gh-guild`; source `tools/gh-guild` in the
guild's repository). It asks `gh` only for the token of `r-hashi01` and makes the HTTPS requests itself;
the guild runs it inside the sandbox with `api.github.com` in the allowed domains.

- It accepts only `gh-guild api <endpoint> [-X METHOD] [-f key=string] [-F key=typed] [-H 'Name: value'] [--input -] [--jq EXPR] [--paginate]`.
- It acts as `r-hashi01`, only on `r-hashi01`'s repositories (and `GET user`).
- It refuses `DELETE`; changing the repository itself (rename, visibility, archive, transfer, and the
  repository's own settings such as its merge methods); secrets; `@file` arguments (a body goes only as
  `--input -`); downloads (zipballs, tarballs, artifact zips, every endpoint ending in `/logs`); starting or
  approving workflow runs (`dispatches`, `runs/<id>/approve`, `pending_deployments`); re-running a run or
  job (`POST actions/runs/<id>/rerun`, `actions/runs/<id>/rerun-failed-jobs`, `actions/jobs/<id>/rerun`:
  "re-running workflow runs or jobs"; "When a release run fails"); creating a branch or tag (`POST
  git/refs`: "creating a branch or tag through the API"); and moving a branch or tag (`PATCH`/`PUT` on
  `git/refs/heads|tags/…`); writing GitHub releases (any non-GET on `releases`; a new `tag_name` creates a
  lightweight tag); and re-requesting check suites or check runs (`POST …/rerequest`). Paths are matched after `//` is folded to `/`. Merging a pull request (`PUT
  pulls/<n>/merge`) and setting a commit status (`POST statuses/<sha>`) are allowed. The re-run and
  `POST git/refs` refusals are from 2026-12-13 (`gh-guild` sha256 `9ea7c979…`); the releases and
  re-request refusals from later that day (`gh-guild` sha256 `54a15999…`).
- Answers can be cut off (`IncompleteRead`; nothing on stdout, exit 1). A write is not repeated blindly:
  run its read-only check first.

Because the repository's own merge settings cannot be changed through `gh-guild`, "merge commit only" is
enforced by the ruleset (`allowed_merge_methods`), not by the repository's checkboxes (which still allow
squash and rebase in the UI; the ruleset refuses them).

**0. Account and repository** (read-only)

```sh
gh-guild api user --jq .login
gh-guild api repos/r-hashi01/learnts --jq '"\(.full_name) \(.visibility) admin=\(.permissions.admin) merge_commit=\(.allow_merge_commit)"'
```

It prints `r-hashi01`, then `r-hashi01/learnts public admin=true merge_commit=true`. Stop otherwise.

**2. Environment `npm`: deployments only from `main`**

The publish job uses environment `npm`, which the trusted publisher names. No required reviewers: the
approval on npm is the gate. `gh-guild` cannot `DELETE` a deployment branch policy, so the block drops the
old ones by switching the environment's policy type away from "selected branches and tags" and back (the
custom name patterns do not survive the switch), then adds the branch
`main`. It stops if anything other than `main` is left.

```sh
(
  set -eu
  others="$(gh-guild api repos/r-hashi01/learnts/environments/npm/deployment-branch-policies --jq '[.branch_policies[] | select((.type == "branch" and .name == "main") | not) | "\(.id) \(.type) \(.name)"] | join(", ")' 2>/dev/null || echo unreadable)"
  if [ -n "$others" ]; then
    echo "switching to drop: $others"
    printf '%s\n' '{"deployment_branch_policy": {"protected_branches": true, "custom_branch_policies": false}}' | gh-guild api -X PUT repos/r-hashi01/learnts/environments/npm --input - --jq '"\(.name) \(.deployment_branch_policy)"'
    printf '%s\n' '{"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}' | gh-guild api -X PUT repos/r-hashi01/learnts/environments/npm --input - --jq '"\(.name) \(.deployment_branch_policy)"'
  fi
  if [ -z "$(gh-guild api repos/r-hashi01/learnts/environments/npm/deployment-branch-policies --jq '.branch_policies[] | select(.type == "branch" and .name == "main") | .id')" ]; then
    gh-guild api -X POST repos/r-hashi01/learnts/environments/npm/deployment-branch-policies -f name=main -f type=branch --jq '"\(.id) \(.type) \(.name)"'
  fi
  left="$(gh-guild api repos/r-hashi01/learnts/environments/npm/deployment-branch-policies --jq '[.branch_policies[] | select((.type == "branch" and .name == "main") | not) | "\(.id) \(.type) \(.name)"] | join(", ")')"
  if [ -n "$left" ]; then echo "STOP: still allowed besides main: $left"; exit 1; fi
)
```

Check (read-only):

```sh
gh-guild api repos/r-hashi01/learnts/environments/npm --jq '"\(.name) custom_branch_policies=\(.deployment_branch_policy.custom_branch_policies) protected_branches=\(.deployment_branch_policy.protected_branches) rules=\([.protection_rules[]?.type])"'
gh-guild api repos/r-hashi01/learnts/environments/npm/deployment-branch-policies --jq '.branch_policies[] | "\(.id) \(.type) \(.name)"'
```

It prints `npm custom_branch_policies=true protected_branches=false rules=["branch_policy"]`, then exactly
one line, `<id> branch main`.

**3. Tag ruleset: `v*` tags cannot be updated (moved) or deleted.** Unchanged since 2026-12-10; no bypass.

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

**3b. (Not set) Only GitHub Actions creating `v*` tags.** The plan was a separate tag ruleset with the rule
`creation` and the GitHub Actions app (id 15368, whose installation token is the workflow's `GITHUB_TOKEN`)
as its only bypass. GitHub refuses it for this repository: `POST rulesets` answers 422, "Actor GitHub Actions
integration must be part of the ruleset source or owner organization" (2026-12-13). The repository belongs to
a user account, not an organization. Other bypass actors do not fit: docs.github.com lists deploy keys as
bypass actors only on GitHub Enterprise Server, not on github.com, and a repository role does not cover
`GITHUB_TOKEN`. So tag creation is not restricted: anyone with write access (today only `r-hashi01`, which
the guild also acts as; `gh-guild` refuses `POST git/refs`, and the guild does not push tags) can create
`v<V>`. What that can do: a release merge whose `v<V>` already exists stages nothing. For versions after 0.1.2, `plan` fails loudly on such a
tag unless it looks like the `tag` job's (tagger `github-actions[bot]`, a line `merge commit <commit>` in
the message): the pull request's CI is red before the merge, and so is the Release run. Tagger and message
can be forged, so this catches a tag made by mistake, not one made to look like the workflow's; that one
gives a green run with `release=false`, which step 5 of "Releasing a version" notices (no `tag created`, no
`publish`). Neither can make anything public (the content check, the trusted publisher and the owner's
approval are unchanged); "When a release run fails" says what to do. If the
repository ever moves to an organization, this ruleset can be added (the JSON was: target `tag`, include
`refs/tags/v*`, rules `[{"type": "creation"}]`, bypass `[{"actor_id": 15368, "actor_type": "Integration",
"bypass_mode": "always"}]`). A tag created with `GITHUB_TOKEN` starts no workflow run (docs.github.com,
"GITHUB_TOKEN"), and no workflow here runs on tags any more.

**4. Branch ruleset on `main`.** Replaces the content of the earlier ruleset "main: no force push, no
deletion" (same id; it is renamed). `allowed_merge_methods: ["merge"]` keeps the merge commit whose second
parent is the inspected head (guard check 4). The required checks are CI's job names, from GitHub Actions
(`integration_id` 15368, so another app's check of the same name does not count), and `inspection`, the
commit status the owner's intake (outside the build team) sets with `gh-guild` after the inspectors and the
external verifiers pass the head (any source; see the note below). `strict` requires the head to be up to
date with `main`. No bypass: binds the account owner too.

```sh
(
  set -eu
  id="$(gh-guild api 'repos/r-hashi01/learnts/rulesets?targets=branch&includes_parents=false&per_page=100' --jq '.[] | select(.name == "main: no force push, no deletion" or .name == "main: pull request, checks, inspection") | .id')"
  if [ -z "$id" ]; then method=POST; url=repos/r-hashi01/learnts/rulesets; else method=PUT; url="repos/r-hashi01/learnts/rulesets/$id"; fi
  gh-guild api -X "$method" "$url" --input - --jq '"\(.id) \(.target) \(.enforcement) \(.name)"' <<'JSON'
{
  "name": "main: pull request, checks, inspection",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [],
  "conditions": { "ref_name": { "include": ["refs/heads/main"], "exclude": [] } },
  "rules": [
    { "type": "non_fast_forward" },
    { "type": "deletion" },
    { "type": "pull_request", "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": false,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": false,
        "allowed_merge_methods": ["merge"] } },
    { "type": "required_status_checks", "parameters": {
        "strict_required_status_checks_policy": true,
        "do_not_enforce_on_create": false,
        "required_status_checks": [
          { "context": "check (Node 20)", "integration_id": 15368 },
          { "context": "check (Node 22)", "integration_id": 15368 },
          { "context": "check (Node 24)", "integration_id": 15368 },
          { "context": "smoke (Node 18)", "integration_id": 15368 },
          { "context": "smoke (Node 20)", "integration_id": 15368 },
          { "context": "smoke (Node 22)", "integration_id": 15368 },
          { "context": "smoke (Node 24)", "integration_id": 15368 },
          { "context": "inspection" } ] } }
  ]
}
JSON
)
```

Note on `inspection`: a commit status can be set by anything holding a token with `statuses: write`,
including a workflow in a pull request that asks for that permission. The ruleset cannot tie a status to a
user token (`integration_id` names GitHub Apps). So `inspection` guards against a mistake (merging a head
nobody judged), not against a pull request written to forge it; that is what the inspection of the head
(which sees every workflow change) and the inspected content check in the release run are for. `gh-guild`
does not refuse `POST statuses` and always acts as the same account, so that the maintainer does not set
`inspection` is the guild's rule, not something GitHub or `gh-guild` enforces.

Check 3 and 4 (read-only; one ruleset of each name, and no other ruleset):

```sh
(
  set -eu
  gh-guild api 'repos/r-hashi01/learnts/rulesets?includes_parents=false&per_page=100' --jq '.[] | "\(.id) \(.target) \(.enforcement) \(.name)"'
  for id in $(gh-guild api 'repos/r-hashi01/learnts/rulesets?includes_parents=false&per_page=100' --jq '.[].id'); do
    gh-guild api "repos/r-hashi01/learnts/rulesets/$id" --jq '"\(.name): include=\(.conditions.ref_name.include) rules=\([.rules[].type]) bypass=\([.bypass_actors[] | "\(.actor_type):\(.actor_id):\(.bypass_mode)"])", (.rules[] | select(.type == "pull_request") | "  pull_request: approvals=\(.parameters.required_approving_review_count) methods=\(.parameters.allowed_merge_methods) unattributed=\(.parameters.require_extra_approval_for_unattributed_changes)"), (.rules[] | select(.type == "required_status_checks") | "  checks: strict=\(.parameters.strict_required_status_checks_policy) \([.parameters.required_status_checks[] | "\(.context)@\(.integration_id)"])")'
  done
  gh-guild api repos/r-hashi01/learnts/rules/branches/main --jq '[.[].type] | tojson'
)
```

**5. Actions: `GITHUB_TOKEN` read-only by default; Actions cannot approve pull requests** (the workflows
declare their permissions; this covers workflows added later)

```sh
(
  set -eu
  gh-guild api -X PUT repos/r-hashi01/learnts/actions/permissions/workflow -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false
  gh-guild api repos/r-hashi01/learnts/actions/permissions/workflow --jq '"\(.default_workflow_permissions) can_approve_pull_request_reviews=\(.can_approve_pull_request_reviews)"'
)
```

**6. Actions: require actions pinned to a full commit SHA**

```sh
(
  set -eu
  cur="$(gh-guild api repos/r-hashi01/learnts/actions/permissions --jq .allowed_actions)"
  if [ -z "$cur" ] || [ "$cur" = null ]; then echo "stop: could not read allowed_actions" >&2; exit 1; fi
  gh-guild api -X PUT repos/r-hashi01/learnts/actions/permissions -F enabled=true -f allowed_actions="$cur" -F sha_pinning_required=true
  gh-guild api repos/r-hashi01/learnts/actions/permissions --jq '"enabled=\(.enabled) allowed_actions=\(.allowed_actions) sha_pinning_required=\(.sha_pinning_required)"'
)
```

## Maintaining the workflows

- Actions are pinned by commit SHA (the action repositories are SHA-1, so 40 hex) with the version in a
  comment. To update: `git ls-remote https://github.com/actions/<name> refs/tags/<tag> 'refs/tags/<tag>^{}'`
  (for an annotated tag the `^{}` line is the commit). Keep `actions/checkout` at v6.0.3 or later.
- The gzip bytes of a packed tarball depend on the zlib of the Node that ran `npm pack`; the workflows pack
  on Node 24 (`verify`; CI's `check (Node 24)`). The content sha256 is the check.
- `NPM_VERSION` and `NPM_INTEGRITY` in `release.yml` pin the npm used to stage; update both together
  (`https://registry.npmjs.org/npm/<version>` > `dist.integrity`). Trusted publishing needs npm 11.5.1+,
  `npm stage` 11.15.0+; npm 12 needs Node ^22.22.2 or ^24.15.0.
- The trusted publisher names `release.yml` and environment `npm`; the ruleset 4 names CI's job names.
  Renaming a job in `ci.yml` needs the same change in ruleset 4, or no pull request can be merged.
- `npm pack` builds `dist/` itself: the `prepack` script runs `npm run build`, which needs `npm ci` first
  (without it `npm pack` fails; it does not pack a package without `dist/`). So `npm ci && npm pack` in a
  clone packs the same content as the release workflow, and in the workflows the build runs a second time
  after `npm run check` (about a second; tsc writes the same files). Publishing a tarball
  (`npm stage publish <tgz>`) runs no script of the package. `--ignore-scripts` (or `ignore-scripts=true`
  in an npmrc) skips the build: the tarball then has whatever `dist/` is there, or none (`pack.mjs` then
  stops).
- `npm pack --json` is an array in npm <= 11 and an object in npm 12; `pack.mjs` accepts both.
- Lint with [actionlint](https://github.com/rhysd/actionlint): `actionlint`. Test the release scripts with
  `node scripts/release/test/selftest.mjs` (Node 20.6+; git 2.29+).
- The release scripts run on Node 18+ without dependencies: `node scripts/release/plan.mjs [--preview]`,
  `node scripts/release/guard.mjs [--preview] [--offline]`, `node scripts/release/pack.mjs`,
  `node scripts/release/inspected.mjs validate|check|get|show`, `node scripts/release/smoke.mjs <tarball>`,
  `node scripts/release/verify-published.mjs <name> <version> <integrity> <provenance> [--repo ...] [--commit ...] [--ref ...] [--workflow ...]`.
  Behind an HTTP proxy, set `NODE_USE_ENV_PROXY=1` so their `fetch` uses it.

## History

- 0.1.0 (`v0.1.0`, 7a31cba): git tag only, never on npm.
- 0.1.1 (`v0.1.1`, a26917a): published by hand by the owner on 2026-12-10 (08:24 UTC; npm first created a
  placeholder `0.0.0-stage`), because a trusted publisher can only be set up for an existing package. The
  tag's Release run (48475138879) built the same bytes (`18ee4d5a…`). No provenance.
- 0.1.2 (`v0.1.2`, e74f479): the last release by a tag push: Release run 48507965224 staged it (stage id
  `4e305549-f5bc-42d7-a4c6-7878e24ed16c`), the owner approved it, public at 08:58:41 UTC; read back with
  provenance (above).
- From 0.2.0: release by merging a release pull request (this document).
- 2026-12-13, no version change: `plan` refuses a `v<V>` (V after 0.1.2) not made by the `tag` job; the
  `tag` job tells a failed `git ls-remote` (`tag check failed`) from an existing tag; not re-running runs
  is the guild's rule (`gh-guild` does not refuse it yet).
- 2026-12-13, no version change: `gh-guild` refuses re-running runs and jobs and `POST git/refs`; `plan`'s
  error names the row of "When a release run fails" it means; the selftest runs the `tag` job's own lines
  from `release.yml` and fails if `plan.mjs` does not recognise the tag, and checks the RELEASING.md
  headings and rows the scripts name; step 5 reads the tag back.
- With 0.2.0: `prepack` (`npm run build`), so `npm pack` after `npm ci` packs the released content
  (before, it packed 32 files without `dist/`; `pack.mjs` refused such a tarball).
- With 0.2.0: `inspection` is set by the owner's intake (outside the build team) after the inspectors and
  the external verifiers (outside the build team) pass the head, no longer by the maintainer, who merges
  when asked.
