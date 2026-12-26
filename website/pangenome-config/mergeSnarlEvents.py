"""Merge one snarl's records that state one event at different anchors.

Usage: mergeSnarlEvents.py <x.walks.gz> <prefix of its sequence names> <segments.py's prefix>
         [members.tsv] < collapsed.vcf > merged.vcf

Reads the uncompressed output of collapseSiteAlleles.py for one chromosome.
vcfwave anchors an event at a different base for each sequence variant of it,
so GSTT1's 54 kb insertion is six records within 733 bp and LCE3's 32 kb
deletion two records 4 bp apart, each holding a share of the carriers. Records
merge when they:

- name one snarl: the ID's first `;` field, less vcfwave's `_<n>` suffix
- are one SV type with sizes within PCTSIZE of each other, and deletions leave
  ALTs within RESIDUAL_BP of each other, as collapseSiteAlleles.py merges
- start within the event's size, MIN_REACH at least, of the cluster's end, the
  reach mergeSplitEvents in pangenomeSvStates.ts gives the map
- share no carrier haplotype, so a haplotype with two copies keeps both, and
  have no unphased carrier, whose haplotype cannot be told
- are losses whose every carrier has a contig that bears out the stretch the merged record names as
  well as the one its own names, give or take AS_WELL on lineUp.mjs' scale (holdLosses.py). By
  distance alone HG03050#2 was given a 16 kb deletion at chrX:3.77 Mb that it walks 99.5% of, for
  the 15.3 kb one it has right after it

The merged record takes the fields of the member with the most carriers, the
union of CONFLICT and NumCollapsed summed. A haplotype carries it if it carried
any member, is reference if called reference on any, and is missing otherwise.
Output is sorted by POS. AC/AF/AN are stale until `bcftools +fill-tags`.

members.tsv, when named, gets one line per output record: CHROM, POS and the
comma-joined ordinals of the input records it holds.
"""

import collections
import os
import sys

# python3 -I leaves a script's own folder out
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from holdLosses import change
from lineUp import Contigs, around

PCTSIZE = 0.95
RESIDUAL_BP = 50
MIN_REACH = 1000
AS_WELL = 0.1
NUM_COLLAPSED = (
    '##INFO=<ID=NumCollapsed,Number=1,Type=Integer,'
    'Description="Alleles of one SV type and size merged into this record, '
    'at one site or across one snarl\'s anchors">\n'
)


def snarl_of(rec_id):
    first = rec_id.split(';')[0]
    if first == '.':
        return None
    head, _, tail = first.rpartition('_')
    return head if head and tail.isdigit() else first


def kind_and_size(f):
    if 'SVTYPE=INV' in f[7].split(';'):
        return 'INV', len(f[4])
    delta = len(f[4]) - len(f[3])
    return ('INS' if delta > 0 else 'DEL'), abs(delta)


def phased_carriers(gts):
    """The carrier haplotypes, or None when a carrier's call is unphased."""
    out = set()
    for i, g in enumerate(gts):
        a = g.split(':')[0]
        calls = a.replace('/', '|').split('|')
        alts = [hp for hp, c in enumerate(calls) if c not in ('0', '.')]
        if alts and '/' in a:
            return None
        out.update((i, hp) for hp in alts)
    return out


def merge_gt(gts):
    alleles = [g.split(':')[0] for g in gts]
    split = [a.replace('/', '|').split('|') for a in alleles]
    out = []
    for hp in range(max(len(s) for s in split)):
        calls = [s[hp] for s in split if hp < len(s)]
        if any(c not in ('0', '.') for c in calls):
            out.append('1')
        elif '0' in calls:
            out.append('0')
        else:
            out.append('.')
    return ('/' if all('/' in a for a in alleles) else '|').join(out)


def fits(cluster, rec, lose, others, home):
    first = cluster[0]
    if rec['snarl'] is None or rec['snarl'] != first['snarl'] or rec['kind'] != first['kind']:
        return False
    if rec['carriers'] is None or any(r['carriers'] is None for r in cluster):
        return False
    sizes = [r['size'] for r in cluster] + [rec['size']]
    if min(sizes) < PCTSIZE * max(sizes):
        return False
    if rec['kind'] == 'DEL':
        alts = [len(r['fields'][4]) for r in cluster] + [len(rec['fields'][4])]
        if max(alts) - min(alts) >= RESIDUAL_BP:
            return False
    if rec['pos'] - max(r['end'] for r in cluster) > max(max(sizes), MIN_REACH):
        return False
    if any(rec['carriers'] & r['carriers'] for r in cluster):
        return False
    if rec['kind'] != 'DEL':
        return True
    where = representative([*cluster, rec])['change']
    for one in [*cluster, rec]:
        for haplotype in one['carriers'] if one['change'] != where else ():
            # the other losses it has, each as the record it is in now names it
            now = [home.get(o['order'], [o]) for o in others[haplotype] if o is not rec]
            rest = sorted({representative(c)['change'] for c in now if c is not cluster})
            if not lose(haplotype, where, one['change'], rest):
                return False
    return True


