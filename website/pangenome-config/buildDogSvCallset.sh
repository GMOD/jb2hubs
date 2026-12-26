#!/bin/bash
# Builds and publishes the dog callset the /pangenomes matrix reads, to
# s3://jbrowse.org/pangenome/dog-canfam4/sv-callset/: the dog Minigraph-Cactus
# wave callset with one allele per record and its structural alleles alone.
# The steps are mcSvCallset.sh's.
#
# The object name carries FORMAT, so a change to what a record means publishes
# beside the file deployed pages still read; the upload copies and never
# deletes. On the build box, not in run.sh: it downloads the wave callset once.
#
# Usage: website/pangenome-config/buildDogSvCallset.sh
#   DOG_SV_CALLSET_DIR    work dir (default /mnt/sdb/cdiesh/dogMcSvCallset)
#   DOG_SV_CALLSET_CACHE  where the wave callset is cached (default
#                         /mnt/sdb/cdiesh/dogMcSvStates)
#   JOBS                  chromosomes at once (default 12)
#   PUBLISH=0             build and stop before the upload
set -euo pipefail
cd "$(dirname "$0")"
source ../../lib/common.sh
source svStates.sh

WORK="${DOG_SV_CALLSET_DIR:-/mnt/sdb/cdiesh/dogMcSvCallset}"
CACHE="${DOG_SV_CALLSET_CACHE:-/mnt/sdb/cdiesh/dogMcSvStates}"
JOBS="${JOBS:-12}"
FORMAT=v7
DEST=jbrowse-data:jbrowse.org/pangenome/dog-canfam4/sv-callset
VCF=https://jbrowse.org/demos/dog_pangenome/dog-canfam4-mc.wave.vcf.gz
WALKS=https://jbrowse.org/demos/dog_pangenome/dog-canfam4-mc.gapmarks.canFam4.walks.gz
GRAPH=https://jbrowse.org/demos/dog_pangenome/dog-canfam4-mc.gfa.gz
PREFIX='canFam4#0#'
EXCLUDE=
ABSENT=

readme() {
  cat <<EOF
$NAME.vcf.gz is the dog Minigraph-Cactus wave callset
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
website/pangenome-config/buildDogSvCallset.sh with
$(bcftools --version | head -1) and $(python3 --version).
EOF
}

source mcSvCallset.sh
