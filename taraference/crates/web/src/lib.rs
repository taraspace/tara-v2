//! taraference in a browser, built for `wasm32-unknown-unknown` with
//! `wasm-pack build crates/web --target web --release` (see `web/wasm/README.md`).
//!
//! - Anywhere, no GPU needed: [`inspect`] reads a GGUF's header, and [`Tokens`] gives its tokenizer and
//!   chat template.
//! - With WebGPU: [`Text`] runs Qwen2/Qwen2.5 text on the same wgpu engine as `tarafer-wgpu`.
//!
//! The model comes from the page as bytes (a file the person picked, or a download); nothing is sent
//! anywhere. CUDA and ONNX Runtime do not exist in a browser, so nothing else is offered here.
use anyhow::{ensure, Result};
use serde_json::{json, Value};
use taraference_core::{
    chat::{format_chatml_for_model, ChatMessage},
    sampler::{sample_logits, SamplingOptions},
    tokenizer::Tokenizer,
    BackendKind, ModelConfig,
};
use taraference_gguf::GgufFile;
use taraference_wgpu::WgpuModel;
use wasm_bindgen::prelude::*;

fn fail(e: anyhow::Error) -> JsError {
    JsError::new(&format!("{e:#}"))
}

/// Whether the WebGPU engine can run this model: dense Qwen2/Qwen2.5 only, as in `tarafer-wgpu`.
fn runs_on_webgpu(cfg: &ModelConfig) -> bool {
    cfg.architecture == "qwen2" && !cfg.is_moe()
}

/// What a GGUF is, read from its header. `config` is null for an architecture taraference does not know.
pub fn summary(file: &GgufFile) -> Value {
    let cfg = ModelConfig::from_gguf(file).ok();
    json!({
        "name": file.name(),
        "architecture": file.architecture(),
        "version": file.version,
        "tensors": file.tensors.len(),
        "bytes": file.file_size(),
        "weightBytes": file.total_tensor_bytes(),
        "config": cfg.as_ref().map(|c| json!({
            "family": BackendKind::from_config(c).name(),
            "vocab": c.n_vocab,
            "embedding": c.n_embd,
            "layers": c.n_layer,
            "heads": c.n_head,
            "kvHeads": c.n_head_kv,
            "context": c.n_ctx,
        })),
        "webgpu": cfg.as_ref().is_some_and(runs_on_webgpu),
    })
}

/// A model's tokenizer and chat template.
struct Chat {
    tok: Tokenizer,
    thinking: bool,
}

impl Chat {
    fn new(file: &GgufFile) -> Result<Self> {
        let thinking = ModelConfig::from_gguf(file)
            .map(|c| BackendKind::from_config(&c).uses_thinking_template())
            .unwrap_or(false);
        Ok(Self {
            tok: Tokenizer::from_gguf(file)?,
            thinking,
        })
    }

    /// `messages` is JSON: `[{"role":"system"|"user"|"assistant","content":"…"}]`. Without a system
    /// message the CLI's default one is used.
    fn prompt(&self, messages: &str) -> Result<String> {
        let messages: Vec<ChatMessage> = serde_json::from_str(messages)?;
        ensure!(!messages.is_empty(), "no messages");
        Ok(format_chatml_for_model(
            &messages,
            Some("You are a helpful assistant."),
            self.thinking,
            false,
        ))
    }

    /// The same stop rule as the CLI.
    fn is_stop(&self, id: u32) -> bool {
        id == self.tok.eos_id
            || matches!(
                self.tok.tokens.get(id as usize).map(String::as_str),
                Some("<|im_end|>" | "<|endoftext|>" | "<|im_start|>")
            )
    }
}

/// Reads a GGUF's header and returns it as JSON (see [`summary`]). Needs no GPU.
#[wasm_bindgen]
pub fn inspect(bytes: Vec<u8>) -> Result<String, JsError> {
    let file = GgufFile::from_bytes(bytes).map_err(|e| fail(e.into()))?;
    Ok(summary(&file).to_string())
}

/// A model's tokenizer and chat template, without its weights on a GPU.
#[wasm_bindgen]
pub struct Tokens {
    chat: Chat,
}

