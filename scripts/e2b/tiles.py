"""Prints a pattern (SVG, millimetres) at real size: drawing.pdf in one sheet, pattern.pdf cut into pages to tape. Run by tailor.mjs:
   python3 tiles.py pattern.svg out '[210,297]' "Name"      (null for one sheet)"""
import json, math, pathlib, re, subprocess, sys, tempfile
import pymupdf as pdf

source, out, paper, name = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), json.loads(sys.argv[3]), sys.argv[4]
MM, EDGE, HEAD = 72 / 25.4, 10, 0
svg = re.sub(r"<\?xml.*?\?>", "", source.read_text("utf8")).replace("<![CDATA[", "").replace("]]>", "")
wide, high = (float(x) for x in re.search(r'width="([\d.]+)mm"\s+height="([\d.]+)mm"', svg).groups())
with tempfile.TemporaryDirectory() as room:
    page = pathlib.Path(room, "page.html")
    page.write_text(f"<!doctype html><meta charset=utf-8><style>@page{{size:{math.ceil(wide) + 2}mm {math.ceil(high) + 2}mm;margin:0}}html,body{{margin:0}}svg.freesewing{{display:block;width:{wide}mm;height:{high}mm}}</style>{svg}", "utf8")
    subprocess.run(["chromium", "--headless", "--no-sandbox", "--disable-gpu", "--no-pdf-header-footer", f"--user-data-dir={room}/c", f"--print-to-pdf={out / 'drawing.pdf'}", str(page)], check=True, capture_output=True, timeout=90)
whole = pdf.open(out / "drawing.pdf")
if abs(whole[0].rect.width / MM - wide) > 6 or abs(whole[0].rect.height / MM - high) > 6:
    sys.exit(f"the sheet came out as {whole[0].rect.width / MM:.0f} x {whole[0].rect.height / MM:.0f} mm, not {wide:.0f} x {high:.0f}")
if paper is None:
    whole.save(out / "pattern.pdf")
    pages = 1
else:
    # What is drawn where, so that empty pages are left out.
    marks = [d["rect"] for d in whole[0].get_drawings()] + [pdf.Rect(b[:4]) for b in whole[0].get_text("blocks")]
    small = whole[0].get_pixmap(dpi=18, colorspace=pdf.csGRAY)
    def empty(box):
        s = 18 / 72
        for y in range(max(0, int(box.y0 * s)), min(small.height, int(box.y1 * s) + 1)):
            row = small.samples[y * small.stride + max(0, int(box.x0 * s)): y * small.stride + min(small.width, int(box.x1 * s) + 1)]
            if row and min(row) < 250:
                return False
        return True
    best = None
    for w, h in (paper, paper[::-1]):
        iw, ih = w - 2 * EDGE, h - 2 * EDGE
        cells = [(c, r) for r in range(math.ceil(high / ih)) for c in range(math.ceil(wide / iw)) if not empty(pdf.Rect(c * iw * MM, r * ih * MM, (c + 1) * iw * MM, (r + 1) * ih * MM))]
        if best is None or len(cells) < len(best[0]):
            best = (cells, w, h, iw, ih)
    cells, w, h, iw, ih = best
    doc = pdf.open()
    first = doc.new_page(width=paper[0] * MM, height=paper[1] * MM)
    latin = name.encode("latin-1", "replace").decode("latin-1")
    lines = [latin, "", "Print at 100% (actual size), not 'fit to page'.", "Then measure this square: it must be 5 cm by 5 cm.", "", f"{len(cells)} pages follow. Cut or fold each on its frame and tape them:", "letters go to the right, numbers go down, starting at A1.", "Sew a test piece in cheap cloth first.", "", "Pattern by FreeSewing (freesewing.eu), MIT licence."]
    size = max(6, min(11, paper[0] / 19))
    for i, line in enumerate(lines):
        first.insert_text((EDGE * MM * 1.5, (EDGE + 8) * MM + i * size * 1.5), line, fontsize=size)
    top = (EDGE + 10) * MM + len(lines) * size * 1.5
    first.draw_rect(pdf.Rect(EDGE * MM * 1.5, top, EDGE * MM * 1.5 + 50 * MM, top + 50 * MM), width=0.6)
    def letter(c):
        return (letter(c // 26 - 1) if c >= 26 else "") + chr(65 + c % 26)
    for c, r in cells:
        sheet = doc.new_page(width=w * MM, height=h * MM)
        box = pdf.Rect(c * iw * MM, r * ih * MM, min((c + 1) * iw * MM, whole[0].rect.width), min((r + 1) * ih * MM, whole[0].rect.height))
        frame = pdf.Rect(EDGE * MM, EDGE * MM, (EDGE + iw) * MM, (EDGE + ih) * MM)
        sheet.show_pdf_page(pdf.Rect(frame.x0, frame.y0, frame.x0 + box.width, frame.y0 + box.height), whole, 0, clip=box)
        sheet.draw_rect(frame, width=0.3, color=(0.6, 0.6, 0.6))
        sheet.insert_text((EDGE * MM, (EDGE - 3) * MM), f"{letter(c)}{r + 1}   {latin}", fontsize=8)
    doc.save(out / "pattern.pdf", garbage=4, deflate=True)
    pages = len(doc)
print(json.dumps({"pages": pages, "sheet_cm": [round(wide / 10, 1), round(high / 10, 1)]}))
