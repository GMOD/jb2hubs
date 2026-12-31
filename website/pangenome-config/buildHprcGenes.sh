#!/bin/bash
# Builds and publishes the gene models hprc-grch38.json's haplotype tracks name,
# to s3://jbrowse.org/pangenome/hprc-grch38/genes/. A haplotype lane reads its
# genes from these; without them it reads "no annotation".
#
# HPRC publishes a CAT annotation per release 2 haplotype, as plain gzip in gene
# order that no index can be built over. Each is reduced here to one transcript
# per named gene in BED12, sorted, bgzipped and tabix-indexed:
# website/src/pangenome/build/pangenomeGeneModels.ts has the rules, which read
# GENCODE v48, the release CAT projected, for Ensembl's canonical transcripts.
# That is ~2 MB where the annotation is 129 MB bgzipped, because a lane draws
# one model per gene and CAT repeats a ~30-field attribute block on every exon
# row. Where CAT stacked two paralogs on one locus, the converter cuts the
# graph's GRCh38 walk file (1.2 GB, kept in the work dir) to find which one
# the haplotype has there.
#
# CAT does not annotate HG002, whose release 2 assembly is the T2T Q100
# hg002v1.1. Its two haplotypes read JHU's Liftoff annotation of v1.1 instead
# (RefSeq via T2T-CHM13, https://github.com/marbl/HG002), reduced by the same
# rules with RefSeq's MANE Select in place of Ensembl's canonical.
#
# GRCh38.genes.bed.gz, the reference lane's genes, is GENCODE v48 itself
# reduced by the same rules, so the reference and each haplotype name and draw
# a gene alike (STK19, where RefSeq says WHR1).
#
# Genes GRCh38's primary assembly lacks, which CAT never projects, come from
# website/src/pangenome/build/generatePangenomeLocusGenes.ts first: for each locus in
# website/src/pangenome/build/pangenomeLocusGenes.ts it splices GENCODE's
# alt-contig transcript onto each haplotype's walk across the locus, read from
# HPRC's assembly (36 MB of range reads in about 30 s, kept in the work dir;
# needs minimap2).
#
# CAT v1.3 leaves out about 68 of the coding genes that a haplotype's walk
# crosses, CDK12 on 400 of 462 haplotypes, and has only a piece of others: NF1 was
# three exons with 41 coding bases on 400. After the files are built,
# website/src/pangenome/build/generatePangenomeMissedGenes.ts looks for those genes in
# all haplotypes at once and adds the ones that pass the five tests of
# website/src/pangenome/build/pangenomeMissedGenes.ts, with a score of 1 where every
# other row has 0. They take the place of the pieces, which stay in
# <work dir>/annotated/. Of 119 genes that v1.3 leaves out of three haplotypes,
# HPRC's CAT v1.1 had 71.
# It range-reads the haplotypes' bases at the genes, 6.6 GB as text, and HPRC's
# Liftoff annotations, 1.4 GB files without an index, and keeps what it reads in
# the work dir with GRCh38, 1 GB.
#
# CAT can put one copy's name on another, as RHD on RHCE across the inversion
# between them, so website/src/pangenome/build/pangenomeGeneNames.ts names SMN, C4,
# CYP2D6, FCGR2, FCGR3, RHD, RHCE, UGT2B15, UGT2B17, CFHR3, CFHR4, TPSAB1 and
# TPSB2 from each haplotype's own sequence, read by range request and kept in the
# work dir.
# checkHprcGeneNames.py holds the files to the sequence by code of its own, and
# checkHprcKirNames.py the KIR genes to IPD-KIR's alleles, before they are
# published.
#
# Which haplotypes is whatever the config names: run
# website/src/pangenome/build/generatePangenomeHaplotypes.ts first. On the build box, not in run.sh:
# the first run downloads ~50 GB of CAT GFF3. The download and the BED are kept,
# and each BED is stamped with the source_tree_hash of the converter and this
# script and the walk file's index, so a rerun rebuilds what is new or was
# written by other rules or another graph. Publish
# these before upload.sh publishes a config that names them.
#
# Usage: website/pangenome-config/buildHprcGenes.sh
#   HPRC_GENES_DIR  work dir (default /mnt/sdb/cdiesh/hprcCatGenes)
#   JOBS            haplotypes processed at once (default 8)
#   PUBLISH=0       build and write the README, then stop before the sync
#   FROM_PUBLISHED=1  start from the gene files published now, in place of the
#                   CAT and Liftoff annotations they were reduced from: about
#                   11 GB of disk and no build box. It finds the locus genes,
#                   names the genes and finds those CAT leaves out again, which
#                   is all that a change to pangenomeLocusGenes.ts or
#                   pangenomeGeneNames.ts changes. The pieces that whole genes
#                   took the place of are not in the published files, so a change
#                   to pangenomeMissedGenes.ts that adds fewer genes leaves gaps
#                   where they were. That needs the full build, as a change to
#                   pangenomeGeneModels.ts does. Seven haplotypes got the bytes
#                   that a full build gives them. Nothing is published: the files
#                   whose genes changed are listed in <work dir>/changed.txt, to
#                   copy up by hand.
set -euo pipefail
cd "$(dirname "$0")"
source ../../lib/common.sh

