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
MOVED_COPIES=https://jbrowse.org/demos/hprc/hprc-v2.1-mc-grch38.gapmarks.GRCh38.moved-copies.v1.bed.gz
EXCLUDE=CHM13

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
one event at several bases. A
haplotype has no genotype in a record that touches a gap in its assembly, 10 N
or more in a row, as its walk in
$WALKS
has it, nor in the records of a snarl where its allele has the N.

The graph has some haplotypes skip a stretch that they have near by, and sets
their copy down as sequence of their own. A haplotype that the list
$MOVED_COPIES
names so has no genotype in the loss, nor in the gain of its copy, nor in any
other loss or gain of that snarl unless its walk has a change of as many bases
there that is on no line. It has none either in a loss of 1 kb or more of which
its contigs walk all but 50 bp, nor in a loss and a gain of 1 kb or more that
one snarl has at once where its walk has not half of either: most of those are
inversions, written as a loss and a gain. A change under 1 kb was not checked in
this way. Each allele but an inversion is cut to what REF and ALT do not share,
and no record takes out 10 N or more of GRCh38.

AC, AF, AN and NS are computed after all this, from 231 people: CHM13, which the
graph's own counts have, is left out. AF goes by the haplotypes with a genotype,
so it is too high where many are on the list: at GSTM1 it is 0.81, and 306 of
all 462 lack the gene. Built by jb2hubs website/pangenome-config/buildHprcSvCallset.sh with
$(bcftools --version | head -1) and $(python3 --version).
EOF
}

source mcSvCallset.sh
