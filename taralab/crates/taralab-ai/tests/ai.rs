use serde_json::{json, Value};
use std::cell::RefCell;
use std::io::{Read, Write};
use std::net::TcpListener;
use taralab_ai::{agent, Chat, ChatClient, Lab, Reply, ToolCall, ToolHost};

const SCRIPT: &str = r#"
function setup()
  param{name="rate", value=1, min=0, max=5, about="growth per tick"}
  spawn{kind="cell", props={size=1}}
  add_rule{name="grow", kind="cell", set={size="size + rate"}}
  define_metric{name="total size", kind="cell", prop="size", op="sum"}
end
"#;

#[test]
fn tools_run_headless_and_compare_changes_one_thing() {
    let mut lab = Lab::new(SCRIPT, 7);
    let p: Value = serde_json::from_str(&lab.call("list_params", &json!({})).unwrap()).unwrap();
    assert_eq!(p[0]["name"], "rate");
    assert_eq!(p[0]["max"], 5.0);

    let base: Value = serde_json::from_str(&lab.call("run", &json!({"ticks": 10})).unwrap()).unwrap();
    let doubled: Value = serde_json::from_str(&lab.call("compare", &json!({"ticks": 10, "params": {"rate": 2}})).unwrap()).unwrap();
    // Same seed: the "before" of compare equals a plain run.
    assert_eq!(doubled["before"]["final"]["total size"], base["final"]["total size"]);
    let before = doubled["difference"]["total size"]["before"].as_f64().unwrap();
    let after = doubled["difference"]["total size"]["after"].as_f64().unwrap();
    assert!(after > before * 1.5, "rate 2 should grow much faster: {before} -> {after}");

    // Misspelt control is reported, not silently ignored.
    let r: Value = serde_json::from_str(&lab.call("run", &json!({"ticks": 3, "params": {"rte": 2}})).unwrap()).unwrap();
    assert_eq!(r["unknown_params"][0], "rte");
    assert!(lab.call("compare", &json!({})).is_err());
}

#[test]
fn a_broken_proposal_is_refused_and_a_good_one_is_only_recorded() {
    let mut lab = Lab::new(SCRIPT, 1);
    assert!(lab.call("propose_edit", &json!({"script": "function setup( end", "why": "x"})).is_err());
    assert!(lab.proposals.is_empty());
    lab.call("propose_edit", &json!({"script": SCRIPT.replace("value=1", "value=3"), "why": "faster"}))
        .unwrap();
    assert_eq!(lab.proposals.len(), 1);
    // The script the person has is untouched.
    assert_eq!(lab.script, SCRIPT);
    lab.call("note", &json!({"text": "rate 3 grows 3x"})).unwrap();
    assert_eq!(lab.notes.len(), 1);
}

struct Scripted(RefCell<Vec<Reply>>);
impl Chat for Scripted {
    fn complete(&self, _m: &[Value], _t: &[Value]) -> Result<Reply, String> {
        Ok(self.0.borrow_mut().remove(0))
    }
}

#[test]
fn the_loop_runs_requested_tools_then_returns_the_answer() {
    let chat = Scripted(RefCell::new(vec![
        Reply {
            content: String::new(),
            tool_calls: vec![ToolCall {
                id: "1".into(),
                name: "compare".into(),
                args: json!({"ticks": 5, "params": {"rate": 3}}),
            }],
            tokens: 100,
        },
        Reply {
            content: "Rate 3 grows it faster.".into(),
            tool_calls: vec![],
            tokens: 50,
        },
    ]));
    let mut lab = Lab::new(SCRIPT, 1);
    let mut history = vec![];
    let out = agent::run(&chat, &mut lab, agent::SYSTEM, &mut history, "what if rate is 3?").unwrap();
    assert_eq!(out.reply, "Rate 3 grows it faster.");
    assert_eq!(out.trace.len(), 1);
    assert!(out.trace[0].2.contains("difference"));
    assert_eq!(out.tokens, 150);
    // user, assistant(tool call), tool, assistant
    assert_eq!(history.len(), 4);
    assert_eq!(history[2]["role"], "tool");
}

#[test]
fn a_model_that_never_stops_is_cut_off() {
    let looping = || Reply {
        content: String::new(),
        tool_calls: vec![ToolCall {
            id: "x".into(),
            name: "read_script".into(),
            args: json!({}),
        }],
        tokens: 10,
    };
    let chat = Scripted(RefCell::new((0..20).map(|_| looping()).collect()));
    let mut lab = Lab::new(SCRIPT, 1);
    let out = agent::run(&chat, &mut lab, "s", &mut vec![], "go").unwrap();
    assert_eq!(out.trace.len(), agent::MAX_STEPS);
    assert!(out.stopped_early.is_some());
}

#[test]
fn a_tool_error_goes_back_to_the_model_instead_of_ending_the_chat() {
    let chat = Scripted(RefCell::new(vec![
        Reply {
            content: String::new(),
            tool_calls: vec![ToolCall {
                id: "1".into(),
                name: "nope".into(),
                args: json!({}),
            }],
            tokens: 1,
        },
        Reply {
            content: "ok".into(),
            tool_calls: vec![],
            tokens: 1,
        },
    ]));
    let out = agent::run(&chat, &mut Lab::new(SCRIPT, 1), "s", &mut vec![], "q").unwrap();
    assert!(out.trace[0].2.starts_with("error: unknown tool"));
}

#[test]
fn the_http_client_sends_the_token_and_tools_and_reads_tool_calls() {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    let h = std::thread::spawn(move || {
        let (mut s, _) = l.accept().unwrap();
        let mut got = Vec::new();
        let mut buf = [0u8; 8192];
        loop {
            let n = s.read(&mut buf).unwrap();
            got.extend_from_slice(&buf[..n]);
            let t = String::from_utf8_lossy(&got).to_string();
            if let Some(at) = t.find("\r\n\r\n") {
                let want = t[..at]
                    .to_lowercase()
                    .split("content-length:")
                    .nth(1)
                    .and_then(|r| r.split_whitespace().next().and_then(|v| v.parse::<usize>().ok()))
                    .unwrap_or(0);
                if got.len() >= at + 4 + want {
                    break;
                }
            }
        }
        let body = r#"{"choices":[{"message":{"content":"","tool_calls":[{"id":"c1","type":"function","function":{"name":"run","arguments":"{\"ticks\":9}"}}]}}],"usage":{"total_tokens":321}}"#;
        write!(
            s,
            "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
        String::from_utf8_lossy(&got).to_string()
    });
    let c = ChatClient::new(&url, "tok", "some-model");
    let lab = Lab::new(SCRIPT, 1);
    let r = c.complete(&[json!({"role": "user", "content": "hi"})], &lab.specs()).unwrap();
    assert_eq!(r.tool_calls[0].name, "run");
    assert_eq!(r.tool_calls[0].args["ticks"], 9);
    assert_eq!(r.tokens, 321);
    let seen = h.join().unwrap();
    assert!(seen.contains("POST /v1/chat/completions"));
    assert!(seen.to_lowercase().contains("authorization: bearer tok"));
    assert!(seen.contains("\"model\":\"some-model\"") && seen.contains("\"name\":\"compare\""));
}
