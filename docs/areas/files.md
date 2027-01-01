# Files

`crates/files` (`core.file`, `0042_files.sql`): a person's own text files, kept by Tara so they are read and edited with no
machine running. A file hangs off a root (only an id; a code project is one) and the caller checks the root is the
account's. Limits: 1 MB a file, 500 a root, 100 MB an account; no `.git`, `node_modules` or build output. Tara's
`list_code_files`, `read_code_file`, `write_code_file`, `edit_code_file` and `delete_code_file` (asks first) use it.
A project's files and its running machine are kept the same by `crates/code/src/machine.rs` (see `code.md`).
Gaps: the web editor still reads through a running machine, no GitHub import or push from them, text only (no R2 for big or
binary files), no history, no `/v1` routes, and the DB tests need `TEST_DATABASE_URL`.
