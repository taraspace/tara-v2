//! Real reads run only when `PDFIUM_LIB` names a PDFium library.
use tara_pdf::{Request, library, open};

/// A PDF with one page per entry; an empty entry is a page with no text.
fn pdf(pages: &[&str]) -> Vec<u8> {
    let kids: Vec<String> = (0..pages.len()).map(|i| format!("{} 0 R", 4 + i * 2)).collect();
    let mut objects = vec![
        "<< /Type /Catalog /Pages 2 0 R >>".to_owned(),
        format!("<< /Type /Pages /Kids [{}] /Count {} >>", kids.join(" "), pages.len()),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_owned(),
    ];
    for (i, words) in pages.iter().enumerate() {
        objects.push(format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R >>",
            5 + i * 2
        ));
        let stream = if words.is_empty() {
            String::new()
        } else {
            format!("BT /F1 18 Tf 20 150 Td ({words}) Tj ET")
        };
        objects.push(format!("<< /Length {} >>\nstream\n{stream}\nendstream", stream.len()));
    }
    let mut out = "%PDF-1.7\n".to_owned();
    let mut offsets = Vec::new();
    for (i, object) in objects.iter().enumerate() {
        offsets.push(out.len());
        out.push_str(&format!("{} 0 obj\n{object}\nendobj\n", i + 1));
    }
    let start = out.len();
    out.push_str(&format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1));
    for offset in offsets {
        out.push_str(&format!("{offset:010} 00000 n \n"));
    }
    out.push_str(&format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF", objects.len() + 1));
    out.into_bytes()
}

#[test]
fn reads_searches_and_draws() {
    let Some(library) = library() else {
        eprintln!("skipped: PDFIUM_LIB is not set");
        return;
    };
    let file = pdf(&["Photosynthesis makes sugar", "", "Mitochondria make energy"]);

    let first = open(&library, file.clone(), &Request::Text { from: 1, count: 2 }).unwrap();
    assert_eq!((first.pages, first.next, first.without_text.clone()), (3, Some(3), vec![2]));
    assert_eq!(first.text[0].text, "Photosynthesis makes sugar");

    let found = open(&library, file.clone(), &Request::Find { words: "MITOCHONDRIA".into() }).unwrap();
    assert_eq!(found.text.iter().map(|hit| hit.page).collect::<Vec<_>>(), [3]);

    let drawn = open(&library, file.clone(), &Request::Picture { page: 2 }).unwrap();
    assert!(drawn.picture.starts_with(&[0xFF, 0xD8, 0xFF]));

    assert_eq!(open(&library, file, &Request::Text { from: 4, count: 1 }).unwrap_err(), "That PDF has 3 pages");
    assert!(open(&library, b"%PDF-1.7 broken".to_vec(), &Request::Text { from: 1, count: 1 }).is_err());
}
