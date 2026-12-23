//! The Design app's actions, for Tara and for screens alike. Changing a design needs no yes (it is the person's own
//! and can be undone once); deleting one does.
use pentool::{Format, GUIDE, Options};
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Design, MAX_CANVAS, MAX_OPERATIONS, PICTURE_CHARGE, Target};

/// The longest side of an exported picture.
const MAX_EXPORT: u32 = 8192;

pub struct Spec {
    pub name: &'static str,
    pub action: &'static str,
    pub description: String,
    pub input_schema: Value,
    pub ask_first: bool,
}

fn spec(name: &'static str, description: String, properties: Value, required: &[&str], ask_first: bool) -> Spec {
    Spec {
        name,
        action: name,
        description,
        input_schema: json!({"type": "object", "properties": properties, "required": required, "additionalProperties": false}),
        ask_first,
    }
}

fn specs() -> Vec<Spec> {
    let name = json!({"type": "string", "maxLength": 60, "description": "Letters, digits, - and _"});
    let operations = json!({"type": "array", "maxItems": MAX_OPERATIONS, "items": {"type": "object"}});
    vec![
        spec(
            "create_design",
            format!(
                "Make a new design: a poster, logo, card, banner, flyer, cover, invitation, social post or story, infographic, or any drawing with shapes, text and pictures. The canvas (up to {MAX_CANVAS} pixels each way; pick a size that fits what was asked, such as 1080x1080 for a post, 1080x1920 for a story, 1240x1754 for an A4 page) is made, saved and opened on the person's screen at once. Do this yourself as soon as they describe something to design. Each operation is an object with a \"type\" key (for example {{\"type\":\"put-text\", ...}}); the operations and their keys are the ones edit_design describes."
            ),
            json!({"name": {"type": "string", "maxLength": 60, "description": "Letters, digits, - and _; a free one is picked if left out"}, "width": {"type": "integer", "minimum": 1, "maximum": MAX_CANVAS}, "height": {"type": "integer", "minimum": 1, "maximum": MAX_CANVAS}, "operations": operations}),
            &[],
            false,
        ),
        spec(
            "list_designs",
            "The person's designs (posters, logos, cards and other drawings).".into(),
            json!({}),
            &[],
            false,
        ),
        spec(
            "read_design",
            "A design's JSON (cut if long): read it before editing to learn its ids and layers.".into(),
            json!({"name": name}),
            &["name"],
            false,
        ),
        spec(
            "edit_design",
            format!(
                "Change a design (a poster, logo, card, banner, flyer, cover, post or story); it is saved and shown at once. The answer has each changed object's box, so check that things sit where you meant. The person may be editing too: send only what you change. The one before is kept so undo_design can go back once.\n{GUIDE}"
            ),
            json!({"name": name, "operations": operations}),
            &["name", "operations"],
            false,
        ),
        spec(
            "undo_design",
            "Go back to the design as it was before its last edit.".into(),
            json!({"name": name}),
            &["name"],
            false,
        ),
        spec(
            "render_design",
            format!(
                "Draw a design as a PNG picture for the person's screen (base64). Tara cannot see it, so call it only when the person asks to see it. Costs {} units.",
                PICTURE_CHARGE
            ),
            json!({"name": name, "maxSize": {"type": "integer", "minimum": 16, "maximum": 1280}}),
            &["name"],
            false,
        ),
        spec(
            "export_design",
            format!(
                "Save a design (a poster, logo, card or other drawing) as a finished file in the person's Spaces: png, jpg, webp, svg (words become shapes) or pdf (every page, sharp at any size). Costs {PICTURE_CHARGE} units."
            ),
            json!({
                "name": name,
                "format": {"type": "string", "enum": ["png", "jpg", "webp", "svg", "pdf"]},
                "maxSize": {"type": "integer", "minimum": 16, "maximum": MAX_EXPORT, "description": "The longest side in pixels; the canvas size if left out. Not for svg and pdf."},
                "transparent": {"type": "boolean", "description": "Leave the background out (not for jpg)."},
                "page": {"type": "string", "description": "A page's id; the first page (every page for pdf) if left out."},
                "space": {"type": "string", "description": "A Space's address (slug) from list_spaces; the private 'Sandbox files' Space if left out."},
                "saveAs": {"type": "string", "description": "The file's name; the design's name if left out."}
            }),
            &["name", "format"],
            false,
        ),
        spec("delete_design", "Delete a design for good.".into(), json!({"name": name}), &["name"], true),
    ]
}

