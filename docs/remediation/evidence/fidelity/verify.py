"""Independent check of the fidelity harness outputs (no Boundry code). Reads results.json from
run.mts, reopens every copy with python-docx / openpyxl / python-pptx / pypdf (the evaluation's
vendored copies), and writes verification.csv + verification.json next to this script.

Usage: python verify.py <evaluation dir> <output dir of run.mts>  (python-docx and pypdf from the user site, as in 03-verify.py)
"""
from pathlib import Path
import csv, json, re, sys, zipfile
import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent
EVAL = Path(sys.argv[1]).resolve()
OUT = Path(sys.argv[2]).resolve()
sys.path[:0] = [str(EVAL / '02-tools'), str(EVAL / '03-python-tools')]
from docx import Document
from openpyxl import load_workbook
from pptx import Presentation
from pypdf import PdfReader
from pypdf.generic import IndirectObject

R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
truth = {}
for c in json.loads((EVAL / '02-ground-truth.json').read_text())['cases']:
    truth[('99', c['id'])] = dict(values=[v['value'] for v in c['sensitive']], anchors=c['cleanContent'])
for c in json.loads((EVAL / 'live-expanded' / 'ground-truth.json').read_text())['cases']:
    truth[('expanded', c['id'])] = dict(values=[v['value'] for v in c['sensitive']], anchors=[c['clean_anchor']])
norm = lambda s: re.sub(r'\s+', '', s).lower()


def rels_of(z, part):
    d, f = part.rsplit('/', 1) if '/' in part else ('', part)
    name = f'{d}/_rels/{f}.rels' if d else f'_rels/{f}.rels'
    if name not in z.namelist():
        return set()
    return {e.get('Id') for e in ET.fromstring(z.read(name))}


def office(path, fmt):
    """Searchable surfaces, reader text, structure and dangling references of a package."""
    surfaces, info, dangling = [], {}, []
    with zipfile.ZipFile(path) as z:
        assert z.testzip() is None
        names = z.namelist()
        info['media'] = [n for n in names if '/media/' in n]
        info['binary'] = [n for n in names if not re.search(r'\.(xml|rels|vml)$', n)]
        for n in names:
            data = z.read(n)
            surfaces += [data.decode('latin1'), data.decode('utf-16le', 'ignore')]
            if re.search(r'\.(xml|rels|vml)$', n):
                root = ET.fromstring(data)
                surfaces.append(''.join(root.itertext()))
                surfaces += [v for e in root.iter() for v in e.attrib.values()]
                if not n.endswith('.rels'):
                    ids = rels_of(z, n)
                    for e in root.iter():
                        for k, v in e.attrib.items():
                            if k.startswith('{%s}' % R_NS) and v not in ids:
                                dangling.append(f'{n}:{k.split("}")[1]}={v}')
    if fmt == 'docx':
        doc = Document(path)
        text = [p.text for p in doc.paragraphs]
        text += [c.text for t in doc.tables for r in t.rows for c in r.cells]
        for s in doc.sections:
            text += [p.text for p in s.header.paragraphs] + [p.text for p in s.footer.paragraphs]
        info['tables'] = [(len(t.rows), len(t.columns)) for t in doc.tables]
        info['inline_shapes'] = len(doc.inline_shapes)
        info['parts'] = sorted(n for n in names if re.match(r'word/(header|footer|comments)', n))
    elif fmt == 'xlsx':
        wb = load_workbook(path)
        text = [str(c.value) for ws in wb for row in ws for c in row if c.value is not None]
        info['charts'] = sum(len(ws._charts) for ws in wb)
        info['images'] = sum(len(ws._images) for ws in wb)
        info['sheets'] = [ws.title for ws in wb]
    else:
        prs = Presentation(path)
        text = [sh.text_frame.text for sl in prs.slides for sh in sl.shapes if sh.has_text_frame]
        text += [c.text for sl in prs.slides for sh in sl.shapes if sh.has_table for r in sh.table.rows for c in r.cells]
        info['pictures'] = sum(1 for sl in prs.slides for sh in sl.shapes if sh.shape_type == 13)
        info['slides'] = len(prs.slides)
    surfaces += text
    return surfaces, '\n'.join(text), info, dangling


def pdf(path):
    r = PdfReader(path, strict=True)
    text = [p.extract_text() for p in r.pages]
    surfaces = list(text) + [path.read_bytes().decode('latin1')]
    for gen, ids in r.xref.items():
        for i in ids:
            if i == 0:
                continue
            ob = r.get_object(IndirectObject(i, gen, r))
            surfaces.append(str(ob))
            if hasattr(ob, 'get_data'):
                d = ob.get_data()
                surfaces += [d.decode('latin1'), d.decode('utf-16be', 'ignore')]
    return surfaces, '\n'.join(text), {'pages': len(r.pages)}, []


rows = []
for r in json.loads((HERE / 'results.json').read_text()):
    t = truth[(r['corpus'], r['id'])]
    row = dict(corpus=r['corpus'], id=r['id'], format=r['format'], status=r['status'],
               complete=r['complete'], reason=r['reason'], kind=r['kind'],
               changes=' '.join(r.get('changes', [])), limit=r.get('limit') or '',
               parseable='', residual='', missing_anchors='', dangling='', notes='')
    if r.get('output'):
        out = OUT / r['output']
        try:
            surfaces, text, info, dangling = pdf(out) if r['format'] == 'pdf' else (
                office(out, r['format']) if r['format'] in ('docx', 'xlsx', 'pptx') else
                ([out.read_bytes().decode('utf-8-sig')], out.read_bytes().decode('utf-8-sig'), {}, []))
            row['parseable'] = 'PASS'
        except Exception as e:  # a copy that does not open is a failure, recorded
            row['parseable'] = f'FAIL {type(e).__name__}: {e}'
            rows.append(row)
            continue
        hay = [norm(s) for s in surfaces]
        row['residual'] = ';'.join(v for v in t['values'] if any(norm(v) in h for h in hay))
        row['missing_anchors'] = ';'.join(a for a in t['anchors'] if a not in text)
        row['dangling'] = ';'.join(dangling)
        row['notes'] = json.dumps(info, sort_keys=True)
    rows.append(row)

with open(HERE / 'verification.csv', 'w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0]))
    w.writeheader()
    w.writerows(rows)
copies = [r for r in rows if r['parseable']]
summary = {
    c: {
        'files': sum(r['corpus'] == c for r in rows),
        'originals': sum(r['corpus'] == c and r['kind'] == 'original' for r in rows),
        'native': sum(r['corpus'] == c and r['kind'] == 'native' for r in rows),
        'markdown': sum(r['corpus'] == c and r['kind'] == 'markdown' for r in rows),
        'refused': sum(r['corpus'] == c and r['kind'] == 'refused' for r in rows),
        'unparseable': [r['id'] for r in copies if r['corpus'] == c and r['parseable'] != 'PASS'],
        'residual': {r['id']: r['residual'] for r in copies if r['corpus'] == c and r['residual']},
        'missing_anchors': {r['id']: r['missing_anchors'] for r in copies if r['corpus'] == c and r['missing_anchors']},
        'dangling': {r['id']: r['dangling'] for r in copies if r['corpus'] == c and r['dangling']},
    }
    for c in ('99', 'expanded')
}
(HERE / 'verification.json').write_text(json.dumps({'summary': summary, 'rows': rows}, indent=1))
print(json.dumps(summary, indent=1))
