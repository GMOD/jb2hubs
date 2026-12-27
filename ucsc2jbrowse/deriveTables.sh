#!/bin/bash

#
# deriveTables.sh
#
# Derives the tabix files behind one kind of golden-path table: a bgzipped BED
# from a BED or RepeatMasker table, a GFF3 from a genePred one.
#
# Usage: ./deriveTables.sh <bed|rmsk|genes> <db download dir>...
#

set -euo pipefail

source "$(dirname "$0")/common.sh"

GFF_DIR="$(cd "$(dirname "$0")" && pwd)/gff"
export GFF_DIR

# The ncbiRefSeq family shares one Link table, except Historical, which has its
# own and whose retired accessions NCBI's current GFF does not hold.
link_table() {
  local db_dir="$1" key="$2"
  if [ -f "$db_dir/${key}Link.sql" ]; then
    echo "$db_dir/${key}Link"
  elif [ "$key" = ncbiRefSeqHistorical ] && [ -f "$db_dir/ncbiRefSeqLinkHistorical.sql" ]; then
    echo "$db_dir/ncbiRefSeqLinkHistorical"
  elif [[ "$key" == ncbiRefSeq* ]] && [ -f "$db_dir/ncbiRefSeqLink.sql" ]; then
    echo "$db_dir/ncbiRefSeqLink"
  fi
}

# The table holding the symbols of a gene set UCSC names by id: without it an
# Ensembl gene reads ENSMUSG00000051951 and a UCSC one uc007aeu.1-gene.
symbol_table() {
  local db_dir="$1" key="$2" table
  case "$key" in
    ensGene) set -- ensemblToGeneName sgdToName ;;
    knownGene) set -- kgXref ;;
    flyBaseGene) set -- flyBase2004Xref ;;
    sgdGene) set -- sgdToName ;;
    sangerGene) set -- orfToGene ;;
    *) set -- ;;
  esac
  for table in "$@"; do
    if [ -f "$db_dir/$table.sql" ] && [ -f "$db_dir/$table.txt.gz" ]; then
      echo "$db_dir/$table"
      return
    fi
  done
}

# What else a gene table is derived from, into the caller's `args` for
# genePredToGff.ts and `sources` for the rebuild stamp.
gene_sources() {
  local db="$1" db_dir="$2" key="$3" link symbols ncbi_gff="$GFF_DIR/$1.gff.gz"
  link=$(link_table "$db_dir" "$key")
  if [ -n "$link" ]; then
    args+=(--link "$link.sql" "$link.txt.gz")
    sources+=("$link.txt.gz")
  fi
  symbols=$(symbol_table "$db_dir" "$key")
  if [ -n "$symbols" ]; then
    args+=(--symbols "$symbols.sql" "$symbols.txt.gz")
    sources+=("$symbols.txt.gz")
  fi
  if [[ "$key" == ncbiRefSeq* ]] && [ "$key" != ncbiRefSeqHistorical ] && [ -f "$ncbi_gff.csi" ]; then
    args+=(--ncbi-gff "$ncbi_gff")
    sources+=("$ncbi_gff")
  fi
}
export -f link_table symbol_table gene_sources

# One table to its file, unless the file is current.
derive_table() {
  local kind="$1" db="$2" table="$3/$4" out="$5/$4"
  local converter=src/tableToBed.ts preset=bed sorter=(sort_if_needed) args=() sources=()
  if [ "$kind" = genes ]; then
    converter=src/genePredToGff.ts preset=gff sorter=("$JBROWSE_CLI" sort-gff)
    gene_sources "$db" "$3" "$4"
  fi
  # a trackDb entry can name a table UCSC does not publish
  if [ -f "$table.sql" ] && needs_rebuild "$out.$preset.gz" "$table.txt.gz" "$out.hash" "${sources[@]}"; then
    node "$converter" "$table.sql" "$table.txt.gz" "${args[@]}" >"$out.tmp"
    write_indexed_gz_from "$out.$preset.gz" "$preset" "${sorter[@]}" "$out.tmp"
    rm -f "$out.tmp"
    save_rebuild_stamp "$out.$preset.gz" "$table.txt.gz" "$out.hash" "${sources[@]}"
  fi
}
export -f derive_table

process_assembly() {
  local assembly_name assembly_results_dir db_dir key
  assembly_paths "$1"
  local tracks_json="$assembly_results_dir/tracks.json"
  if [ -f "$tracks_json" ]; then
    jq -r --arg types "$TABLE_TYPES" \
      'to_entries[] | select(.value.type | test($types)) | .key' "$tracks_json" |
      derivable_keys "$assembly_name" "$tracks_json" | while read -r key; do
      derive_table "$TABLE_KIND" "$assembly_name" "$db_dir" "$key" "$assembly_results_dir"
    done
  fi
}
export -f process_assembly

TABLE_KIND="${1:-}"
case "$TABLE_KIND" in
  bed) TABLE_TYPES='^(bed|peptideMapping)' ;;
  rmsk) TABLE_TYPES='^rmsk' ;;
  genes) TABLE_TYPES='^genePred' ;;
  *)
    echo "usage: $0 <bed|rmsk|genes> <db download dir>..." >&2
    exit 1
    ;;
esac
export TABLE_KIND TABLE_TYPES
shift

run_for_assemblies_lenient process_assembly "deriving $TABLE_KIND tables" "$@"
