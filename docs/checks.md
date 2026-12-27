# Checks

```bash
pnpm lint:fast            # oxlint, syntactic — seconds
pnpm lint                 # oxlint --type-aware (tsgolint)
pnpm typecheck            # tsc --noEmit
pnpm check-format         # oxfmt everywhere + prettier for *.astro
pnpm lint:sh              # shellcheck over every *.sh
pnpm --recursive run test # vitest suites (hubtools, converters, aws)
./lib/common.test.sh      # shell unit tests (need xxhash and pigz installed)
./lib/chainpif.test.sh
```

Before shipping regenerated configs:

```bash
pnpm check-plugin-urls    # every plugins[].url the configs name is live and sane
pnpm check-config-compat  # boot the shipped configs in every hosted JBrowse release
pnpm check-track-growth   # no config gained more than 25 tracks since the last commit
```

`run.sh` runs these before it uploads. `check-track-growth` stops a run when one
config gains more than 25 tracks, which is most often UCSC releasing a set of
one track per sample: make the set one track
(`ucsc2jbrowse/combinedTracks/<db>.json`), drop it
(`ucsc2jbrowse/src/getTrackModifications.ts`), or accept it with
`ACCEPT_NEW_TRACKS="<db>" ./run.sh --upload-only`, which the run's commit
records. A new assembly is reported and never stopped.

- `.github/workflows/lint.yml` runs the lint, typecheck and test set on push.
- `config-canary.yml` re-boots the published configs on a timer, because another
  repo publishes the plugin bundles they load, so they can break with nothing
  pushed here.
