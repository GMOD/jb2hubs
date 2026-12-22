---
name: config-compat-and-sidecars
description:
  'What a published config must keep doing on old JBrowse hosts, how a
  config-level feature is staged in a sibling file, and why assembly sidecars
  are mirrored for UCSC and not GenArk.'
---

# Config compatibility, staging siblings and sidecars

## Staging a config-level feature

`features.staging` (`website/src/config/features.ts`) gates website pages and
which hosted JBrowse build their links target. Both sites read one tree of
configs, so regenerating `config.json` publishes to production too.

To stage something that lives in the config (a plugin, a track), have
`ucsc2jbrowse/src/buildConfigs.ts` write it into the **sibling**
`config-staging.json` it emits beside every `config.json` (and `mergeAll.ts`
into `all-staging.json`), and read the filename through `ucscConfigPath` /
`ucscAllConfigPath` in `website/src/config/jbrowse.ts`. The staged file has to
sit beside `config.json`, not in a `/ucsc-staging/` tree. A UCSC config names
~600 of its files relatively (`centromeres.bed.gz`, `ncbiRefSeq.gff.gz`,
`trix/*`), and jbrowse-web resolves those against the config's URL, so only a
file in the same directory reaches the data production serves. The build makes
the sibling by running the finished config through `enhanceConfigObject` a
second time with `stagingEnhanceOptions`. That pass is idempotent, so it adds
the staging extras and changes nothing else.

Nothing is staged today; BLAT was, until its bundle stopped taking v4.3.0
sessions down and moved into `defaultPlugins`. GenArk hubs are not staged
(thousands of configs), so a staged feature reaches `/ucsc/*` launches only.

`pnpm check-display-types` lists every display type the configs name, and it is
worth running before promoting any display type because the answer is narrower
than the machinery suggests. Measured 2026-08-12 over **50,957** config files,
both arms: exactly two types are named anywhere — `LinearBasicDisplay` (1,130
UCSC / 66,200 GenArk) and `MultiLinearWiggleDisplay` (39 UCSC / 0 GenArk). On
2026-10-26 `LinearWiggleDisplay` replaced `MultiLinearWiggleDisplay`, and
`LinearMultiRowFeatureDisplay` and `MultiWaySyntenyDisplay` joined them. Each
host in `HOST_VERSIONS` has to carry each, or it drops that display, and the
script tells you the moment a type appears where you did not intend it.

The configs come from the jbrowse.org bucket (`ucsc2jbrowse/uploadAll.sh`),
which both sites read, because jbrowse-web resolves `?config=/ucsc/…` against
its own origin, jbrowse.org. **Upload the staged configs before deploying the
staging website.** A staging build links to `config-staging.json`, and every
launch fails to fetch its config until that file is in the bucket. The reverse
order is unsafe for the multi-way star launches, which read
`config-staging.json` on production too.

## Which JBrowse reads these configs

Each hub config has one permanent url that desktop installs and published links
keep naming. The configs write `main`'s spellings and target the hosts in
`checkConfigCompat.mjs`'s `HOST_VERSIONS`: `main`, v4.3.0 (the stable Desktop,
which must boot them), and from v5.0.0-beta.18 on the newest v5 tag. **Three
fields can kill a v4.3.0 session**: a `plugins[].url` that fails to load, at
boot, and a display or adapter type the host lacks, when its track opens.
hubtools' `withoutV5Only` therefore keeps `V5_ONLY_DISPLAY_TYPES` and tracks
with `V5_ONLY_ADAPTER_TYPES` out of `config.json`; `config-staging.json` keeps
them. A setting v4.3.0 reads nowhere, such as the UCSC color key and default
filter, goes in track-level `displayDefaults`, which only v5 expands.
`agent-docs/architecture-decision-records/0002-config-compat-across-jbrowse-versions.md`
has the measurements, the decision not to version config urls, the 2026-10-28
amendment that brought v4.3.0 back, and the 2026-11-11 one on `displayDefaults`.

