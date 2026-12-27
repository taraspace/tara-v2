import { expect, test } from "bun:test";
import { deflateRawSync } from "node:zlib";

import { MAX_ROWS, readCsv, readXlsx } from "@/lib/chat/table";

test("a CSV keeps quotes, commas and new lines inside a cell, whatever separates it", () => {
  expect(readCsv('\ufeffname,note\r\n"Koko, A","said ""hi""\nthen left"\r\n\r\nSu,').rows).toEqual([["name", "note"], ["Koko, A", 'said "hi"\nthen left'], ["Su", ""]]);
  expect(readCsv("a;b\n1,5;2").rows).toEqual([["a", "b"], ["1,5", "2"]]);
  const long = readCsv(`n\n${"1\n".repeat(2000)}`);
  expect([long.rows.length, long.total]).toEqual([MAX_ROWS, 2001]);
});

/** A zip as Excel writes one; only what the reader looks at is filled in. */
function zip(files: Record<string, string>) {
  const [locals, central]: Buffer[][] = [[], []];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const [title, packed] = [Buffer.from(name), deflateRawSync(Buffer.from(text))];
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(title.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(packed.length, 20); entry.writeUInt16LE(title.length, 28); entry.writeUInt32LE(at, 42);
    locals.push(local, title, packed); central.push(entry, title);
    at += 30 + title.length + packed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...locals, ...central, end]));
}

test("an Excel file shows its sheets, words, dates and gaps", async () => {
  const sheets = await readXlsx(zip({
    "xl/workbook.xml": '<workbook><sheets><sheet name="Ads &amp; more" sheetId="1" r:id="rId1"/><sheet name="Empty" sheetId="2" r:id="rId2"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
    "xl/sharedStrings.xml": "<sst><si><t>day</t></si><si><r><t>a</t></r><r><t>ds</t></r></si></sst>",
    "xl/styles.xml": '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" s="1"><v>46023</v></c><c r="B2"/><c r="C2" s="0"><v>12.5</v></c></row></sheetData></worksheet>',
    "xl/worksheets/sheet2.xml": "<worksheet><sheetData/></worksheet>",
  }));
  expect(sheets).toEqual([{ name: "Ads & more", total: 2, rows: [["day", "", "ads"], ["2026-01-01", "", "12.5"]] }, { name: "Empty", rows: [], total: 0 }]);
  expect(readXlsx(new Uint8Array(100))).rejects.toThrow("Not a workbook");
});
