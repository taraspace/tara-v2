import { describe, expect, test } from "bun:test";

import { columnsFor, pdfOf, wrap } from "@/lib/audit/pdf";

const text = (bytes: Uint8Array) => Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");

describe("audit PDF", () => {
  test("every object is where the file says it is", () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0x00, 0x0a, 0xff, 0xd9]);
    const file = text(pdfOf([{ jpeg, width: 10, height: 20 }, { jpeg, width: 10, height: 20 }]));
    expect(file.startsWith("%PDF-1.4\n")).toBe(true);
    expect(file).toContain("/Count 2 /Kids [3 0 R 6 0 R]");
    const table = Number(/startxref\n(\d+)/.exec(file)?.[1]);
    expect(file.slice(table, table + 4)).toBe("xref");
    const offsets = [...file.slice(table).matchAll(/^(\d{10}) 00000 n $/gm)].map((row) => Number(row[1]));
    expect(offsets).toHaveLength(8);
    offsets.forEach((offset, n) => expect(file.slice(offset).startsWith(`${n + 1} 0 obj`)).toBe(true));
  });

  test("a tall phone picture is cut into columns, a wide one is not", () => {
    expect(columnsFor(1920, 1080, 1.4)).toBe(1);
    expect(columnsFor(1440, 3696, 1.4)).toBe(2);
    expect(columnsFor(390, 7178, 1.4, 3)).toBe(4);
    expect(columnsFor(390, 90_000, 1.4, 3)).toBe(6);
  });

  test("text is broken between words, and inside one only when it must", () => {
    const measure = (part: string) => part.length;
    expect(wrap("one two three", 8, measure)).toEqual(["one two", "three"]);
    expect(wrap("abcdefghij", 4, measure)).toEqual(["abcd", "efgh", "ij"]);
    expect(wrap("สวัสดีครับยินดีต้อนรับ", 12, measure).join("")).toBe("สวัสดีครับยินดีต้อนรับ");
    expect(wrap("", 4, measure)).toEqual([]);
  });
});