`pnpm check-config-compat` loads the shipped configs into both hosts and fails
when one breaks; run it before shipping regenerated configs. It opens one track
of each shape, its track, display and adapter types and each display's `rows`
field, and fails a track the host does not show. A v5 host refuses a track
config it cannot hydrate with a snackbar and no error page: v5.0.0-beta.21
refuses hg38's grouped Fiber-seq tracks (`rows: { field: 'group' }`) that way,
while a `rows: { field: 'source' }` track of the same types opens.

### Three checks, because the plugin bundles come from another repo

The plugin bundles are published from **another repo**: jbrowse-plugin-list
rehosts them to jbrowse.org/plugins, and uploads `latest/` no-cache so a publish
reaches configs shipped months ago. A config that booted yesterday can therefore
be an error page today with nothing pushed here, and push-triggered CI never
runs for that change. Three checks cover it:

- `pnpm check-plugin-urls` takes seconds and needs no browser. It checks that
  every `plugins[].url` the configs name is reachable, is javascript, and
  defines `JBrowsePlugin<Name>`, and it runs in `lint.yml`. It cannot see a
  bundle that loads and then throws from `configure()`, which is also fatal.
- `.github/workflows/config-canary.yml` runs on cron every 6h, boots production
  on the whole version matrix, and files one rolling `config-canary` issue. The
  canary is the check that catches a throwing plugin. A failure must survive a
  retry before it alerts, because people mute a canary that reports CDN blips.
  The hosts are `HOST_VERSIONS` (ADR 0002's 2026-10-26 amendment says why).
- `run.sh` gates the upload on `check-plugin-urls` and
  `check-config-compat --local` before either `uploadAll.sh` runs. `--local`
  serves the working-tree configs to the real hosted app through request
  interception, so the gate tests an unpublished regeneration before it becomes
  public. `SKIP_CONFIG_GATE=1` overrides the gate.

`--plugin Name=path` does the same substitution for a candidate plugin build, so
you can check whether a bundle error-pages the app before publishing it. Use it
on every hubs/msaview/protein3d build that these configs name.

The three checks exist because of the breakage on 2026-07-29, when
`@cmdcolin/jbrowse-plugin-hubs` 1.0.9 began calling `appendToMenu('File')`.
Every released core rejects that call (the File menu is a thunk, so
`menuItems.push` throws), and hg38, hg19, mm39 and hs1 were error pages on
v4.0.0 through latest. `check-plugin-urls` passed the whole time, because the
url was fine.

## Assembly sidecars are mirrored on UCSC and on GenArk hubs with a UCSC chain

The build copies a **UCSC golden-path/hub** assembly's `chrom.sizes`,
`chromAlias` and `cytoBand` next to the `config.json` that names them and
references them relatively, so a UCSC outage costs the sequence track (the 2bit
is still hgdownload's) instead of the whole session. It mirrors all three
because jbrowse-core's `assembly.loadPre()` fetches sequence regions,
`refNameAliases`, `cytobands` and genetic codes in one `Promise.all`, and **any
one rejection fails the entire assembly**. That is why a UCSC outage looked like
"the app won't load" rather than "a track is missing".

`hubtools/src/mirrorSidecars.ts` does the rewrite, and
`ucsc2jbrowse/src/mirrorAssemblySidecars.ts` drives it, local files first: it
builds chrom.sizes from `chromInfo.txt.gz` and copies cytoBand straight from
`database/`, so only chromAlias is fetched. It sweeps every assembly on every
build, because a regenerated config comes back naming upstream urls. It leaves a
sidecar it can't fetch pointing upstream and retries it on the next run. The
sweep is one of the steps in `src/buildConfigs.ts` (above), and must run
**after** `ensureAssemblyAliasesAndCytobands`, which adds the `refNameAliases`
and `cytobands` urls it mirrors.

**A GenArk hub is mirrored only if its `hub.txt` lists a liftOver chain to a
UCSC database**, 288 of them on 2026-12-21. Those are the genomes hg38, mm39 and
the rest open a synteny view against, and that view needs the chrom.sizes and
chromAlias but not the 2bit. `mirrorHubSidecars`
(`genark2jbrowse/src/hubSidecars.ts`) runs inside each config build. A full
`make.sh` fetches what is missing; `--configs-only` and `--out-root` only name
files already on disk, so a `--configs-only` build on a machine without the
files writes those hubs' configs back to the upstream urls.

**The rest of GenArk is deliberately not mirrored.** The sweep of all of it was
101,384 objects against UCSC's 400, and we reverted it the day it shipped (ADR
0003's amendment has the numbers).

Those configs still name `hgdownload.soe.ucsc.edu` for **two** sidecars. A
GenArk hub has no cytoBand, so its assembly node has `chromSizes` and
`refNameAliases` and nothing else (in a 403-config sample of the 50,701,
chromSizes was on every one, refNameAliases on all but one, and cytobands on
none). With both remote, a UCSC outage takes a GenArk assembly down whole, since
`loadPre()` needs the sequence regions and the aliases in the same
`Promise.all`.

We accept that trade; don't "fix" it by re-enabling the sweep.
`check-sidecar-urls` checks that a mirrored GenArk file is on disk and probes no
upstream GenArk url, because a bulk probe of the ~101k makes about as many
requests as the reverted sweep did. No gate checks those, so the GenArk side has
no guard against the `mpxvRivers` failure, where a config names a sidecar that
404s and cannot open in production while every gate passes. ADR 0003's amendment
lists the options if this needs revisiting.

When a sidecar's upstream url **404s**, the build removes it from the config
instead of leaving it pointing at a dead url. That applies to `refNameAliases`
and `cytobands` only: those nodes are optional, and an assembly without one
loads, while one naming a 404 does not. The build never drops `chromSizes`,
since nothing here shows TwoBitAdapter accepting its absence back to the v4.0.0
floor. The build depends on telling a 404 from a transient failure. A timeout or
5xx must leave the url alone, or an hgdownload outage would delete a working
alias file, and no config would then name it so a later run could fetch it back.

The 404 is recorded in `<file>.gone` beside the config. Configs are regenerated
with the upstream url every run, so without it a run that hgdownload does not
answer would name the dead file again, as happened to `mpxvRivers` on
2026-12-09. Each run still asks, and a file that comes back is mirrored and the
marker removed.

`pnpm check-sidecar-urls` is the pre-upload guard, in `gate_configs` beside
`check-plugin-urls`. It would have caught `mpxvRivers`, which named a
`chromAlias.txt` that 404s and could not open in production while
`check-plugin-urls` and the canary both passed.

`check-sidecar-urls` also enforces **outage-independence**, a stronger property
than reachability and the reason the mirroring exists. `MUST_BE_LOCAL` in that
script (`hg38`, `hg19`, `mm39`, `mm10`, `hs1`) lists assemblies that may not
name an upstream sidecar even when upstream answers. A config that regressed to
`hgdownload…/hg38.chrom.sizes` passes every reachability check while UCSC is up,
and the protection is gone, with no error, until the outage that needed it.
Mirroring is one step in `buildConfigs.ts`, so if it throws or leaves `STEPS`,
this check reports it. For other assemblies the script reports an upstream
sidecar without failing, because the build deliberately leaves a sidecar whose
fetch failed upstream and retries it on the next run; failing everywhere would
turn one outage into a blocked deploy.

`check-sidecar-urls` reports any UCSC assembly still naming an upstream sidecar.
`cb1` was the last, until it began building like the rest
(`agent-docs/reference/TRACK_URL_CHECKS.md` has the history). On a mirrored
assembly `loadPre()` fetches only from jbrowse.org, so a UCSC outage costs the
sequence track (the 2bit is still UCSC's, too big to mirror) and the individual
tracks that name hgdownload, and the assembly still opens.

Two details break a change here if missed:

- `chromSizes` is a **bare string** on TwoBitAdapter, not a `{ uri }` node, so
  anything that rewrites relative locations has to name it explicitly.
  `mergeAll.ts` does, and without that `all.json` would resolve it against
  `/ucsc/`.
- Relative locations are safe back to the v4.0.0 support floor only because
  jbrowse-web sets `baseUri` beside the adapter's `uri`, and TwoBitAdapter's
  `preProcessSnapshot` forwards it to `chromSizesLocation`. The full reasoning
  is in
  `agent-docs/architecture-decision-records/0003-mirror-assembly-sidecars.md`.