impl Design {
    pub fn specs(&self) -> Vec<Spec> {
        specs()
    }

    pub async fn run(&self, account: Uuid, tool: &str, arguments: Value, once: &str) -> Result<Value> {
        Ok(match tool {
            "create_design" => {
                let input: Create = parse(arguments)?;
                self.create(
                    account,
                    input.name.as_deref(),
                    (input.width.unwrap_or(1080), input.height.unwrap_or(1080)),
                    input.operations.as_ref(),
                )
                .await?
            }
            "list_designs" => json!({"designs": self.list(account).await?, "available": true}),
            "read_design" => {
                let input: Read = parse(arguments)?;
                if input.full.unwrap_or(false) {
                    self.read_full(account, &input.name, input.has.into_iter().take(1000).collect()).await?
                } else {
                    self.read(account, &input.name).await?
                }
            }
            "edit_design" => {
                let input: Edit = parse(arguments)?;
                self.edit(account, &input.name, &input.operations).await?
            }
            "undo_design" => self.undo(account, &parse::<Named>(arguments)?.name).await?,
            "render_design" => {
                let input: Render = parse(arguments)?;
                self.picture(account, &input.name, input.max_size, once).await?
            }
            "export_design" => {
                let input: Export = parse(arguments)?;
                let mut options = Options::new(Format::named(&input.format).map_err(|said| bad(&said))?);
                options.page = input.page;
                options.edge = input.max_size.map(|edge| edge.clamp(16, MAX_EXPORT));
                options.transparent = input.transparent.unwrap_or(false);
                let to = if input.screen.unwrap_or(false) {
                    Target::Screen
                } else {
                    let stem = input.save_as.as_deref().unwrap_or(&input.name).replace(['/', '\\'], "-");
                    let ending = format!(".{}", input.format.to_ascii_lowercase());
                    let file = if stem.to_ascii_lowercase().ends_with(&ending) { stem } else { stem + &ending };
                    Target::Space { space: input.space, file }
                };
                self.export(account, &input.name, options, to, once).await?
            }
            "delete_design" => self.remove(account, &parse::<Named>(arguments)?.name).await?,
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        })
    }
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
}

/// `full` and `has` are for screens (the editor opens the whole file); they are not in the schema Tara sees.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Read {
    name: String,
    full: Option<bool>,
    #[serde(default)]
    has: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Named {
    name: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Create {
    name: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    operations: Option<Value>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Edit {
    name: String,
    operations: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Render {
    name: String,
    max_size: Option<u32>,
}

/// `screen` hands the file back instead of saving it, for a download button; it is not in the schema Tara sees.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Export {
    name: String,
    format: String,
    max_size: Option<u32>,
    transparent: Option<bool>,
    page: Option<String>,
    space: Option<String>,
    save_as: Option<String>,
    screen: Option<bool>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn design_tools_are_found_by_everyday_words() {
        let specs = specs();
        let description = |name: &str| specs.iter().find(|spec| spec.name == name).unwrap().description.to_lowercase();
        for name in ["create_design", "edit_design"] {
            let text = description(name);
            for word in ["poster", "logo", "card", "banner"] {
                assert!(text.contains(word), "{name} should mention {word}");
            }
        }
        assert!(description("list_designs").contains("poster"));
        assert!(description("export_design").contains("poster"));
        // The operation envelope and layout guidance are in the guide Tara reads with edit_design.
        for word in ["\"type\"", "\"op\"", "set-canvas", "align", "margin"] {
            assert!(description("edit_design").contains(word), "edit_design should contain {word}");
        }
    }
}