WORK="${HPRC_GENES_DIR:-/mnt/sdb/cdiesh/hprcCatGenes}"
JOBS="${JOBS:-8}"
CAT_INDEX=https://raw.githubusercontent.com/human-pangenomics/hprc_intermediate_assembly/main/data_tables/annotation/cat/cat_genes_hprc_r2_v1.3.index.csv
GENCODE_URL=https://ftp.ebi.ac.uk/pub/databases/gencode/Gencode_human/release_48/gencode.v48.annotation.gff3.gz
GENCODE_ALT_URL=https://ftp.ebi.ac.uk/pub/databases/gencode/Gencode_human/release_48/gencode.v48.chr_patch_hapl_scaff.annotation.gff3.gz
LIFTOFF_URL=https://s3-us-west-2.amazonaws.com/human-pangenomics/T2T/HG002/assemblies/annotation/JHULiftoff/v0.6
HPRC_LIFTOFF_INDEX=https://raw.githubusercontent.com/human-pangenomics/hprc_intermediate_assembly/main/data_tables/annotation/liftoff/liftoff_genes_hprc_r2_v1.0.index.csv
WALKS_URL=https://jbrowse.org/demos/hprc/hprc-v2.1-mc-grch38.gapmarks.GRCh38.walks.gz
GRCH38_URL=https://jbrowse.org/genomes/GRCh38/fasta/hg38.prefix.fa.gz
DEST=jbrowse-data:jbrowse.org/pangenome/hprc-grch38/genes
CONVERTER="$(pwd)/../src/pangenome/build/generatePangenomeGeneModels.ts"
LOCUS_GENERATOR="$(pwd)/../src/pangenome/build/generatePangenomeLocusGenes.ts"
MISSED_GENERATOR="$(pwd)/../src/pangenome/build/generatePangenomeMissedGenes.ts"
PUBLISHED_URL=https://jbrowse.org/pangenome/hprc-grch38/genes
FROM_PUBLISHED="${FROM_PUBLISHED:-0}"
CONVERTER_HASH=from-published
if [ "$FROM_PUBLISHED" = 0 ]; then
  CONVERTER_HASH=$(source_tree_hash ../.. \
    website/src/pangenome/build/generatePangenomeGeneModels.ts \
    website/src/pangenome/build/generatePangenomeLocusGenes.ts \
    website/src/pangenome/build/pangenomeHprcIndex.ts \
    website/src/pangenome/build/pangenomeGeneModels.ts \
    website/src/pangenome/build/pangenomeGeneNames.ts \
    website/src/pangenome/build/pangenomeAssemblyBases.ts \
    website/src/pangenome/pangenomeGff3.ts \
    website/src/pangenome/build/pangenomeLocusGenes.ts \
    website/src/pangenome/build/pangenomeWalksAt.ts \
    website/pangenome-config/buildHprcGenes.sh)
fi

assert_bgzip_toolchain
for tool in minimap2 samtools; do
  if ! command -v "$tool" >/dev/null; then
    echo "buildHprcGenes.sh needs $tool on PATH" >&2
    exit 1
  fi
done
mkdir -p "$WORK/raw" "$WORK/published" "$WORK/annotated" "$WORK/genes" "$WORK/stamps" "$WORK/walks" "$WORK/locus" "$WORK/missed"
exec > >(tee -a "$WORK/build.log") 2>&1
log "Building gene models in $WORK"

curl -fsSL -o "$WORK/cat_index.csv" "$CAT_INDEX"
GENCODE="$WORK/${GENCODE_URL##*/}"
GENCODE_ALT="$WORK/${GENCODE_ALT_URL##*/}"
GRCH38="$WORK/${GRCH38_URL##*/}"
for url in "$GENCODE_URL" "$GENCODE_ALT_URL" "$GRCH38_URL.fai" "$GRCH38_URL.gzi" "$GRCH38_URL"; do
  file="$WORK/${url##*/}"
  if [ ! -f "$file" ]; then
    curl -fsS -o "$file.part" "$url"
    mv "$file.part" "$file"
  fi
done

