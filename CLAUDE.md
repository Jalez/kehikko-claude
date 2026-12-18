# Claude — notes for agents

## Behaviour is tested end to end

- What the module does is tested by end-to-end scenarios against the real module, and by the protocol's
  shared `agent-conformance.feature` (its steps are the protocol's, given this module's door in `behaviour/conformance.ts`).
  The scenarios are hand-written Gherkin in `behaviour/*.feature`,
  bound to step definitions (the agent kit's shared steps, and this module's own) and run by
  `behaviour/features.test.ts` in the world of `behaviour/world.ts`. A sentence with no definition, or a definition
  no feature uses, fails. There are no unit or integration tests: new behaviour
  comes with its scenario.
- `test/` holds only the stand-in the scenarios run (`test/stand-in/claude`), the shared preload
  (`test/setup.ts`), and checks of the checkout: rows, budgets, page imports, the agent kit's pin.

## Releasing

Kehikot installs and updates this module from its GitHub releases, not from `main`.
Nobody tags by hand: merging the version bump is the release.

1. Bump `version` in `package.json` (semver). It is the only place the version
   is written: the manifest reads it.
2. Write `notes/<version>.md`: what a person notices (see `notes/README.md`).
3. Open a PR with both; merge it.
4. On that push to `main`, `.github/workflows/release.yml` (the shared
   `module-release.yml` in Jalez/kehikko-desktop) sees that `package.json`'s
   version is newer than the latest `v*` tag and that the notes exist, creates
   the annotated tag `v<version>` on the merge commit, checks the notes,
   typechecks and tests, then publishes the release "Claude <version>" in the
   same run. A push that keeps the version releases nothing; a newer version
   without notes fails the run. If a check fails nothing is published: fix it
   in a PR with a newer version.

## Ready-built

`run.sh` serves the built page (`serve.ts`, the protocol's `run`) when
`dist/.kehikot-built` names the commit checked out, and Vite otherwise. `bun run
build` makes it; a host runs that at install and update, never at start. Under Bun
the pty is Bun's own (`pty.ts`, kept in step with Terminal's): node-pty does not
work under Bun. What the module says lives in `doors.ts` and `live.ts` (`hold`),
shared by both servers; `serve.ts` and `vite.config.ts` only mount them.
