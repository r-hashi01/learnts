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

## First publish: 0.1.1, by hand (npm account owner, once)

npm can configure a trusted publisher only for a package that already exists, so 0.1.1 is published
by hand. Order:

1. A maintainer pushes `main` and the annotated tag `v0.1.1` (after the inspectors' PASS).
2. The `Release` run for `v0.1.1` must be green with the `publish` job **skipped** and the
   `first publish (by hand, not from CI)` job showing the values. (This run is also the first check
   of the SHA-256 checkout on GitHub.)
3. The npm account owner, logged in as `r-hashi01` (`npm whoami`), with Node 22.12 or later, or 24
   (the dev toolchain, vite 7, needs `^20.19 || >=22.12`):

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

0.1.1 has no provenance (it is not built in CI). From 0.1.2 on, releases go through the workflow
(next section).
Do not re-run the `v0.1.1` Release run after publishing by hand: its guard now fails ("already on the
registry"), which is expected and harmless.

## npm on the owner's machine

`npm trust` and every `npm stage` command need **npm 11.15.0 or later**. Node 22 and 24 bundle npm 10
and 11.x, which may be older (`npm stage` is then "Unknown command"). Check `npm --version`; if it is
lower, run the commands through a pinned newer npm, which works on Node 20.17+ / 22.9+:

```sh
npx --yes npm@11.21.3 --version    # 11.21.3
npx --yes npm@11.21.3 stage list @r-hashi01/learnts
```

(npm 12 also works but needs Node ^22.22.2 or ^24.15.0.) The approval can also be done on npmjs.com
(avatar > Staged Packages), which shows each staged version's shasum.

## Trusted publisher (npm account owner, once)

Create it after 0.1.1 is on npm, and tell the maintainer when it was created: **the tag of 0.1.2 must
be pushed, and the staged 0.1.2 approved, within 2 days**. A new trusted publisher expires if it is
not used for a successful publish within 2 days; whether a stage alone counts is not documented, so
approve within the same 2 days.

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

Only release a commit that the inspectors have judged PASS. Who does what, for 0.1.2:

| step | who | what |
|---|---|---|
| 0 | npm account owner | 0.1.1 is on npm and reads back ("First publish", step 4) |
| 1 | npm account owner | creates the trusted publisher, stage only (previous section), and tells the maintainer the time |
| 2 | maintainer | within 2 days: pushes `main`, waits for CI, tags `v0.1.2`, runs the guard, pushes the tag |
| 3 | workflow | verify, smoke, `npm stage publish`; the run's summary shows the stage id and shasum |
| 4 | npm account owner | checks the staged tarball's shasum and approves with 2FA (or rejects) |
| 5 | maintainer (anyone) | reads 0.1.2 back from the registry, including provenance |

GitHub settings ("GitHub settings" below) are not a prerequisite for 0.1.2, but should be in place
before it if they can be.

1. (Version, CHANGELOG, checks; already done for 0.1.2.) On `main`, with a clean tree:

   ```sh
   npm version 0.1.2 --no-git-tag-version
   # add "## [0.1.2] - YYYY-MM-DD" to CHANGELOG.md (Keep a Changelog)
   npm run check
   node scripts/release/pack.mjs      # file count, size, shasum, integrity
   ```

   Commit, push `main`, and wait for CI to pass on that commit.

2. Make sure 0.1.1 is on npm and the trusted publisher exists and is less than 2 days old. Then tag
   the commit with an annotated tag, run the guard locally, and push only that tag:

   ```sh
   git fetch origin
   git tag -a v0.1.2 -m "@r-hashi01/learnts 0.1.2"
   node scripts/release/guard.mjs v0.1.2    # same checks as the workflow, including the registry
   git push origin refs/tags/v0.1.2
   ```

   If the guard fails here, the tag exists only locally: `git tag -d v0.1.2`, fix, and repeat. In
   particular, while 0.1.1 is not on npm the guard fails with "not on the registry ... publish 0.1.1 by
   hand first": wait for the owner; do not push the tag.

3. Watch the `Release` run. `verify` and `smoke` green, `publish` green with the step
   `npm stage publish @r-hashi01/learnts@0.1.2 (dist-tag latest)`, `read-back` and `first-publish`
   skipped. The `publish` job summary says "staged, not public" and lists stage id, commit, shasum,
   integrity, and the exact commands for steps 4 and 5. Send the owner the run's URL and the shasum.

4. The npm account owner approves (next section).

5. Read it back, with the values from the run's summary (anyone; read-only):

   ```sh
   node scripts/release/verify-published.mjs @r-hashi01/learnts 0.1.2 <integrity> true \
     --repo r-hashi01/learnts --commit "$(git rev-parse 'v0.1.2^{commit}')" --ref refs/tags/v0.1.2 \
     --workflow .github/workflows/release.yml
   ```

   It checks that the registry's integrity is the run's, and that the provenance statement's subject
   is this tarball and names this repository, workflow, tag and (64-hex) commit. To also verify the
   Sigstore signatures, in an empty directory:
   `npm init -y >/dev/null && npm install @r-hashi01/learnts@0.1.2 && npm audit signatures`
   (it should report a verified registry signature and a verified attestation for the package).

Push `main` first, then the tag: the guard refuses a tag whose commit is not on `main`.
One tag per push (GitHub sends no push event when more than 3 tags are pushed at once).

## Approving a staged version (npm account owner)

Needs npm 11.15.0+ ("npm on the owner's machine"), logged in as `r-hashi01`. Values come from the
`publish` job summary of the run (and the maintainer's message):

```sh
npm stage list @r-hashi01/learnts       # one entry: id, version 0.1.2, tag latest, staged by, shasum
npm stage download <stage-id>           # writes r-hashi01-learnts-0.1.2-<stage-id>.tgz to the current directory
shasum r-hashi01-learnts-0.1.2-<stage-id>.tgz    # must equal the shasum in the run's summary
npm stage approve <stage-id>            # 2FA; the version goes public now
```

Approve only if the version, the dist-tag (`latest`) and the shasum all match the run's summary. If
anything differs, do not approve: `npm stage reject <stage-id>` (2FA) and tell the maintainer. On
npmjs.com, the Staged Packages tab shows the same list with shasums, and has Approve / Reject.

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
| `publish`: `ENEEDAUTH` / `E401` / `E403` / `E404` before upload | the trusted publisher does not match (owner, repo, workflow file `release.yml`, environment `npm`), does not allow the action (a direct `npm publish` against the stage-only publisher), or expired before its first use | Nothing was staged or published. Fix the trusted publisher on npmjs.com (an expired one must be deleted and created again; the 2-day clock restarts) or the variable, then **Re-run failed jobs** (trusted publisher) or **Re-run all jobs** (variable). |
| `publish`: tarball sha512 check, or the artifact cannot be downloaded | the tarball is not the one `verify` built, or (on "Re-run failed jobs") the earlier attempt's artifact is not available | Nothing was published. **Re-run all jobs**: it rebuilds the tarball (the build is reproducible) and checks it again. Whether a re-run attempt can read an earlier attempt's artifact is not documented by GitHub; the sha512 check makes either way safe. |
| `publish`: npm install check | the npm tarball's sha512 differs from `NPM_INTEGRITY` | Nothing was published. Do not edit the value to make it pass; check the registry's `npm/<version>` `dist.integrity` first. |
| `publish`: provenance / Sigstore error | provenance could not be generated or was rejected | Nothing was staged or published. Decide whether to ship without provenance; if so set `NPM_PROVENANCE=false`, **Re-run all jobs**, and record the decision. |
| `publish`: version already exists / already staged | an earlier attempt staged or published it | Check `npm stage list` and the registry; if the staged or published shasum equals the run's, continue from the approval or the read-back. |
| approval | the staged shasum, version or dist-tag differs from the run's | Do not approve. `npm stage reject <stage-id>`; investigate; release the next patch version. |
| read-back | registry integrity differs, provenance missing, or provenance names another build | Stop. Do not re-run. Investigate; if the published version is wrong, `npm deprecate @r-hashi01/learnts@<v> "<reason>"` and release the next patch version. If only the provenance is missing (the version is otherwise right), record it and decide whether to release the next patch with provenance. |
| after release | a bug in a published version | Never unpublish. Deprecate it and release a fix. |

Backports (a lower version after a higher one is `latest`) are refused by the guard and by npm.
Releasing one needs its own dist-tag; decide case by case.

## GitHub settings (gh commands, run once by the guild when permitted)

Not run yet: the guild runs these once it has the permission. They change repository settings only;
**no secrets** are read or written. Each block can be run again safely (it creates what is missing and
leaves what is already right), and each has a read-only check after it. REST endpoints as documented
on docs.github.com (REST API: Actions variables, Actions permissions, Deployment environments,
Deployment branch policies, Repository rules), checked 2026-12-10.

Before running:

- `gh` 2.40 or later (for `gh auth token --user`), logged in to github.com as `r-hashi01` among its
  accounts (`gh auth status`). **The default gh account is someone else**, so every command names the
  account: `GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api ...`. If `gh auth token`
  fails, `GH_TOKEN` is empty and gh silently falls back to the default account; step 0 catches that.
  Stop if step 0 prints anything other than shown.
- The token needs admin on `r-hashi01/learnts` (classic token or OAuth: the `repo` scope).
- The blocks work in bash and zsh. Run them in order, one block at a time.

**0. Account and repository**

```sh
GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api user --jq .login
# r-hashi01
GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api repos/r-hashi01/learnts --jq '"\(.full_name) \(.visibility) admin=\(.permissions.admin)"'
# r-hashi01/learnts public admin=true
```

**1. Variable `NPM_PUBLISH_MODE` (optional; best left unset)**

The workflow stages when the variable is unset, so nothing needs to be set for mode (b). Check that no
leftover value is there:

```sh
GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api repos/r-hashi01/learnts/actions/variables --jq '.variables[] | "\(.name)=\(.value)"'
# no output, or only NPM_PUBLISH_MODE=stage / NPM_PROVENANCE=true
```

If `NPM_PUBLISH_MODE=publish` (or anything else) is listed, delete it:
`GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api -X DELETE repos/r-hashi01/learnts/actions/variables/NPM_PUBLISH_MODE`.
To make the choice explicit anyway (optional; creates or updates):

```sh
if GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api repos/r-hashi01/learnts/actions/variables/NPM_PUBLISH_MODE --silent 2>/dev/null; then
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api -X PATCH repos/r-hashi01/learnts/actions/variables/NPM_PUBLISH_MODE -f name=NPM_PUBLISH_MODE -f value=stage
else
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api -X POST repos/r-hashi01/learnts/actions/variables -f name=NPM_PUBLISH_MODE -f value=stage
fi
```

**2. Environment `npm`: deployments only from `v*` tags**

The publish job uses environment `npm`, and the trusted publisher names it. Without this, any ref whose
workflow names the environment can deploy to it. No required reviewers: the approval on npm is the gate.

```sh
# Create the environment, or switch it to "selected branches and tags", unless it already is.
if [ "$(GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api repos/r-hashi01/learnts/environments/npm --jq '.deployment_branch_policy.custom_branch_policies' 2>/dev/null)" != true ]; then
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api -X PUT repos/r-hashi01/learnts/environments/npm --input - <<'JSON'
{"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
JSON
fi
# Add the tag rule v*, unless it is already there.
if ! GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api repos/r-hashi01/learnts/environments/npm/deployment-branch-policies --jq '.branch_policies[] | select(.type == "tag" and .name == "v*") | .id' | grep -q .; then
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api -X POST repos/r-hashi01/learnts/environments/npm/deployment-branch-policies -f name='v*' -f type=tag
fi
```

The `PUT` sends only `deployment_branch_policy` and runs only when the environment is missing or not
yet restricted; if the environment already exists with a wait timer or reviewers, look at the check
first (the docs do not say whether `PUT` keeps fields it is not sent).

```sh
GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api repos/r-hashi01/learnts/environments/npm --jq '"\(.name) custom_branch_policies=\(.deployment_branch_policy.custom_branch_policies) rules=\([.protection_rules[]?.type])"'
# npm custom_branch_policies=true rules=["branch_policy"]
GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api repos/r-hashi01/learnts/environments/npm/deployment-branch-policies --jq '.branch_policies[] | "\(.type) \(.name)"'
# tag v*            (exactly this one line)
```

**3. Tag ruleset: `v*` tags cannot be updated (moved, force-pushed) or deleted**

Creating tags stays allowed. No bypass: the rule binds the repository owner too.

```sh
id="$(GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api 'repos/r-hashi01/learnts/rulesets?targets=tag&includes_parents=false&per_page=100' --jq '.[] | select(.name == "release tags v*") | .id')"
if [ -z "$id" ]; then method=POST; url=repos/r-hashi01/learnts/rulesets; else method=PUT; url="repos/r-hashi01/learnts/rulesets/$id"; fi
GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api -X "$method" "$url" --input - <<'JSON'
{
  "name": "release tags v*",
  "target": "tag",
  "enforcement": "active",
  "bypass_actors": [],
  "conditions": { "ref_name": { "include": ["refs/tags/v*"], "exclude": [] } },
  "rules": [ { "type": "update" }, { "type": "deletion" } ]
}
JSON
```

**4. Branch ruleset: `main` cannot be force-pushed or deleted**

Normal (fast-forward) pushes to `main` stay allowed. No bypass.

```sh
id="$(GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api 'repos/r-hashi01/learnts/rulesets?targets=branch&includes_parents=false&per_page=100' --jq '.[] | select(.name == "main: no force push, no deletion") | .id')"
if [ -z "$id" ]; then method=POST; url=repos/r-hashi01/learnts/rulesets; else method=PUT; url="repos/r-hashi01/learnts/rulesets/$id"; fi
GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api -X "$method" "$url" --input - <<'JSON'
{
  "name": "main: no force push, no deletion",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [],
  "conditions": { "ref_name": { "include": ["refs/heads/main"], "exclude": [] } },
  "rules": [ { "type": "non_fast_forward" }, { "type": "deletion" } ]
}
JSON
```

Check 3 and 4 (exactly one ruleset of each name; run the block again if a listing failed midway):

```sh
GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api 'repos/r-hashi01/learnts/rulesets?includes_parents=false&per_page=100' --jq '.[] | "\(.id) \(.target) \(.enforcement) \(.name)"'
# <id> tag active release tags v*
# <id> branch active main: no force push, no deletion
for id in $(GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api 'repos/r-hashi01/learnts/rulesets?includes_parents=false&per_page=100' --jq '.[].id'); do
  GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api "repos/r-hashi01/learnts/rulesets/$id" --jq '"\(.name): include=\(.conditions.ref_name.include) rules=\([.rules[].type]) bypass=\(.bypass_actors | length)"'
done
# release tags v*: include=["refs/tags/v*"] rules=["update","deletion"] bypass=0
# main: no force push, no deletion: include=["refs/heads/main"] rules=["non_fast_forward","deletion"] bypass=0
GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api repos/r-hashi01/learnts/rules/branches/main --jq '[.[].type]'
# ["non_fast_forward","deletion"]   (the rules in force on main)
```

**5. Actions: `GITHUB_TOKEN` read-only by default; Actions cannot create or approve pull requests**

Both workflows already declare their permissions; this covers workflows added later.

```sh
GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api -X PUT repos/r-hashi01/learnts/actions/permissions/workflow -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false
GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api repos/r-hashi01/learnts/actions/permissions/workflow --jq '"\(.default_workflow_permissions) can_approve_pull_request_reviews=\(.can_approve_pull_request_reviews)"'
# read can_approve_pull_request_reviews=false
```

**6. Optional: require actions to be pinned to a full commit SHA** (all actions here are)

```sh
cur="$(GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api repos/r-hashi01/learnts/actions/permissions --jq .allowed_actions)"
[ -n "$cur" ] && GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api -X PUT repos/r-hashi01/learnts/actions/permissions -F enabled=true -f allowed_actions="$cur" -F sha_pinning_required=true
GH_TOKEN="$(gh auth token -h github.com -u r-hashi01)" gh api repos/r-hashi01/learnts/actions/permissions --jq '"enabled=\(.enabled) allowed_actions=\(.allowed_actions) sha_pinning_required=\(.sha_pinning_required)"'
# enabled=true allowed_actions=all sha_pinning_required=true
```

## Maintaining the workflows

- Actions are pinned by commit SHA (the action repositories are SHA-1, so 40 hex) with the version
  in a comment. To update, look up the new tag's commit with
  `git ls-remote https://github.com/actions/<name> refs/tags/<tag> 'refs/tags/<tag>^{}'`: for an
  annotated tag the plain ref is the tag object and the `^{}` line is the commit, which is what
  `uses:` must pin; for a lightweight tag only the plain line is printed and it is the commit.
  Keep `actions/checkout` at v6.0.3 or later.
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
