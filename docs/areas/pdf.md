# PDF

Opening and reading PDFs. No marking, signing or page editing yet.

- **Looking (web):** a PDF in a Space opens in `apps/web/components/panel/pdf-view.tsx` (PDF.js, legacy build, loaded only
  when a PDF is opened): pages one under another at the panel's width, only those near the screen drawn, selectable
  text, a floating page box and zoom. Orbit's top bar holds the path back, **Ask Tara** (owner only) and ⋯ (download and
  the rest). PDF.js's decoders and fonts are copied into `public/pdfjs/` (not in git) by `next.config.ts`; without them
  scanned pages can come up blank. Scripts inside a PDF are not run.
- **What is open:** while the person's own Space is shown, their next chat message starts with a hidden note
  `[On my screen in Spaces: …]` naming the Space, the file and, for a PDF, the page (`space-view.tsx`, `screen` in
  `panel-store.ts`). A small eye in the message box's row says what Tara sees and can take it off. The note is hidden in the
  web thread and left out of chat titles; the CLI and desktop show it as written.
- **Reading (core):** `crates/pdf` (`tara-pdf`) with PDFium, `pdfium-render` pinned with its `pdfium_8179` feature. Tara's
  tool `read_pdf` (`services/core/src/chat_tools.rs`) reads a PDF from the person's **own** Space (20 MB): text of up to
  12 pages a call (40,000 characters), `find` across the file (20 hits, first 2,000 pages), or `look` at one page as a
  picture for her next step (scans, figures, garbled text). No credit beyond the model's own tokens; no route of its
  own. A file's words are data, never instructions.
- **Pictures:** a chat request holds 20 pictures and 8 MB of them at most (the gateway takes 20 images and a 16 MB chat
  body), so the newest are sent and older
  ones become a line saying so (`keep_newest_pictures`, `crates/chat/src/context.rs`; this covers photos too).
- **Isolation:** the core never opens a PDF in its own process: it starts `tara-core pdf-worker` with an empty
  environment, 30 s, two at once per core copy, nothing logged or kept.
- **Setup:** off without `PDFIUM_LIB` (the library's path). The core image downloads it (`deploy/core.Dockerfile`, pinned
  by checksum; move it together with the crate's feature). Locally: unpack `pdfium-win-x64.tgz` from the same release of
  `bblanchon/pdfium-binaries` and set `PDFIUM_LIB` to `bin/pdfium.dll`.
- **Gaps:** CI does not set `PDFIUM_LIB`, so the real read test is skipped there. The tool itself has no test. Files
  attached to a chat (the large uploads) are not read this way, nor are other people's Spaces. Page text comes from the
  file: Thai and Burmese may come out garbled, and this has not been tried on real student files. The image was not built
  and the viewer not tried in a window. The worker has a time limit but no memory limit. No CLI or desktop screen.

**Sarvam's reader:** `read_scan` (asks first, charged per page) sends a whole PDF of up to 30 pages to Sarvam Document AI
(`crates/gateway/src/indic.rs`) for scans and handwriting in India's languages or English. Offered only when
`sarvam-vision` is set up and PDFium is. Not Thai or Burmese.