if [ "$FROM_PUBLISHED" = 1 ]; then
  WALKS="$WORK/walks/${WALKS_URL##*/}"
  if [ ! -f "$WALKS" ]; then
    WALKS=$WALKS_URL
  fi
  BUILD_STAMP=from-published
else
  WALKS="$WORK/walks/${WALKS_URL##*/}"
  curl -fsS -o "$WALKS.idx.part" "$WALKS_URL.idx"
  if [ ! -f "$WALKS" ] || ! cmp -s "$WALKS.idx.part" "$WALKS.idx"; then
    curl -fsS -o "$WALKS.part" "$WALKS_URL"
    mv "$WALKS.part" "$WALKS"
  fi
  mv "$WALKS.idx.part" "$WALKS.idx"
  # Both converters cut walks with gfa-tabix, whose majors have changed what a
  # cut returns, so its installed version is part of what built a file.
  GFA_TABIX_VERSION=$(jq -r .version ../node_modules/@gmod/gfa-tabix/package.json)
  BUILD_STAMP="$CONVERTER_HASH gfa-tabix@$GFA_TABIX_VERSION $(file_xxh3 "$WALKS.idx")"
fi

LOCUS_GENES="$WORK/locus/locus-genes.jsonl"
built=''
if [ -f "$WORK/stamps/locus-genes" ]; then
  read -r built <"$WORK/stamps/locus-genes"
fi
if [ "$FROM_PUBLISHED" = 1 ] || [ ! -f "$LOCUS_GENES" ] || [ "$built" != "$BUILD_STAMP" ]; then
  node --no-warnings=ExperimentalWarning "$LOCUS_GENERATOR" \
    "$WALKS" "$GENCODE_ALT" "$WORK/locus" >"$LOCUS_GENES.part"
  mv "$LOCUS_GENES.part" "$LOCUS_GENES"
  echo "$BUILD_STAMP" >"$WORK/stamps/locus-genes"
fi

index_genes() {
  local out=$1
  # The config names the CSI. A TBI's linear index covers every contig at
  # 16 kb whatever the file holds, 160 KB a haplotype, which each lane
  # downloads; a CSI with 256 kb bins is 7 KB. The TBI stays for tabix users.
  tabix -f -p bed "$out.part"
  tabix -f --csi -m 18 -p bed "$out.part"
  if [ -z "$(tabix -l "$out.part")" ]; then
    echo "${out##*/}: the converter wrote no gene models; not stamping it" >&2
    return 1
  fi
  mv "$out.part.tbi" "$out.tbi"
  mv "$out.part.csi" "$out.csi"
  mv "$out.part" "$out"
}
export -f index_genes

REFERENCE_GENES="$WORK/genes/GRCh38.genes.bed.gz"
built=''
if [ -f "$WORK/stamps/GRCh38.converter" ]; then
  read -r built <"$WORK/stamps/GRCh38.converter"
fi
if [ "$FROM_PUBLISHED" = 1 ]; then
  for suffix in '' .tbi .csi; do
    curl -fsS -o "$REFERENCE_GENES$suffix" "$PUBLISHED_URL/GRCh38.genes.bed.gz$suffix"
  done
elif [ ! -f "$REFERENCE_GENES" ] || [ "$built" != "$CONVERTER_HASH" ]; then
  node --no-warnings=ExperimentalWarning "$CONVERTER" --reference "$GENCODE" |
    LC_ALL=C sort -k1,1 -k2,2n | bgzip -c >"$REFERENCE_GENES.part"
  index_genes "$REFERENCE_GENES"
  echo "$CONVERTER_HASH" >"$WORK/stamps/GRCh38.converter"
fi

