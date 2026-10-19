"""Read-only OOXML inventory; never evaluates formulas, macros or external links."""
import hashlib, json, pathlib, re, zipfile, xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[1]
FILES = [
    'sales-order-t1-20261014-051329-6516903e-d385-49a3-8f73-a0870aa611e0.xlsx',
    '1 ujl dct vfufpbyb.xlsx',
    'peremeshchenie-iz-nachala-20261001-124714.xlsx',
    'peremeshchenie-po-prodazham-20261001-095909.xlsx',
]
NS = {'m':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'
results = []
for name in FILES:
    file = pathlib.Path.home() / 'Downloads' / name
    with zipfile.ZipFile(file) as z:
        strings = []
        if 'xl/sharedStrings.xml' in z.namelist():
            strings = [''.join(n.itertext()) for n in ET.fromstring(z.read('xl/sharedStrings.xml'))]
        rels = {n.get('Id'):n.get('Target') for n in ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))}
        out = {'name':name, 'bytes':file.stat().st_size, 'sha256':hashlib.sha256(file.read_bytes()).hexdigest(), 'sheets':[], 'externalLinks':sum(n.startswith('xl/externalLinks/externalLink') and n.endswith('.xml') for n in z.namelist()), 'macros':any('vbaProject' in n for n in z.namelist())}
        for s in ET.fromstring(z.read('xl/workbook.xml')).findall('m:sheets/m:sheet', NS):
            target = rels[s.get(R)]
            target = target.lstrip('/') if target.startswith('/') else 'xl/' + target
            xml = ET.fromstring(z.read(target))
            rows, formulas, types, sample = [], [], {}, []
            for row in xml.findall('m:sheetData/m:row', NS):
                vals = []
                for c in row:
                    kind = c.get('t','n'); types[kind] = types.get(kind,0)+1
                    f, v = c.find('m:f',NS), c.find('m:v',NS)
                    value = v.text if v is not None else None
                    if kind == 's' and value is not None: value = strings[int(value)]
                    elif kind == 'inlineStr': value = ''.join(c.find('m:is',NS).itertext())
                    if f is not None: formulas.append({'cell':c.get('r'), 'formula':f.text, 'cached':value, 'attributes':f.attrib})
                    if value is not None: vals.append([c.get('r'),value])
                if vals:
                    rows.append(int(row.get('r')))
                    if len(sample)<12: sample.append(vals)
            funcs = {}
            for f in formulas:
                for fn in re.findall(r'([A-Za-z_][A-Za-z0-9_.]*)\s*\(',f['formula'] or ''): funcs[fn.upper()] = funcs.get(fn.upper(),0)+1
            out['sheets'].append({'name':s.get('name'), 'range':xml.find('m:dimension',NS).get('ref') if xml.find('m:dimension',NS) is not None else None, 'nonemptyRows':len(rows), 'lastRow':max(rows,default=0), 'types':types, 'formulaCount':len(formulas), 'formulaFunctions':funcs, 'formulaSamples':formulas[:8], 'formulasWithoutCache':sum(f['cached'] is None for f in formulas), 'mergedRanges':[m.get('ref') for m in xml.findall('m:mergeCells/m:mergeCell',NS)], 'conditionalFormatting':len(xml.findall('m:conditionalFormatting',NS)), 'sample':sample})
        results.append(out)
dest = ROOT / 'modernization' / 'evidence'
dest.mkdir(parents=True,exist_ok=True)
(dest/'excel-inputs.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps([{**{k:v for k,v in f.items() if k!='sheets'},'sheets':[{k:v for k,v in s.items() if k not in ('sample','mergedRanges','formulaSamples')} for s in f['sheets']]} for f in results],ensure_ascii=False,indent=2))
