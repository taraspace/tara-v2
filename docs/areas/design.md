# Design

`/v1/apps/design` (`crates/design`); signed in, or a Gateway key naming `orbits.apps.design` (`PAID_APPS`). The engine is
**pentool 1.0** (`crates/pentool`): a library inside the core, with no program to install and no files, network or
processes of its own. What Tara reads about its operations is `crates/pentool/GUIDE.md`; change both together.

- **One file format:** JSON, `"format":"pentool","version":4`, no reader for older files. `revision` goes up by one with
  each write (undo too). Designs are kept in `tara-files` under the person's account (`designs/<name>.pen`, the one before
  as `.before.pen` for `undo_design`).
- **Operations** (`crates/pentool/src/ops.rs`): put-shape, put-path, put-text, put-image, put-svg, set, move, place, rotate,
  flip, order, delete, duplicate, rename, arrange, align, groups, set-style, set-canvas, pages and layers. All or none are
  done; an unknown key is refused, and so is anything naming a file or a link. Text `y` is the first line's baseline.
- **Tools come with the first sign of drawing:** the design tools (`create_design`, `list_designs`, `read_design`, `edit_design`,
  `undo_design`, `render_design`, `export_design`, `delete_design`) and the Images editor tools (`generate_image`, `edit_image`,
  `adjust_picture`) and the asset tools are `DRAWING` (`ChatTools::on_demand`): offered from the first step of a chat with a
  picture (an open design is sent as one) or a word for it, and loaded by name otherwise (`docs/areas/chat.md`). Their descriptions name common requests (poster, logo, card, banner) so `search_tools` finds them too.
- **Two at once:** a write is compare-and-swap (`Files::swap`) and is applied again to what the other side saved, up to 8
  times, so Tara and the person can edit one design together. `GET /v1/designs/{name}/events` (session only) pushes
  `changed` with the new revision; it needs a direct Postgres connection (LISTEN).
- `read_design` with `full` also gives `parts`: each object as SVG with its box, which the editor paints for whatever a
  browser canvas cannot draw the same.
- `create_design` takes first operations, so describing a design makes, saves and opens it in one step.
- **Money:** reading and editing are free. `render_design` and `export_design` (PNG, JPG, WebP, SVG, PDF) cost 5 units, held
  first and given back if nothing was drawn. `delete_design` asks first. Designs are never logged.
- **Assets** (`assets.rs`, `core.design_kit` and `core.design_asset`, `0087_design_assets.sql`): a person's own logos, products and
  photos in kits (a company, a client, themselves), with colours, fonts and rules. Actions `list_assets`, `see_asset`, `add_asset`,
  `set_kit` and `delete_asset` (asks first); the Images app uses the same ones. The picture is copied into a private "Assets"
  Space, so deleting the first file loses nothing; deleting an asset keeps the file, as designs may show it. `create_design`
  says so when there are kits. A kit marked "use every time" is in what Tara is told in each chat, so she uses it without being asked. A picture in the Images app is added with "Add to your brand…". Gap: not shared with a team, and not told in team chats.
- **Limits:** 100 designs, 4096 px canvas, 200 operations and 500,000 bytes an edit; drawing is 2 at once, 20 s each.
- Fonts in the engine: Atkinson Hyperlegible, Noto Sans Myanmar, Noto Sans Thai. Words in SVG are saved as outlines, so
  they look the same anywhere but make the file larger.
- Burmese: `text.rs` places each script's part of a line on its own and adds the width usvg 0.45 leaves out of a syllable
  (fixed there in 0.48, which svg2pdf cannot use yet). Without it syllables were drawn over each other.

Gaps: no CLI or desktop screen; no reusable components, layout that reflows, or clickable prototypes; no import of PSD,
Figma or PDF; a rendered picture goes through the model's context when Tara asks for one.
