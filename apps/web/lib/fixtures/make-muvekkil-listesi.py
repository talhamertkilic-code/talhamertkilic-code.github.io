"""Builds the .xlsx fixture for apps/web/lib/client-import.test.ts.

Written the way Excel lays a workbook out - shared strings, a rich-text run,
an inline string, a number cell, sparse cell references - and with the first
sheet in workbook order stored as sheet2.xml, so the reader has to follow the
workbook's relationships rather than assume a file name.
"""
import io
import os
import zipfile

target = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'muvekkil-listesi.xlsx')
os.makedirs(os.path.dirname(target), exist_ok=True)

content_types = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>"""

root_rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"""

workbook = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Müvekkiller" sheetId="2" r:id="rId2"/><sheet name="Notlar" sheetId="1" r:id="rId1"/></sheets></workbook>"""

workbook_rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>"""

shared = [
    'Ad Soyad',                               # 0
    'E-posta',                                # 1
    'Telefon',                                # 2
    'Segment',                                # 3
    'Lisans',                                 # 4
    'Sektör',                                 # 5
    'Dil',                                    # 6
    'Örnek Kişi 1',                           # 7
    'finans@ornekodeme.com',                  # 8
    'Yatırımcı',                              # 9
    'Ödeme kuruluşu, E-para kuruluşu',        # 10
    'Fintek',                                 # 11
    'Türkçe',                                 # 12
    'Örnek Kişi 2',                           # 13
    'her ikisi',                              # 14
    'Portföy yönetimi',                       # 15
    'Sermaye piyasası &amp; portföy',         # 16 (escaped; an unknown value)
    'İngilizce',                              # 17
    None,                                     # 18 rich text, below
    'bozuk-adres',                            # 19
    'Bakkal',                                 # 20
    'insaat@ornek.com',                       # 21
    'g',                                      # 22
    'Bu sayfa okunmamalı',                    # 23
]
si = []
for value in shared:
    if value is None:
        # "Girişimci" as two rich-text runs, with a phonetic hint that is not text.
        si.append('<si><r><rPr><b/></rPr><t>Giri</t></r><r><t>şimci</t></r><rPh sb="0" eb="1"><t>ギ</t></rPh></si>')
    else:
        si.append(f'<si><t xml:space="preserve">{value}</t></si>')
shared_xml = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
              f'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="{len(si)}" uniqueCount="{len(si)}">'
              + ''.join(si) + '</sst>')

def s(ref, index):
    return f'<c r="{ref}" t="s"><v>{index}</v></c>'

sheet2 = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
          '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
          '<row r="1">' + s('A1', 0) + s('B1', 1) + s('C1', 2) + s('D1', 3) + s('E1', 4) + s('F1', 5) + s('G1', 6) + '</row>'
          '<row r="2">' + s('A2', 7) + s('B2', 8) + '<c r="C2" t="str"><v>0555 000 00 00</v></c>' + s('D2', 9) + s('E2', 10) + s('F2', 11) + s('G2', 12) + '</row>'
          '<row r="3">' + s('A3', 13) + '<c r="B3" t="inlineStr"><is><t>LEGAL@ExampleFund.com</t></is></c>' + '<c r="C3"><v>5550000000</v></c>' + s('D3', 14) + s('E3', 15) + s('F3', 16) + s('G3', 17) + '</row>'
          '<row r="4">' + s('B4', 19) + s('D4', 18) + s('E4', 20) + '</row>'
          '<row r="5">' + s('B5', 21) + s('D5', 22) + '<c r="F5"/>' + '</row>'
          '</sheetData></worksheet>')

sheet1 = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
          '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
          '<row r="1">' + s('A1', 23) + '</row></sheetData></worksheet>')

buffer = io.BytesIO()
with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml', content_types)
    z.writestr('_rels/.rels', root_rels)
    z.writestr('xl/workbook.xml', workbook)
    z.writestr('xl/_rels/workbook.xml.rels', workbook_rels)
    z.writestr('xl/sharedStrings.xml', shared_xml)
    z.writestr('xl/worksheets/sheet1.xml', sheet1)
    z.writestr('xl/worksheets/sheet2.xml', sheet2)
with open(target, 'wb') as f:
    f.write(buffer.getvalue())
print('written', len(buffer.getvalue()), 'bytes')
