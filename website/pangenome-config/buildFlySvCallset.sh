#!/bin/bash
# Builds and publishes the fly callset the /pangenomes matrix reads, to
# s3://jbrowse.org/pangenome/fly-dm6/sv-callset/: the fly Minigraph-Cactus
# wave callset with one allele per record and its structural alleles alone.
# The steps are mcSvCallset.sh's.
#
# The object name carries FORMAT, so a change to what a record means publishes
# beside the file deployed pages still read; the upload copies and never
# deletes. On the build box, not in run.sh: it downloads the wave callset once.
#
# Usage: website/pangenome-config/buildFlySvCallset.sh
#   FLY_SV_CALLSET_DIR    work dir (default /mnt/sdb/cdiesh/flyMcSvCallset)
#   FLY_SV_CALLSET_CACHE  where the wave callset is cached (default
#                         /mnt/sdb/cdiesh/flyMcSvStates)
#   JOBS                  chromosomes at once (default 12)
#   PUBLISH=0             build and stop before the upload
set -euo pipefail
cd "$(dirname "$0")"
source ../../lib/common.sh
source svStates.sh

WORK="${FLY_SV_CALLSET_DIR:-/mnt/sdb/cdiesh/flyMcSvCallset}"
CACHE="${FLY_SV_CALLSET_CACHE:-/mnt/sdb/cdiesh/flyMcSvStates}"
JOBS="${JOBS:-12}"
FORMAT=v7
DEST=jbrowse-data:jbrowse.org/pangenome/fly-dm6/sv-callset
VCF=https://jbrowse.org/demos/fly_pangenome/fly-dm6-mc3.wave.vcf.gz
WALKS=https://jbrowse.org/demos/fly_pangenome/fly-dm6-mc3.gapmarks.dm6.walks.gz
GRAPH=https://jbrowse.org/demos/fly_pangenome/fly-dm6-mc3.gfa.gz
PREFIX='dm6#0#'
EXCLUDE=
ABSENT=

readme() {
  cat <<EOF
$NAME.vcf.gz is the fly Minigraph-Cactus wave callset
$VCF
with one allele per record (bcftools norm -m -any), only the alleles that
change the length by 50 bp or more or that vcfwave flags as an inversion, and
SVTYPE=INV added where vcfwave flags an inversion. Alleles at one POS and REF
length, of one SV type and within 5% in size (deletions also leaving sequence
within 50 bp of each other's), are then merged into one record: a haplotype
carries it if it carried any of them, and NumCollapsed counts them. Records of
one snarl (the ID's first field), SV type and size within 5%, starting within
the event's size (1 kb at least) of each other and with no carrier in common,
then merge the same way: vcfwave anchors one event at several bases.
Losses merge only where every carrier loses 95% or more of the stretch that the
merged record names.

$(readme_losses)

AC, AF and AN are recomputed after the merges. Built by jb2hubs
website/pangenome-config/buildFlySvCallset.sh with
$(bcftools --version | head -1) and $(python3 --version).
EOF
}

source mcSvCallset.sh
