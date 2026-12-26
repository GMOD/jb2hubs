#!/bin/bash
# Builds and publishes the HPRC callset the /pangenomes matrix reads, to
# s3://jbrowse.org/pangenome/hprc-grch38/sv-callset/: the release's
# wave.vcf.gz with one allele per record and its structural alleles alone.
#
# The steps are mcSvCallset.sh's.
#
# - **CHM13 is left out**: a second reference in the graph, not a haplotype to
#   compare.
#
# The object name carries FORMAT, so a change to what a record means publishes
# beside the file deployed pages still read; the upload copies and never
# deletes. On the build box, not in run.sh: it reads the 2.3 GB release
# callset, cached in HPRC_SV_STATES_DIR.
#
# Usage: website/pangenome-config/buildHprcSvCallset.sh
#   HPRC_SV_CALLSET_DIR  work dir (default /mnt/sdb/cdiesh/hprcSvCallset)
#   HPRC_SV_STATES_DIR   where the release callset is cached (default
#                        /mnt/sdb/cdiesh/hprcSvStates)
#   JOBS                 chromosomes at once (default 12)
#   PUBLISH=0            build and stop before the upload
set -euo pipefail
cd "$(dirname "$0")"
source ../../lib/common.sh
source svStates.sh

WORK="${HPRC_SV_CALLSET_DIR:-/mnt/sdb/cdiesh/hprcSvCallset}"
CACHE="${HPRC_SV_STATES_DIR:-/mnt/sdb/cdiesh/hprcSvStates}"
JOBS="${JOBS:-12}"
FORMAT=v7
DEST=jbrowse-data:jbrowse.org/pangenome/hprc-grch38/sv-callset
VCF=https://s3-us-west-2.amazonaws.com/human-pangenomics/pangenomes/freeze/release2/minigraph-cactus/v2.1/hprc-v2.1-mc-grch38/hprc-v2.1-mc-grch38.wave.vcf.gz
WALKS=https://jbrowse.org/demos/hprc/hprc-v2.1-mc-grch38.gapmarks.GRCh38.walks.gz
GRAPH=https://s3-us-west-2.amazonaws.com/human-pangenomics/pangenomes/freeze/release2/minigraph-cactus/v2.1/hprc-v2.1-mc-grch38/hprc-v2.1-mc-grch38.gfa.gz
PREFIX='GRCh38#0#'
EXCLUDE=CHM13
ABSENT='The deletions of UGT2B17 (117 kb) and of RHD (70 kb) are two of them.'

readme() {
  cat <<EOF
$NAME.vcf.gz is the HPRC release 2 minigraph-cactus callset
$VCF
with one allele per record (bcftools norm -m -any), only the alleles that
change the length by 50 bp or more or that vcfwave flags as an inversion,
CHM13's column removed, and SVTYPE=INV added where vcfwave flags an
inversion. Alleles at one POS and REF length, of one SV type and within 5% in
size (deletions also leaving sequence within 50 bp of each other's), are then
merged into one record: a haplotype carries it if it carried any of them, and
NumCollapsed counts them. Records of one snarl (the ID's first field), SV type
and size within 5%, starting within the event's size (1 kb at least) of each
other and with no carrier in common, then merge the same way: vcfwave anchors
one event at several bases.
Losses merge only where every carrier loses 95% or more of the stretch the
merged record names.

$(readme_losses)

AC, AF and AN are recomputed after the merges. Built by jb2hubs
website/pangenome-config/buildHprcSvCallset.sh with
$(bcftools --version | head -1) and $(python3 --version).
EOF
}

source mcSvCallset.sh
