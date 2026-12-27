#!/bin/bash
#
# deriveTables.test.sh
#
# Runs deriveTables.sh over one small database of each kind of table.
# Run: ./deriveTables.test.sh
#

set -uo pipefail
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
export UCSC_DOWNLOADS_DIR="$root/dl" UCSC_BUILT_DIR="$root/built"
cd "$(dirname "$0")" || exit 1

fail=0
check() {
  local desc="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then
    echo "ok   - $desc"
  else
    echo "FAIL - $desc"
    echo "       expected: $expected"
    echo "       actual:   $actual"
    fail=1
  fi
}

db="$root/dl/db1/db1/database"
built="$root/built/db1"
mkdir -p "$db" "$built"

# table <name> <trackDb type> <columns> <rows>
tracks='{}'
table() {
  local name="$1" type="$2" columns="$3" rows="$4" c
  {
    echo "CREATE TABLE \`$name\` ("
    for c in $columns; do echo "  \`$c\` varchar(255) NOT NULL,"; done
    echo "  KEY \`k\` (\`${columns%% *}\`)"
    echo ") ENGINE=MyISAM DEFAULT CHARSET=latin1;"
  } >"$db/$name.sql"
  printf '%b' "$rows" | gzip >"$db/$name.txt.gz"
  [ -z "$type" ] || tracks=$(jq --arg n "$name" --arg t "$type" \
    '.[$n] = {tableName: $n, type: $t, settings: "", html: "", longLabel: $n, shortLabel: $n, grp: "map"}' <<<"$tracks")
}
table binned 'bed 4 .' 'bin chrom chromStart chromEnd name' '9\tchr1\t50\t60\tlater\n1\tchr1\t5\t6\ttwo \\\n lines\n'
table unbinned 'bed 4 .' 'chrom chromStart chromEnd name' 'chr2\t5\t6\ta\n'
table rmsk rmsk 'bin swScore milliDiv milliDel milliIns genoName genoStart genoEnd genoLeft strand repName repClass repFamily repStart repEnd repLeft id' \
  '1\t10\t2\t3\t4\tchr1\t7\t9\t-1\t+\tAluY\tSINE\tAlu\t1\t2\t3\t1\n'
table ensGene 'genePred' 'bin name chrom strand txStart txEnd cdsStart cdsEnd exonCount exonStarts exonEnds score name2 cdsStartStat cdsEndStat exonFrames' \
  '1\tENST1\tchr1\t+\t10\t90\t20\t80\t1\t10,\t90,\t0\tENSG1\tcmpl\tcmpl\t0,\n'
table ensemblToGeneName '' 'name value' 'ENST1\tXkr4\n'
tracks=$(jq '.unpublished = .binned' <<<"$tracks")
echo "$tracks" >"$built/tracks.json"

for kind in bed rmsk genes; do
  ./deriveTables.sh "$kind" "$root/dl/db1" >"$root/$kind.log" 2>&1
  check "$kind tables derive" 0 "$?"
done

rows() { bgzip -dc "$built/$1" | grep -v '^#' | paste -sd'|'; }
check "a BED table loses its bin, sorts, and joins a continued row" \
  $'chr1\t5\t6\ttwo   lines|chr1\t50\t60\tlater' "$(rows binned.bed.gz)"
check "its header names what is left" $'#chrom\tchromStart\tchromEnd\tname' \
  "$(bgzip -dc "$built/binned.bed.gz" | head -1)"
check "a table without a bin keeps its chrom" $'chr2\t5\t6\ta' "$(rows unbinned.bed.gz)"
check "a RepeatMasker table is a BED by repeat name" $'chr1\t7\t9\tAluY\t+' \
  "$(rows rmsk.bed.gz | cut -f1-5)"
check "a gene has the symbol from the table beside it" "Name=Xkr4" \
  "$(bgzip -dc "$built/ensGene.gff.gz" | awk '$3 == "gene"' | grep -o 'Name=[^;]*')"
check "every file is indexed, and nothing else is left" \
  "binned.bed.gz binned.bed.gz.csi binned.hash ensGene.gff.gz ensGene.gff.gz.csi ensGene.hash rmsk.bed.gz rmsk.bed.gz.csi rmsk.hash tracks.json unbinned.bed.gz unbinned.bed.gz.csi unbinned.hash" \
  "$(find "$built" -type f -printf '%f\n' | LC_ALL=C sort | paste -sd' ')"

touch -d 2001-01-01 "$built/ensGene.gff.gz" "$built/binned.bed.gz"
printf 'ENST1\tXkr4b\n' | gzip >"$db/ensemblToGeneName.txt.gz"
./deriveTables.sh genes "$root/dl/db1" >/dev/null 2>&1
./deriveTables.sh bed "$root/dl/db1" >/dev/null 2>&1
check "a new symbol table alone derives its genes again" "Name=Xkr4b" \
  "$(bgzip -dc "$built/ensGene.gff.gz" | awk '$3 == "gene"' | grep -o 'Name=[^;]*')"
check "a table that did not change is left alone" "2001-01-01" \
  "$(date -r "$built/binned.bed.gz" +%F)"

./deriveTables.sh snps "$root/dl/db1" >/dev/null 2>&1
check "an unknown kind is refused" 1 "$?"

if [ "$fail" -ne 0 ]; then
  cat "$root"/*.log
fi
exit $fail