#[wasm_bindgen]
impl Tokens {
    #[wasm_bindgen(js_name = fromGguf)]
    pub fn from_gguf(bytes: Vec<u8>) -> Result<Tokens, JsError> {
        let file = GgufFile::from_bytes(bytes).map_err(|e| fail(e.into()))?;
        Ok(Tokens {
            chat: Chat::new(&file).map_err(fail)?,
        })
    }
    pub fn encode(&self, text: &str) -> Vec<u32> {
        self.chat.tok.encode(text, true)
    }
    pub fn decode(&self, ids: &[u32]) -> String {
        self.chat.tok.decode(ids)
    }
    #[wasm_bindgen(js_name = chatPrompt)]
    pub fn chat_prompt(&self, messages: &str) -> Result<String, JsError> {
        self.chat.prompt(messages).map_err(fail)
    }
    #[wasm_bindgen(js_name = isStop)]
    pub fn is_stop(&self, id: u32) -> bool {
        self.chat.is_stop(id)
    }
}

/// Qwen2/Qwen2.5 text generation on WebGPU. The weights go to the GPU and the file's bytes are freed.
#[wasm_bindgen]
pub struct Text {
    model: WgpuModel,
    chat: Chat,
    history: Vec<u32>,
    rng: u64,
}

#[wasm_bindgen]
impl Text {
    /// `context` is the most tokens a conversation may hold (at most 2048, as in `tarafer-wgpu`).
    pub async fn load(bytes: Vec<u8>, context: usize) -> Result<Text, JsError> {
        let file = GgufFile::from_bytes(bytes).map_err(|e| fail(e.into()))?;
        let chat = Chat::new(&file).map_err(fail)?;
        let model = WgpuModel::load_async(&file, context).await.map_err(fail)?;
        Ok(Text {
            model,
            chat,
            history: Vec::new(),
            rng: 0x9E37_79B9_7F4A_7C15,
        })
    }

    /// The GPU, the context, and how much of it is used, as JSON.
    pub fn info(&self) -> String {
        json!({
            "adapter": self.model.adapter(),
            "context": self.model.max_seq,
            "used": self.model.len,
            "weightBytes": self.model.weight_bytes,
            "kernels": self.model.kernel_settings(),
        })
        .to_string()
    }

    pub fn encode(&self, text: &str) -> Vec<u32> {
        self.chat.tok.encode(text, true)
    }
    pub fn decode(&self, ids: &[u32]) -> String {
        self.chat.tok.decode(ids)
    }
    #[wasm_bindgen(js_name = chatPrompt)]
    pub fn chat_prompt(&self, messages: &str) -> Result<String, JsError> {
        self.chat.prompt(messages).map_err(fail)
    }
    #[wasm_bindgen(js_name = isStop)]
    pub fn is_stop(&self, id: u32) -> bool {
        self.chat.is_stop(id)
    }

    /// Forgets the conversation: the next call to `next` starts at the beginning of the context.
    pub fn reset(&mut self) {
        self.model.clear();
        self.history.clear();
    }

    /// Fixes the random choices of sampling, for a reply that can be repeated.
    pub fn seed(&mut self, seed: u32) {
        self.rng = (seed as u64) | 1 << 32;
    }

    /// Feeds `ids` (a prompt, then one token at a time) and returns the next token. A temperature of
    /// 0 picks the likeliest token on the GPU; above 0 it samples with top-k and top-p, as the CLI does.
    pub async fn next(
        &mut self,
        ids: Vec<u32>,
        temperature: f32,
        top_k: usize,
        top_p: f32,
        repetition_penalty: f32,
    ) -> Result<u32, JsError> {
        let mut token = self.model.forward_greedy_async(&ids).await.map_err(fail)?;
        self.history.extend_from_slice(&ids);
        if temperature > 0.0 || repetition_penalty > 1.0 {
            let logits = self
                .model
                .current_logits_async()
                .await
                .map_err(fail)?
                .into_iter()
                .enumerate()
                .map(|(id, v)| (id as u32, v))
                .collect();
            let options = SamplingOptions {
                temperature,
                top_p,
                top_k,
                repetition_penalty,
            };
            token = sample_logits(logits, &self.history, options, &mut self.rng);
        }
        Ok(token)
    }
}