build_genes() {
  set -euo pipefail
  local assembly=$1 source=$2 url=$3
  local raw="$WORK/raw/$assembly.$source.gff3.gz"
  if [ "$source" = liftoff ]; then
    raw="$WORK/raw/$assembly.${url##*/}"
  fi
  local out="$WORK/annotated/$assembly.genes.bed.gz"
  local stamp="$WORK/stamps/$assembly.converter" built=''
  if [ -f "$stamp" ]; then
    read -r built <"$stamp"
  fi
  if [ "$FROM_PUBLISHED" = 0 ] && [ -f "$out" ] && [ "$built" = "$BUILD_STAMP" ]; then
    return
  fi
  if [ "$FROM_PUBLISHED" = 1 ]; then
    raw="$WORK/published/$assembly.genes.bed.gz"
    url="$PUBLISHED_URL/$assembly.genes.bed.gz"
  fi
  if [ ! -f "$raw" ]; then
    curl -fsS -o "$raw.part" "$url"
    mv "$raw.part" "$raw"
  fi
  local input=("$raw" "$GENCODE" --walks "$WALKS")
  if [ "$source" = liftoff ]; then
    input=(--liftoff "$raw")
  fi
  if [ "$FROM_PUBLISHED" = 1 ]; then
    input=(--published "$raw")
    # RHD and RHCE are named by their place too, as in the full build, which
    # gives HG002 none
    if [ "$source" = cat ]; then
      input+=(--walks "$WALKS")
    fi
  fi
  node --no-warnings=ExperimentalWarning "$CONVERTER" "${input[@]}" \
    --locus-genes "$LOCUS_GENES" \
    --bases "$WORK/bases" \
    --haplotype "${assembly%.*}#${assembly##*.}" |
    LC_ALL=C sort -k1,1 -k2,2n | bgzip -c >"$out.part"
  if [ "$(bgzip -dc "$out.part" | wc -l)" = 0 ]; then
    echo "$assembly: the converter wrote no gene models; not stamping it" >&2
    return 1
  fi
  mv "$out.part" "$out"
  echo "$BUILD_STAMP" >"$stamp"
}
export -f build_genes
export WORK CONVERTER BUILD_STAMP GENCODE WALKS LOCUS_GENES FROM_PUBLISHED PUBLISHED_URL

# `HG00097.1` is the assembly for PanSN `HG00097#1`; the index is keyed by
# sample and haplotype number.
gene_tracks() {
  jq -r --arg suffix "$1" \
    '.tracks[] | select(.trackId | endswith($suffix)) | .assemblyNames[0]' \
    hprc-grch38.json
}
CAT_ASSEMBLIES=$(gene_tracks _cat_genes)
LIFTOFF_ASSEMBLIES=$(gene_tracks _liftoff_genes)
if [ -z "$CAT_ASSEMBLIES" ] || [ -z "$LIFTOFF_ASSEMBLIES" ]; then
  echo "hprc-grch38.json names no _cat_genes or no _liftoff_genes track; run website/src/pangenome/build/generatePangenomeHaplotypes.ts first" >&2
  exit 1
fi
{
  echo "$CAT_ASSEMBLIES" |
    while read -r assembly; do
      s3=$(awk -F, -v s="${assembly%.*}" -v h="${assembly##*.}" \
        '$1==s && $2==h {print $4}' "$WORK/cat_index.csv")
      if [ -z "$s3" ]; then
        echo "no CAT annotation indexed for $assembly" >&2
        exit 1
      fi
      printf '%s\ncat\n%s\n' "$assembly" \
        "https://s3-us-west-2.amazonaws.com/${s3#s3://}"
    done
  # HPRC's assembly index names HG002#1 hg002v1.1.pat and HG002#2
  # hg002v1.1.mat_MT
  echo "$LIFTOFF_ASSEMBLIES" |
    while read -r assembly; do
      case $assembly in
      HG002.1) parent=pat ;;
      HG002.2) parent=mat ;;
      *)
        echo "no Liftoff annotation for $assembly" >&2
        exit 1
        ;;
      esac
      printf '%s\nliftoff\n%s\n' "$assembly" \
        "$LIFTOFF_URL/hg002.v1.1.loff.v0.6.$parent.gff.gz"
    done
} |
  xargs -P "$JOBS" -n 3 bash -c 'build_genes "$@"' _

# The genes that CAT leaves out or cuts short, found anew each time. annotated/
# keeps the pieces that leave
MISSED="$WORK/missed/genes.tsv"
node --no-warnings=ExperimentalWarning "$MISSED_GENERATOR" \
  "$WALKS" "$GENCODE" "$GRCH38" "$REFERENCE_GENES" "$WORK/annotated" \
  "$WORK/missed" >"$MISSED.part"
mv "$MISSED.part" "$MISSED"

add_missed() {
  set -euo pipefail
  local assembly=$1
  local out="$WORK/genes/$assembly.genes.bed.gz"
  awk -F'\t' -v assembly="$assembly" '
    NR == FNR {
      if ($1 == assembly) {
        row = substr($0, length($1 FS $2 FS) + 1)
        if ($2 == "+") { print row } else { leaves[row] = 1 }
      }
      next
    }
    $0 in leaves { leaves[$0] = 0; next }
    { print }
    END {
      for (row in leaves) {
        if (leaves[row]) {
          print assembly " has no such row: " row >"/dev/stderr"
          exit 1
        }
      }
    }' "$MISSED" <(bgzip -dc "$WORK/annotated/$assembly.genes.bed.gz") |
    LC_ALL=C sort -k1,1 -k2,2n | bgzip -c >"$out.part"
  if [ -f "$out" ] && cmp -s <(bgzip -dc "$out") <(bgzip -dc "$out.part"); then
    rm "$out.part"
  else
    index_genes "$out"
  fi
}
export -f add_missed
export MISSED
printf '%s\n' "$CAT_ASSEMBLIES" "$LIFTOFF_ASSEMBLIES" |
  xargs -P "$JOBS" -n 1 bash -c 'add_missed "$@"' _