def num_collapsed(info):
    for kv in info.split(';'):
        if kv.startswith('NumCollapsed='):
            return int(kv[len('NumCollapsed=') :])
    return 1


def representative(cluster):
    return max(cluster, key=lambda r: (len(r['carriers'] or ()), -r['order']))


def emit(cluster):
    if len(cluster) == 1:
        return cluster[0]['fields']
    f = list(representative(cluster)['fields'])
    conflict = sorted(
        {
            name
            for r in cluster
            for kv in r['fields'][7].split(';')
            if kv.startswith('CONFLICT=')
            for name in kv[len('CONFLICT=') :].split(',')
        }
    )
    info = [
        kv
        for kv in f[7].split(';')
        if kv != '.' and not kv.startswith(('CONFLICT=', 'NumCollapsed='))
    ]
    if conflict:
        info.append('CONFLICT=' + ','.join(conflict))
    info.append(f'NumCollapsed={sum(num_collapsed(r["fields"][7]) for r in cluster)}')
    f[7] = ';'.join(info)
    f[8] = 'GT'
    f[9:] = [merge_gt(list(gts)) for gts in zip(*(r['fields'][9:] for r in cluster))]
    return f


def losses_of(records, walks, prefix, segments, names):
    """Whether a haplotype's contig bears out a loss that another record of its snarl names"""
    in_snarl = collections.defaultdict(list)
    for rec in records:
        if rec['kind'] == 'DEL' and rec['snarl'] is not None:
            in_snarl[rec['snarl']].append(rec)
    contigs = Contigs(walks, prefix + records[0]['fields'][0], segments)
    windows = {}
    for recs in in_snarl.values():
        everyone = set().union(*(r['carriers'] or () for r in recs))
        for rec in recs if len(recs) > 1 else ():
            where = rec['change']
            windows[where] = around(where, [r['change'] for r in recs])
            contigs.want(where[0], windows[where], [f'{names[i]}#{hp}' for i, hp in everyone])

    def fit(haplotype, change, others):
        """How far the haplotype's contig is from bearing the loss out, None where it does not"""
        i, hp = haplotype
        start, end, _ = change
        low, high = windows[change]
        near = [o for o in others if o[0] > low and o[1] < high]
        if any(a < end and b > start for a, b, _ in near):
            return None
        answer = contigs.verdict(f'{names[i]}#{hp}', *change, (low, high), near)
        return contigs.why[0] if answer == 'it is so' else None

    def lose(haplotype, merged, own, others):
        new = fit(haplotype, merged, others)
        old = None if new is None else fit(haplotype, own, others)
        return old is not None and new <= max(old, 0) + AS_WELL

    return lose


def main():
    out = sys.stdout
    walks, prefix, segments = sys.argv[1:4]
    members = open(sys.argv[4], 'w') if len(sys.argv) > 4 else None
    names, records = [], []
    for line in sys.stdin:
        if line.startswith('##INFO=<ID=NumCollapsed,'):
            continue
        if line.startswith('##'):
            out.write(line)
            continue
        if line.startswith('#'):
            names = line.rstrip('\n').split('\t')[9:]
            out.write(NUM_COLLAPSED)
            out.write(line)
            continue
        f = line.rstrip('\n').split('\t')
        kind, size = kind_and_size(f)
        records.append(
            {
                'fields': f,
                'order': len(records),
                'pos': int(f[1]),
                'end': int(f[1]) + len(f[3]) - 1,
                'snarl': snarl_of(f[2]),
                'kind': kind,
                'size': size,
                'carriers': phased_carriers(f[9:]),
                'change': change(f),
            }
        )
    lose = losses_of(records, walks, prefix, segments, names) if records else None
    clusters = []
    by_snarl = {}
    # the losses each haplotype has, and the cluster each record is in, once it is
    others, home = collections.defaultdict(list), {}
    for rec in records:
        if rec['kind'] == 'DEL':
            for haplotype in rec['carriers'] or ():
                others[haplotype].append(rec)
    for rec in records:
        candidates = [c for c in by_snarl.get(rec['snarl'], []) if fits(c, rec, lose, others, home)]
        if candidates:
            cluster = max(candidates, key=lambda c: max(r['end'] for r in c))
            cluster.append(rec)
        else:
            cluster = [rec]
            clusters.append(cluster)
            if rec['snarl'] is not None:
                by_snarl.setdefault(rec['snarl'], []).append(cluster)
        home[rec['order']] = cluster
    clusters.sort(key=lambda c: (representative(c)['pos'], c[0]['order']))
    for cluster in clusters:
        f = emit(cluster)
        out.write('\t'.join(f) + '\n')
        if members:
            members.write(f"{f[0]}\t{f[1]}\t{','.join(str(r['order']) for r in cluster)}\n")
    if members:
        members.close()


main()
