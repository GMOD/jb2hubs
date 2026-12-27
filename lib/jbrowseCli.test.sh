#!/bin/bash
#
# lib/jbrowseCli.test.sh
#
# Runs the pinned JBrowse CLI (JBROWSE_CLI) through every command the
# pipelines call, on fixtures small enough for CI: --version, sort-gff,
# make-pif and text-index, the last through textIndex.sh as both pipelines call
# it. The CLI resolves its own @jbrowse/* dependencies by semver range, so a
# lockfile change can break it with package.json untouched; on 2026-10-09 one
# did, and every UCSC text index failed for five days before anyone looked.
# Needs `pnpm install`, GNU parallel and gzip.
# Run: ./lib/jbrowseCli.test.sh
#

set -uo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
source "$repo/lib/common.sh"

fail=0
check() {
  local desc="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then
    echo "ok   - $desc"
  else
    echo "FAIL - $desc (expected '$expected', got '$actual')"
    fail=1
  fi
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

gff_row() {
  printf '%s\tRefSeq\tgene\t%s\t%s\t.\t+\t.\tID=%s;Name=%s;gene_synonym=%s;locus_tag=%s\n' "$@"
}
{
  printf '##gff-version 3\n'
  gff_row chr1 5000 6000 gene-PAX6 PAX6 AN2 FAKE_0002
  gff_row chr1 100 900 gene-TP53 TP53 LFS1 FAKE_0001
} >"$tmp/unsorted.gff"

version=$("$JBROWSE_CLI" --version)
check "--version exits 0" 0 "$?"
check "--version names the build" 0 "$([ -n "$version" ] && echo 0 || echo 1)"

"$JBROWSE_CLI" sort-gff "$tmp/unsorted.gff" >"$tmp/sorted.gff"
check "sort-gff exits 0" 0 "$?"
check "sort-gff orders genes by start" "TP53 PAX6" \
  "$(grep -v '^#' "$tmp/sorted.gff" | sed 's/.*Name=\([^;]*\).*/\1/' | paste -sd' ')"

printf 'q1\t1000\t0\t1000\t+\tt1\t1000\t0\t1000\t1000\t1000\t60\tcg:Z:1000M\n' >"$tmp/chain.paf"
"$JBROWSE_CLI" make-pif "$tmp/chain.paf" --csi --out "$tmp/chain.pif.gz" >/dev/null 2>&1
check "make-pif exits 0" 0 "$?"
check "make-pif writes a CSI index" 0 "$([ -s "$tmp/chain.pif.gz.csi" ] && echo 0 || echo 1)"
check "make-pif writes both strands of the record" "qq1 tt1" \
  "$(gzip -dc "$tmp/chain.pif.gz" | cut -f1 | grep -E '^(qq1|tt1)$' | sort | paste -sd' ')"

gzip -c "$tmp/sorted.gff" >"$tmp/genes.gff.gz"

# A config holding one gene track over the fixture, named the way each pipeline
# names its indexed track, with the track's own textSearching if given.
write_config() {
  local dir="$1" asm="$2" track="$3" searching="{}"
  if [ $# -ge 4 ]; then
    searching="$4"
  fi
  mkdir -p "$dir"
  cp "$tmp/genes.gff.gz" "$dir/genes.gff.gz"
  cat >"$dir/config.json" <<EOF
{
  "assemblies": [
    {
      "name": "$asm",
      "sequence": {
        "type": "ReferenceSequenceTrack",
        "trackId": "$asm-ReferenceSequenceTrack",
        "adapter": { "type": "TwoBitAdapter", "uri": "$asm.2bit" }
      }
    }
  ],
  "tracks": [
    {
      "type": "FeatureTrack",
      "trackId": "$track",
      "name": "Genes",
      "assemblyNames": ["$asm"],
      "adapter": {
        "type": "Gff3TabixAdapter",
        "gffGzLocation": { "uri": "genes.gff.gz" },
        "index": { "location": { "uri": "genes.gff.gz.tbi" } }
      },
      "textSearching": $searching
    }
  ]
}
EOF
}

ucsc="$tmp/ucsc/fake1"
write_config "$ucsc" fake1 fake1-ncbiRefSeq
printf '%s\t%s\t%s\t%s\t%s\n' "$ucsc" fake1-ncbiRefSeq Name,ID,gene_synonym fake1 ucsc-stamp |
  "$repo/lib/textIndex.sh" 8 >/dev/null 2>"$tmp/ucsc.err"
check "textIndex.sh exits 0 for a UCSC assembly" 0 "$?"
check "the UCSC index finds a gene by name" 1 "$(grep -c '^tp53 ' "$ucsc/trix/fake1.ix" 2>/dev/null)"
check "the UCSC index finds a gene by gene_synonym" 1 "$(grep -c '^an2 ' "$ucsc/trix/fake1.ix" 2>/dev/null)"
check "the UCSC index writes its meta file" 0 "$([ -s "$ucsc/trix/fake1_meta.json" ] && echo 0 || echo 1)"
check "the UCSC index is stamped once written" ucsc-stamp "$(cat "$ucsc/trix/indexed.hash" 2>/dev/null)"

acc=GCF_000000001.1
genark="$tmp/genark/$acc"
write_config "$genark" "$acc" "$acc-ncbiGff" '{ "indexingAttributes": ["Name", "gene_synonym", "locus_tag"] }'
printf '%s\t%s\t-\t%s\t%s\n' "$genark" "$acc-ncbiGff" "$acc" genark-stamp |
  "$repo/lib/textIndex.sh" 16 >/dev/null 2>"$tmp/genark.err"
check "textIndex.sh exits 0 for a GenArk hub" 0 "$?"
check "the GenArk index finds a gene by name" 1 "$(grep -c '^pax6 ' "$genark/trix/$acc.ix" 2>/dev/null)"
check "the GenArk index finds a gene by locus_tag, under the track's own policy" 1 \
  "$(grep -c '^fake_0002 ' "$genark/trix/$acc.ix" 2>/dev/null)"
check "the GenArk index leaves out the ID its policy does not name" 0 \
  "$(grep -c '^gene-pax6 ' "$genark/trix/$acc.ix" 2>/dev/null)"
check "the GenArk index is stamped once written" genark-stamp "$(cat "$genark/trix/indexed.hash" 2>/dev/null)"

# A viral GFF of CDS and region rows indexes nothing, which is still an index.
cds_acc=GCF_000000002.1
cds_only="$tmp/genark/$cds_acc"
write_config "$cds_only" "$cds_acc" "$cds_acc-ncbiGff" '{ "indexingFeatureTypesToExclude": ["CDS", "region"] }'
printf '##gff-version 3\nchr1\tRefSeq\tCDS\t100\t900\t.\t+\t0\tID=cds-1;Name=YP_1.1\n' | gzip -c >"$cds_only/genes.gff.gz"
printf '%s\t%s\t-\t%s\t%s\n' "$cds_only" "$cds_acc-ncbiGff" "$cds_acc" cds-stamp |
  "$repo/lib/textIndex.sh" 16 >/dev/null 2>>"$tmp/genark.err"
check "an index of a GFF with nothing to index exits 0" 0 "$?"
check "an index of a GFF with nothing to index is stamped" cds-stamp "$(cat "$cds_only/trix/indexed.hash" 2>/dev/null)"

if [ "$fail" -ne 0 ]; then
  echo "--- textIndex.sh stderr ---"
  cat "$tmp/ucsc.err" "$tmp/genark.err"
fi
exit $fail