cat >"$WORK/genes/README.txt" <<EOF
HPRC release 2 gene models, one transcript per gene per haplotype, for JBrowse 2
================================================================================

A redistribution of HPRC and T2T data, not original data. Each
<sample>.<haplotype>.genes.bed.gz but HG002's is that haplotype's CAT
annotation from the release 2 index

  $CAT_INDEX

reduced to one transcript per gene as BED12, with the gene name in the name
column and the coding span as thickStart/thickEnd, sorted, bgzipped and
tabix-indexed twice: a .tbi, and the .csi with 256 kb bins that JBrowse reads.
Contig names are the assembly's own, as the annotation writes
them. The rules, which read GENCODE v48 ($GENCODE_URL),
the release CAT projected:

- A gene's model is the projection of its Ensembl canonical transcript (the
  GENCODE "Ensembl_canonical" tag on CAT's source_transcript), the one whose
  span is nearest the GRCh38 span where CAT projected it twice; failing that,
  the transcript with the longest coding sequence, then spliced length.
- Genes with no symbol are dropped: those CAT names by an Ensembl gene id, and
  CAT's own novel genes.
- Two coding genes whose models share most of their coding bases here, though
  their source transcripts lie apart on GRCh38, are one locus CAT projected two
  paralogs onto (GSTM1 onto GSTM2 where a haplotype lacks GSTM1, DRB5 onto
  DRB1). The converter keeps the gene whose source transcript's GRCh38 span
  the haplotype's walk crosses at the model, in the pangenome graph's walk file
  $WALKS_URL.
  Where the walk crosses both spans there or neither, both models stay, named
  as CAT names them.
- Genes spanning over 5 Mb are dropped.

Genes named from the haplotype's sequence
-----------------------------------------

CAT names a model by the GRCh38 gene it projected, which between near-identical
genes can be the wrong one. These are named from the haplotype's own bases, in
website/src/pangenome/build/pangenomeGeneNames.ts, HG002's too:

- SMN1 or SMN2 by c.840 in exon 7, C or T. A copy without exon 7 is SMN.
- C4A or C4B by residues 1101 to 1106 in exon 26, PCPVLD or LSPVIH. A model
  without them is C4.
- RHD or RHCE by which of GRCh38's two coding sequences has fewer differences.
  Where the haplotype's walk in the graph puts the model at the other gene, as
  for an RHD with RHCE's exons 4 to 7, it is RHD/RHCE.
- AMY1A, AMY1B and AMY1C are all AMY1: the letters are GRCh38's three places,
  and no base tells the copies apart. GRCh38's own file keeps the letters.

- CYP2D6 or CYP2D7 by the one that aligns best, where three bases of exon 1
  agree. A hybrid, as CYP2D6*68 is, is CYP2D6/CYP2D7. CYP2D6*36 is a CYP2D6 with
  CYP2D7's exon 9 and a T at c.100, and is not a CYP2D6*4. No other allele has a
  name of its own here: a CYP2D6 with that exon 9 and no T at c.100 is CYP2D6.
- UGT2B17 or UGT2B15 by the first and last coding exons, and UGT2B17/UGT2B15
  where they disagree. CFHR3 or CFHR4 by the last.
- FCGR3A or FCGR3B by four bases, and FCGR3 where they disagree. FCGR2A, FCGR2B
  or FCGR2C by both ends of the gene: one with FCGR2A's start and FCGR2C's end
  is FCGR2A/FCGR2C, and the other way round FCGR2C/FCGR2A.
- TPSAB1 where the copy is an alpha-tryptase, with A at c.83 and c.734, however
  many the haplotype has. TPSB2 where it is the haplotype's only beta III, with G
  at both and at c.158. Beta I and beta II are found at either gene, so no base
  names them. Where one copy alone has no name so, beside others that are all
  TPSAB1 or all TPSB2, it is the other gene. Else it is TPSAB1/TPSB2.

The name says which gene the copy is at those bases.

GRCh38.genes.bed.gz is GRCh38's own, from the same GENCODE v48 by the same
rules, each transcript standing as its own source, so the reference lane names
and draws a gene as the haplotype lanes do. The config draws only the coding
models of every file here (thickStart < thickEnd); the non-coding ones stay in
the files.

Genes and copies CAT gives no model
-----------------------------------

