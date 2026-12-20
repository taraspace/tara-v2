//! The Design app's actions, for Tara and for screens alike. Changing a design needs no yes (it is the person's own
//! and can be undone once); deleting one does.
use serde::Deserialize;
use serde_json::{Value, json};
use tara_db::{Error, Result, StatusCode, bad};
use uuid::Uuid;

use crate::{Design, MAX_CANVAS, MAX_OPERATIONS, PICTURE_CHARGE};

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

const DRAW: &str = "operations is a JSON array applied all or none. Colours are plain 6-digit hex only, like #ff2a6d: rgba(), 8-digit hex, names and gradients are dropped to none and the shape shows nothing, so for a soft glow stack a few flat hex shapes that step from the background colour toward the bright one. Types: put-shape ({type, shape, id, layer, fill, stroke, stroke_width}; rect|rrect take x, y, width, height, radius; ellipse takes cx, cy, radius_x, radius_y; line takes x1, y1, x2, y2), put-path ({id, layer, d, fill}), put-text ({id, layer, content, x, y, font_family, font_size, font_weight, fill}), create-group, set-style, reparent, add-page, set-property. A new design has one layer named layer-1. Files and links cannot be used.";

impl Design {
    pub fn specs(&self) -> Vec<Spec> {
        let name = json!({"type": "string", "maxLength": 60, "description": "Letters, digits, - and _"});
        let operations = json!({"type": "array", "maxItems": MAX_OPERATIONS, "items": {"type": "object"}});
        vec![
            spec(
                "create_design",
                format!("Make a new vector design (a canvas of up to {MAX_CANVAS} pixels each way), optionally with first operations. {DRAW}"),
                json!({"name": name, "width": {"type": "integer", "minimum": 1, "maximum": MAX_CANVAS}, "height": {"type": "integer", "minimum": 1, "maximum": MAX_CANVAS}, "operations": operations}),
                &["name"],
                false,
            ),
            spec("list_designs", "The person's designs.".into(), json!({}), &[], false),
            spec(
                "read_design",
                "A design's JSON (cut if long): read it before editing to learn its ids and layers.".into(),
                json!({"name": name}),
                &["name"],
                false,
            ),
            spec(
                "edit_design",
                format!("Change a design. The one before is kept so undo_design can go back once. {DRAW}"),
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
            spec("delete_design", "Delete a design for good.".into(), json!({"name": name}), &["name"], true),
        ]
    }

    pub async fn run(&self, account: Uuid, tool: &str, arguments: Value, once: &str) -> Result<Value> {
        Ok(match tool {
            "create_design" => {
                let input: Create = parse(arguments)?;
                self.create(
                    account,
                    &input.name,
                    (input.width.unwrap_or(1080), input.height.unwrap_or(1080)),
                    input.operations.as_ref(),
                )
                .await?
            }
            "list_designs" => json!({"designs": self.list(account).await?, "available": self.available()}),
            "read_design" => {
                let input: Read = parse(arguments)?;
                self.read(account, &input.name, input.full.unwrap_or(false)).await?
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
            "delete_design" => self.remove(account, &parse::<Named>(arguments)?.name).await?,
            _ => return Err(Error(StatusCode::NOT_FOUND, "There is no such action".into())),
        })
    }
}

fn parse<T: serde::de::DeserializeOwned>(arguments: Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
}

/// `full` is for screens (the editor opens the whole file); it is not in the schema Tara sees.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Read {
    name: String,
    full: Option<bool>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Named {
    name: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Create {
    name: String,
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
