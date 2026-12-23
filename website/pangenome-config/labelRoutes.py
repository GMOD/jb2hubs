#!/usr/bin/env python3
"""Draws each <locus>/routes.figure.json and writes the figure its page shows: gene names large enough to read at the page's
size, the text on the route without the gene, and the empty margin cut off. The specs outline the gene
in blue and its neighbors in grey, as the rows under the figure draw them. Look at the result in a browser: Inkscape,
which ImageMagick's `convert` calls, leaves the outlines out.

usage: labelRoutes.py            needs website/node_modules; run cutRoutes.py first where a graph changed
"""
import os, re, subprocess, tempfile
HERE = os.path.dirname(os.path.abspath(__file__))
PURPLE, GREY = '#8a2f9e', '#444'
extra = lambda x, y: [(x, y, GREY, 'extra DNA'), (x, y + 19, GREY, 'in some rice')]
# locus: gene, folder, title, width and height on the page, the part of the drawing kept, text placed by hand
FIGURES = {
    'hpa1': ('HPA1', 'arabidopsis-tair10', 'the reference passes the gene, Elh-2 cuts past it', 560, 163, '32 24 576 168', [(296, 184, PURPLE, 'no HPA1 on this route')]),
    'rpm1': ('RPM1', 'arabidopsis-tair10', 'the reference passes the gene, Elh-2 cuts past it', 560, 126, '32 22 576 130', [(321, 145, PURPLE, 'no RPM1 on this route')]),
    'sub1a': ('SUB1A', 'rice-agis1', 'Kasalath passes the gene, the reference takes a shorter route without it', 560, 290, '30 24 580 300', [*extra(385, 170), (375, 316, GREY, 'no SUB1A on this route')]),
    'pstol1': ('PSTOL1', 'rice-agis1', 'PI653432 passes the gene, the reference takes a shorter route without it', 560, 322, '30 20 580 333', [*extra(425, 137), (330, 250, GREY, 'no PSTOL1 on this route')]),
}
NAME = re.compile(r'(<text x="[^"]*" y=")([\d.]+)("[^>]*font-size=")11("[^>]*>(?:<tspan[^>]*>)?)([^<]+)')
for locus, (gene, folder, title, w, h, box, texts) in FIGURES.items():
    with tempfile.TemporaryDirectory() as d:
        subprocess.run([f'{HERE}/../node_modules/.bin/bandage-figure', f'{HERE}/{locus}/routes.figure.json', '-o', f'{d}/f.svg'], check=True)
        raw = re.sub(r'<metadata>.*?</metadata>', '', open(f'{d}/f.svg').read(), flags=re.S)
    named = []
    def larger(m):
        size = 18 if m[5] == gene else 14; named.append(m[5])
        return f'{m[1]}{float(m[2]) + size - 11:.1f}{m[3]}{size}{m[4]}{m[5]}'
    drawn = NAME.sub(larger, raw[raw.index('>') + 1:raw.rindex('</svg>')])
    assert named.count(gene) == 1, f'{locus}: the drawing names {named}'
    text = ''.join(f'<text x="{x}" y="{y}" text-anchor="middle" font-size="15" fill="{c}">{s}</text>\n' for x, y, c, s in texts)
    with open(f'{HERE}/{folder}/{locus}-routes.svg', 'w') as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="{box}" font-family="Helvetica, Arial, sans-serif"><title>Two routes at {gene}: {title}</title><g>{drawn}</g>\n{text}</svg>\n')
    print(locus, named)