CAT projects GENCODE's primary-assembly annotation, so it gives no model to a
gene that only GRCh38's alt contigs hold. It also gives none to some further
copies of a gene, and to CYP2D6 on 158 haplotypes that have it once. website/src/pangenome/build/generatePangenomeLocusGenes.ts
adds one for each locus in website/src/pangenome/build/pangenomeLocusGenes.ts:

$(cat "$WORK/locus/summary.txt")

- The window searched is the haplotype's stretch of the pangenome graph's walk
  across the GRCh38 span that holds the gene, or beside the insertion that
  does, read from the haplotype's HPRC release 2 assembly.
- minimap2 -x splice:hq splices the gene's transcript onto that window. The
  transcript's exons come from GENCODE's alt-aware annotation
  $GENCODE_ALT_URL
  and their bases from the contig at NCBI. The model's exons are the
  alignment's blocks between introns, and its coding span holds the CDS's
  aligned bases.
- The candidate gene that aligns best names each copy, and the copy gets a
  model when that gene aligns at 95% identity or more over 90% of its
  transcript. The model replaces the CAT models of the gene's family that
  overlap it on its strand. At GSTT2, HPR and C4 it is added only where CAT has
  no coding gene on that strand, and CAT's own models stay.
- A haplotype with GSTT1 has GSTT4 on one side of it and GSTTP2 on the other.
  CAT calls GSTTP2 GSTT4 and gives GSTT4 no model.
- GSTT2 and GSTT2B are 99.8% alike, and the name of either can be the other's.
- DDT and DDTL overlap at their ends, on opposite strands. CAT gives DDT no
  model on 250 haplotypes. On 90, a 2.2 kb inversion has swapped the last exons
  of the two, and CAT names them the wrong way round or cuts one short.
- KIR2DL5 stands for KIR2DL5A and KIR2DL5B, whose coding sequences one base
  tells apart. Which it is, its place in the cluster says.

Genes CAT leaves out or cuts short
----------------------------------

CAT v1.3 leaves out coding genes that GRCh38 and the haplotype both have, CDK12
on 400 of 462 haplotypes. Of others it has only a piece, a short transcript where
it lost the canonical one: NF1 was three exons with 41 coding bases on 400.
website/src/pangenome/build/generatePangenomeMissedGenes.ts adds the whole gene
with a score of 1, in column 5. Every other row has a score of 0, and is from the
annotation or from one of the loci above.

$(cat "$WORK/missed/summary.txt")

It looks for each coding gene of GRCh38.genes.bed.gz, except those of chrM and
chrY, in the haplotypes whose file has no coding model of that name with 98% of
GRCh38's coding bases. GRCh38's transcript is spliced onto the haplotype's
assembly where its walk in the graph crosses the gene, as for the loci above, and
the model is that alignment. Where the haplotype has more sequence inside an exon,
that sequence is part of the exon. What the alignment skips beside an intron is
part of the intron, as at FGFR1's ninth, which starts with GA where most start
with GT. The gene is added where all of these hold:

1. It aligns at 95% identity or more over 90% of the transcript.
2. None of its coding bases are in a coding gene that the file has there. A gene
   that shares coding bases with it on GRCh38 too may share them here, as
   FAM120A does with FAM120AOS.
3. Its coding sequence is whole in the haplotype's own bases: it starts with a
   start codon, ends with the first stop codon in frame, and is at least 98% as
   long as GRCh38's.
4. Its coding bases differ from GRCh38's transcript of the gene less than from
   any other transcript of GRCh38.genes.bed.gz, pseudogenes included, and less
   than from any other place on GRCh38's chromosomes ($GRCH38_URL).
   A gene that is as near to another is left out, even where the two share those
   bases of GRCh38, as a gene and its readthrough do.
5. HPRC's second annotation of the same assembly, made with Liftoff, has a coding
   gene of that name on that strand over at least half of those coding bases, and
   no other gene over any of them, except as in test 2. Its files are listed in

     $HPRC_LIFTOFF_INDEX

   Genes that GRCh38 has twice by mistake on chr21, such as CBS and U2AF1, are
   added without test 5, because Liftoff gives them the false copy's name or
   none. GENCODE gives the false copies the gene_type "artifact", and test 4
   leaves those copies out.

The gene takes the place of the pieces of its name in the same stretch of the
haplotype's walk across it. They need not overlap it: NF1's was of a transcript
that starts 1.2 kb past the end of the one drawn. Where a test fails the piece
stays. A lone exon of 100 coding bases that CAT calls HLA-DRB5, on 69 haplotypes
that have HLA-DRB4 in its place, is left out.

A rebuild from these files looks for each of these genes again, and gives the same
files. The pieces that gave way are not in them, so rules that add fewer genes
would leave gaps there, and need a full build from CAT's annotations.

