"""List the haplotypes whose allele at a snarl has a gap in their assembly.

A run of N is a gap: the assembler knew the order of its two sides and not what lies
between, and its length is often a placeholder. An allele that holds one has no known
length, so the reference it seems to replace is not known to be missing.

Reads a `vg deconstruct` VCF, before vcfbub and vcfwave, on stdin. Prints
`snarl sample copy` for each haplotype whose allele has 10 N or more in a row, the copy
counted from 0 in its genotype. `maskGapAlleles.py` reads the list.
"""

import re
import sys

GAP = re.compile('[Nn]{10}')
samples = []
for line in sys.stdin:
    if line.startswith('#'):
        if line.startswith('#CHROM'):
            samples = line.rstrip('\n').split('\t')[9:]
        continue
    f = line.rstrip('\n').split('\t')
    gaps = {str(n) for n, alt in enumerate(f[4].split(','), 1) if GAP.search(alt)}
    if gaps:
        snarl = f[2].split(';')[0]
        for sample, call in zip(samples, f[9:]):
            for copy, allele in enumerate(re.split('[|/]', call.split(':')[0])):
                if allele in gaps:
                    print(snarl, sample, copy, sep='\t')
