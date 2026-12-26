"""Take the bases REF and ALT share off their ends, down to the one the change is anchored on.

`bcftools norm -m -any` splits a site into its alleles and leaves each on the site's whole REF. So
a 108 bp deletion at chr13:111,697,177 had a REF of 85,370 bp, of which ALT repeats 85,261, and a
display drew 85 kb as deleted. Of HPRC's losses in format v6 one in eight had 50 bp or more to
spare. An inversion is left as it is.

What the two share at the end goes first, so a change in a repeat stands as far left as it can.
Alleles that become one change this way are records of one place and size, which
collapseSiteAlleles.py makes one, with each haplotype in it once.

Usage: trimAlleles.py < one-allele-per-record.vcf > trimmed.vcf, one chromosome, in order again
"""

import sys

records, apart, shortened = [], set(), 0
for line in sys.stdin:
    if line.startswith('#'):
        sys.stdout.write(line)
        continue
    f = line.split('\t', 8)
    apart.add((f[1], f[3], f[4]))
    ref, alt = f[3].upper(), f[4].upper()
    if len(ref) != len(alt) and 'SVTYPE=INV' not in f[7].split(';'):
        shared = min(len(ref), len(alt)) - 1
        tail = 0
        while tail < shared and ref[-1 - tail] == alt[-1 - tail]:
            tail += 1
        head = 0
        while head < shared - tail and ref[head] == alt[head] and ref[head + 1] == alt[head + 1]:
            head += 1
        if head or tail:
            shortened += 1
            f[1] = str(int(f[1]) + head)
            f[3] = f[3][head : len(ref) - tail]
            f[4] = f[4][head : len(alt) - tail]
    records.append((int(f[1]), '\t'.join(f)))
records.sort(key=lambda r: r[0])
sys.stdout.writelines(line for _, line in records)
now = {tuple(line.split('\t', 5)[i] for i in (1, 3, 4)) for _, line in records}
print(f'alleles cut to their change: {shortened}', file=sys.stderr)
print(f'changes written as two alleles or more before: {len(apart) - len(now)}', file=sys.stderr)