Of 119 genes that v1.3 leaves out of three haplotypes, HPRC's CAT v1.1 had 71.
HG002 gets no gene here, because its one annotation is Liftoff's.

What these miss, because CAT does:

- A gene that fails one of the five tests above, as MUC19 does on 400 haplotypes.
- A gene that the haplotype has where its walk in the graph does not cross it. On
  20 haplotypes TTLL2 is turned round, 140 kb away.
- A further copy of a gene outside the loci above, since a gene is looked for only
  where a file has none whole. Count copies from these files at those loci alone.
- A gene only GRCh38's alt contigs hold, outside the loci above, has no model
  of its own. A copy of one is labelled with whichever GRCh38 paralog CAT
  projected onto it.
- HG00272 has no walk in the graph's file, so the loci above are not read in it,
  no gene is added, and CAT's names stay: HG00272.2's KIR2DS2 is KIR2DP1 and its
  KIR2DL2 is KIR2DL3.
- An extra copy CAT calls a novel isoform of a neighbouring gene has no model:
  HG01346#1's second GSTM1 is a "GSTM2" putative_novel_isoform.

What is still wrong, counted
----------------------------

On 29 December 2026 each of GRCh38's 19,843 coding genes was looked for on each
of these 464 haplotypes, by code apart from the build's: in these files, and where
a file does not draw the gene whole in its place, in the haplotype's own bases.
The haplotype's walk crosses or skips the gene in 9,082,165 cases:

  9,011,689  right
     56,493  right too: the haplotype does not have the gene whole
      4,838  a piece is drawn, and the haplotype has the whole gene
      3,223  not drawn, and the haplotype has it
      1,470  drawn under the name of a gene much like it
      4,452  can't tell: two genes are too alike, or the assembly breaks there

TPSAB1 and TPSB2 were counted again on 31 December, by the type of tryptase. The
first count did not see an alpha-tryptase, which is TPSAB1, under the name TPSB2
on 203 haplotypes.

known-issues.tsv, beside this file, has each case of the last four. By gene,
with the number of haplotypes:

- A piece:
  SELENON 460, SELENOH 460, GPX1 460, UFSP1 460, CTRB1 411, RNF215 276, SPINK14
  238, SIRPB1 183, TCAF2 178, ANKRD36B 173, GHR 142, NOMO2 127, PSG9 96, MISFA
  93, NBPF14 78, MSH5 69, LPA 67, AKR1C8 51, TTC34 38, KSR1 34, NSF 33, NPIPB5
  33, IGHG3 26, NPIPB3 25, and 627 of 247 other genes
- Not drawn:
  MUC19 111, KRTAP9-8 98, IGHD3OR15-3A 81, IGHD5OR15-5A 76, IGHD4OR15-4A 76,
  IGHD2OR15-2A 76, IGHD1OR15-1A 76, SPDYE8 71, H2AB3 62, DMRTC1 61, PRR20E 56,
  OPN1MW2 50, CT47A3 49, NPIPB5 47, CT47A4 46, NUDT4B 45, AP1B1 45, ARL17A 34,
  CT45A1 32, NBPF1 32, TCAF2 30, FAM86B2 27, CT47A11 27, DEFB108C 27, and 1,888
  of 742 other genes
- Another name:
  TMEM191C 242 (as TMEM191B), NOMO3 188 (as NOMO1), FAM86B2 149 (as FAM86B1),
  NPIPB12 109 (as NPIPB13), PGA3 77 (as PGA4), NPIPB3 50 (as NPIPB5), GOLGA6B
  46 (as GOLGA6A), OR2T5 37 (as OR2T29), OR2T2 36 (as OR2T35), CNTNAP3 28 (as
  CNTNAP3C), GOLGA8R 27 (as GOLGA8O), GOLGA8O 25 (as GOLGA8R), OR51A4 24 (as
  OR51A2), EIF3C 23 (as EIF3CL), GOLGA8M 22 (as GOLGA8J), OR2T3 21 (as OR2T34),
  NBPF14 21 (as NBPF10), GOLGA8Q 17 (as GOLGA8O), NPIPA1 16 (as NPIPA8), CKMT1A
  15 (as CKMT1B), GTF2H2C 13 (as GTF2H2), NPIPB5 13 (as NPIPB13), UPK3BL2 11
  (as UPK3BL1), LGALS9B 11 (as LGALS9C), and 249 of 109 other genes
