operations is a list applied in order, all or none. Each operation is a JSON object with a `"type"` key, e.g. `{"type":"put-text", ...}` (never `"op"`). Positions are pixels from the top left. Putting an id that exists changes only what you send and keeps its place; later objects lie on top.

Copy these keys exactly:
- Gradient background: {"type":"set-canvas","background":{"type":"linear","angle":160,"stops":[{"offset":0,"color":"#ff9a1f"},{"offset":1,"color":"#d81e2c"}]}}
- Centered title: {"type":"put-text","id":"title","content":"JUICE","x":540,"y":620,"font_size":220,"font_weight":900,"fill":"#ffffff","align":"center"}
- Rectangle: {"type":"put-shape","shape":"rect","id":"panel","x":80,"y":80,"width":920,"height":920,"radius":32,"fill":"#ffffff20"}
- Move: {"type":"move","ids":["title"],"dx":0,"dy":20}
- Restyle: {"type":"set","id":"title","fill":"#ffffff","font_size":200}

Colours: #ff2a6d, #ff2a6d80, rgba(255,42,109,0.5), hsl(), CSS names, none, or a gradient {"type":"linear","angle":90,"stops":[{"offset":0,"color":"#ff2a6d"},{"offset":1,"color":"#3a0ca3"}]} (0 points up, 90 right, 180 down) or {"type":"radial","cx":0.5,"cy":0.5,"radius":0.5,"stops":[...]} (fractions of the shape). "$name" uses a colour saved with set-style.

Look, on every object: fill, stroke, stroke_width, linecap, linejoin, dash [12,6], opacity 0-1, blend (multiply, screen, overlay...), shadow {"x":0,"y":8,"blur":24,"color":"rgba(0,0,0,0.35)"} or null, blur, rotate (degrees), visible.

Draw (id is optional for a new object; one is made for you and returned in changed, but give ids you will refer to later; optional layer, page, group):
- put-shape: shape rect (x, y, width, height, radius), ellipse or circle (cx, cy, radius or radius_x, radius_y; or x, y, width, height), line or arrow (x1, y1, x2, y2; arrow: head), polygon (points [[x,y],...], or sides with x, y, width, height), star (sides, inner, x, y, width, height)
- put-path: d (any SVG path data), fill_rule
- put-text: content, x, y (baseline) or top, font_size, font_family, font_weight, italic, align left|center|right, letter_spacing, line_height; width wraps the words in a box from x; height with fit: true shrinks them to fit
- put-image: picture (a file in the person's Spaces as space-address/file-name.png, or just the file name for their Sandbox files), x, y, width, height, fit cover|contain|fill, radius
- put-svg: svg, and x, y, width, height to size it; it becomes an editable group

Change:
- set: id or ids, and any of the keys above
- move: ids, dx, dy. place: id, x, y, width, height (one side keeps proportions). rotate: ids, degrees. flip: ids, direction horizontal|vertical
- order: id, to front|back|forward|backward, or above or below another id
- delete: ids. duplicate: id, new_id, dx, dy. rename: id, new_id
- arrange: ids, direction row|column|grid, gap (or width to spread over), columns, align start|center|end, x, y
- align: ids, horizontal left|center|right, vertical top|middle|bottom, to canvas|selection|an id, margin
- create-group: id, ids, clip (true: the first id cuts the others to its shape). ungroup: id. reparent: ids, group or layer
- set-style: name, value. set-canvas: width, height, background. add-page: id, width, height, background. delete-page: id. add-layer: id

Design it well: pick a clear hierarchy (one big title, optional subtitle), 2-3 harmonious colours with strong contrast, generous margins (about 8-10% of the canvas on each side), and align text deliberately. Text is left-aligned by default; to center a title on a 1080 canvas use x 540 with align "center". y is the baseline; use top to place from the top edge. Prefer Atkinson Hyperlegible (bundled) or a common family; missing fonts fall back. Check the returned boxes and notes: if a note says words run off the canvas or do not fit, fix it before replying. For a new poster put the whole layout in create_design operations when possible; for a change send only what changed by id, after read_design if the person may have edited.
