//! The rows of a job: a CSV or TSV with a header line, a text file cut into lines or paragraphs, or texts given as they are.
use tara_db::{Result, bad};

/// Rows in one job.
pub const MAX_ROWS: usize = 20_000;
/// A row longer than this cannot fit the model's room, so it is not sent.
pub const MAX_ROW_BYTES: usize = 16_000;

#[derive(Debug, Default)]
pub struct Rows {
    /// The columns as they came, kept in the result.
    pub header: Vec<String>,
    pub cells: Vec<Vec<String>>,
    /// What the model reads of each row.
    pub texts: Vec<String>,
}

fn too_many() -> tara_db::Error {
    bad(&format!(
        "One job takes {MAX_ROWS} rows at most. Split the file and run the parts one after the other"
    ))
}

/// Rows that are only a text: numbered, so a result can be found again.
pub fn plain(texts: impl Iterator<Item = String>) -> Result<Rows> {
    let texts: Vec<String> = texts
        .map(|text| text.trim().to_owned())
        .filter(|text| !text.is_empty())
        .take(MAX_ROWS + 1)
        .collect();
    if texts.is_empty() {
        return Err(bad("There is no text to work on"));
    }
    if texts.len() > MAX_ROWS {
        return Err(too_many());
    }
    Ok(Rows {
        header: vec!["row".into(), "text".into()],
        cells: texts.iter().enumerate().map(|(at, text)| vec![(at + 1).to_string(), text.clone()]).collect(),
        texts,
    })
}

/// `columns`: what the model reads. One is given as it is; several are named, one a line; none means all of them.
pub fn table(body: &str, delimiter: u8, columns: &[String]) -> Result<Rows> {
    let mut reader = csv::ReaderBuilder::new().delimiter(delimiter).from_reader(body.as_bytes());
    let unreadable = |error: csv::Error| bad(&format!("The table could not be read: {error}"));
    let header: Vec<String> = reader.headers().map_err(unreadable)?.iter().map(|name| name.trim().to_owned()).collect();
    let picked: Vec<usize> = if columns.is_empty() {
        (0..header.len()).collect()
    } else {
        columns
            .iter()
            .map(|wanted| {
                header
                    .iter()
                    .position(|name| name == wanted.trim())
                    .ok_or_else(|| bad(&format!("There is no column \"{wanted}\". The columns are: {}", header.join(", "))))
            })
            .collect::<Result<_>>()?
    };
    let mut rows = Rows { header, ..Default::default() };
    for record in reader.records() {
        let cells: Vec<String> = record.map_err(unreadable)?.iter().map(str::to_owned).collect();
        if rows.cells.len() == MAX_ROWS {
            return Err(too_many());
        }
        rows.texts.push(match picked.as_slice() {
            [one] => cells[*one].trim().to_owned(),
            many => many
                .iter()
                .filter(|at| !cells[**at].trim().is_empty())
                .map(|at| format!("{}: {}", rows.header[*at], cells[*at].trim()))
                .collect::<Vec<_>>()
                .join("\n"),
        });
        rows.cells.push(cells);
    }
    if rows.cells.is_empty() {
        return Err(bad("The table has a header and no rows"));
    }
    Ok(rows)
}

/// A file by its name's ending.
pub fn file(name: &str, body: Vec<u8>, columns: &[String], paragraphs: bool) -> Result<Rows> {
    let body = String::from_utf8(body).map_err(|_| bad("That file is not UTF-8 text. Turn it into a UTF-8 CSV first"))?;
    let body = body.trim_start_matches('\u{feff}');
    match name.rsplit('.').next().unwrap_or_default().to_ascii_lowercase().as_str() {
        "csv" => table(body, b',', columns),
        "tsv" => table(body, b'\t', columns),
        "txt" | "md" | "log" if paragraphs => plain(body.replace("\r\n", "\n").split("\n\n").map(str::to_owned)),
        "txt" | "md" | "log" => plain(body.lines().map(str::to_owned)),
        _ => Err(bad(
            "This takes .csv, .tsv, .txt, .md and .log files. Turn anything else into a CSV in a sandbox first",
        )),
    }
}

/// The result, as a CSV.
pub fn write(header: &[String], rows: &[Vec<String>]) -> Result<Vec<u8>> {
    let mut out = csv::Writer::from_writer(Vec::new());
    let failed = |_| bad("The result could not be written");
    out.write_record(header).map_err(failed)?;
    for row in rows {
        out.write_record(row).map_err(failed)?;
    }
    out.into_inner().map_err(|_| bad("The result could not be written"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rows_are_read_from_tables_and_text() {
        let body = b"\xef\xbb\xbfid,name,note\n1,Aye,\"late, again\nplease\"\n2,Lin,\n".to_vec();
        let rows = file("a.CSV", body.clone(), &["note".into()], false).unwrap();
        assert_eq!(rows.header, ["id", "name", "note"]);
        assert_eq!(rows.texts, ["late, again\nplease", ""]);
        assert_eq!(rows.cells[1], ["2", "Lin", ""]);
        assert_eq!(file("a.csv", body.clone(), &[], false).unwrap().texts[1], "id: 2\nname: Lin");
        assert!(file("a.csv", body, &["nope".into()], false).unwrap_err().1.contains("id, name, note"));
        assert_eq!(
            file("a.txt", b"one\r\n\r\ntwo\r\nmore".to_vec(), &[], true).unwrap().texts,
            ["one", "two\r\nmore"].map(|t| t.replace('\r', ""))
        );
        assert_eq!(file("a.txt", b"one\n\ntwo".to_vec(), &[], false).unwrap().cells[1], ["2", "two"]);
        for (name, body) in [("a.xlsx", &b"PK"[..]), ("a.txt", b"  \n"), ("a.csv", b"a,b\n"), ("a.txt", b"\xff\xfe")] {
            assert!(file(name, body.to_vec(), &[], false).is_err(), "{name}");
        }
        assert!(plain((0..=MAX_ROWS).map(|n| n.to_string())).is_err());
    }

    #[test]
    fn a_written_table_reads_back() {
        let rows = vec![vec!["a, \"b\"".to_owned(), "line\nline".to_owned()]];
        let body = write(&["x".into(), "y".into()], &rows).unwrap();
        assert_eq!(file("r.csv", body, &[], false).unwrap().cells, rows);
    }
}