- Can't tell:
  DEFB107B 388, OR4F16 260, OR2T5 252, DEFB109B 235, DEFB130B 195, TP53TG3C
  193, CT47A3 186, CT47A2 177, CT47A4 174, SPDYE11 96, NXF2 88, TP53TG3E 81,
  GOLGA8F 80, TPSB2 71, TPSAB1 70, SPDYE17 67, SPDYE8 67, PRAMEF25 64, SPDYE14
  63, DEFB106B 61, F8A2 60, PRR20D 59, DEFB104B 55, PRR20B 48, and 1,362 of 294
  other genes

The count does not see two genes much alike that are both drawn whole, each under
the other's name; a further copy of a gene; chrY; or a gene that the haplotype's
walk does not reach, as where its contig ends.

For the tryptases alone further copies were looked for too. 15 haplotypes have one
that no file draws, and known-issues.tsv has each: 3 are TPSAB1, and 12 can be
either gene.

HG002
-----

CAT does not annotate HG002, whose release 2 assembly is the T2T Q100
hg002v1.1 (haplotype 1 is hg002v1.1.pat, 2 is hg002v1.1.mat_MT). HG002.1 and
HG002.2 are JHU's Liftoff annotation of that assembly, v0.6:

  $LIFTOFF_URL/hg002.v1.1.loff.v0.6.{pat,mat}.gff.gz

which lifts RefSeq v110 from T2T-CHM13 and adds extra copies that miniprot
finds; see the README.txt there, https://github.com/marbl/HG002 and Hansen et
al., A complete diploid human genome benchmark for personalized genomics, Cell
2026 (https://doi.org/10.1016/j.cell.2026.06.016). It omits chrM and the
functional V(D)J gene segments; its V segment pseudogenes and C regions stay,
and so do their models here. The rules match CAT's where the data allows:

- A gene's model is its MANE Select transcript; failing that, the transcript
  with the longest coding sequence, then spliced length.
- A transcript that runs past its gene row is passed over: on HG002.1 one of
  KLRC2's spans both tandem copies.
- A gene row without transcripts (pseudogenes, V segment pseudogenes, C
  regions, rRNA), or whose only transcripts run past it, is one non-coding
  block over the gene.
- Genes with no symbol are dropped: RefSeq's LOC placeholders and the few named
  by a transcript assembly id (XLOC_, TCONS_). So are RefSeq's gene clusters
  (gene_biotype "other": PCDHA@, UGT1A, TRB, IGL), which span their member
  genes, and genes spanning over 5 Mb.
- Contigs drop Liftoff's _PATERNAL/_MATERNAL suffix, to match the assembly.
- No paralog step: Liftoff places a gene once per locus, and the coding genes
  that overlap there are readthroughs and clustered genes that share exons on
  the reference too.
- The loci above run as for every haplotype. Liftoff has GSTT1 and LILRA3
  (miniprot's, coding exons only) but no HLA-DRB3, -DRB4 or -DRB5, since
  RefSeq places those on GRCh38's alt contigs. On HG002.1 Liftoff's HLA-DRB6
  lies on the 3' exons of the DRB4 the locus step finds, which replaces it.

HPRC and T2T data are released under CC0; see
https://github.com/human-pangenomics/hpp_pangenome_resources for the release
and its terms.

Read by the haplotype lanes of https://jbrowse.org/pangenome/hprc-grch38/config.json.
Rebuilt by website/pangenome-config/buildHprcGenes.sh in
https://github.com/GMOD/jb2hubs with $(bgzip --version | head -1),
$(tabix --version | head -1) and node $(node --version).

Files
-----

$(cd "$WORK/genes" && for f in *.genes.bed.gz; do printf '  %s  %s bytes\n' "$f" "$(stat -c %s "$f")"; done)
EOF

./checkHprcGeneNames.py "$WORK/genes"
./checkHprcKirNames.py "$WORK/genes"

if [ "$FROM_PUBLISHED" = 1 ]; then
  # by their rows, since another bgzip writes the same rows as other bytes
  for out in "$WORK"/genes/*.genes.bed.gz; do
    if ! cmp -s <(bgzip -dc "$out") <(curl -fsS "$PUBLISHED_URL/${out##*/}" | bgzip -dc); then
      echo "${out##*/}"
    fi
  done >"$WORK/changed.txt"
  log "FROM_PUBLISHED=1: $(wc -l <"$WORK/changed.txt") file(s) of $WORK/genes differ from those published, listed in $WORK/changed.txt; not synced"
  exit 0
fi
if [ "${PUBLISH:-1}" = 0 ]; then
  log "PUBLISH=0: built in $WORK/genes, not synced to $DEST"
  exit 0
fi
changed=$(rclone_sync_with_indexes "$WORK/genes" "$DEST" --exclude "*.part")
log "$changed object(s) changed under $DEST"
if [ "$changed" -gt 0 ]; then
  cloudfront_invalidate "/pangenome/hprc-grch38/genes/*"
fi
