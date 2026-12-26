# Chat style

What a person sees in a chat thread, chosen once and the same on web, CLI and any app to come.

## The three pieces

| Piece | Where | What it owns |
| --- | --- | --- |
| The spec | `packages/sdk/src/thread-style.json` | the settings, their allowed values and the presets |
| The rules | `replyParts` in `packages/sdk/src/thread-style.ts` | what each message shows under a style |
| The saved choice | core, `GET`/`PUT /v1/chat-style` | one per account |

A new app draws what `replyParts` returns. It does not decide for itself. An app that cannot run TypeScript reads the
JSON for the settings and follows the rules below.

## Settings

| Setting | Values | Default |
| --- | --- | --- |
| `userStyle` (your messages) | `pill`, `plain`, `wash`, `rail`, `bar` | `pill` |
| `textSize` | `s`, `m`, `l` | `m` |
| `spacing` | `compact`, `normal`, `roomy` | `normal` |
| `width` | `normal`, `wide` | `normal` |
| `live` (while Tara works) | `thinking`, `words`, `folded`, `done` | `thinking` |
| `work` | `steps`, `folded` | `steps` |
| `reasoning` | `open`, `collapsed`, `off` | `collapsed` |
| `tools` | `details`, `names`, `off` | `names` |
| `agents` | on, off | on |
| `model` | on, off | off |
| `time` | on, off | off |
| `stats` (seconds and tokens) | on, off | off |
| `copy` | on, off | on |
| `speak` (read aloud) | on, off | on |

`textSize`, `spacing`, `width`, `work`, `copy` and `speak` are marked `screensOnly`: a terminal ignores them. In the CLI,
`userStyle` has no effect either, since it does not print your own messages.

Presets: `classic` (the default), `ghost`, `calm`, `operator`, `terminal`.

## Rules

- No style hides the words, pictures, artifacts, questions, approvals, errors or the sign that Tara is working.
- A message reads in this order: reasoning, words, actions, tools, subagents and questions, facts.
- `work: folded` (`threadParts`, for screens that can unfold) puts a reply's reasoning, tools and short notes on the way
  (300 characters or less) under one line on its first message: "Worked for 12 s · 5 steps", or "Working" until it ends.
  The time is model calls and tools, not waiting for the person. The last words, longer words, questions, artifacts and
  subagents stay outside, and `reasoning` and `tools` still decide what is inside. A reply that used no tool is unchanged.
- Reasoning is what the provider sent, with `[REDACTED]` markers removed; nothing left means nothing shown.
- Tool names are written `app.action`. Subagent, question and approval calls are not listed as tools.
- Subagents are listed once per reply, where it first asked for them.
- Copy, read aloud, model, time, seconds and tokens appear once per reply, under its last message; copy and read
  aloud take everything the reply said, and seconds and tokens add up every model call. A person's own message shows
  only the time.
- A reply that takes several messages reads as one block: less space inside it than between messages.
- While a reply is being made, `live` decides what shows (`liveParts`), and `reasoning` applies once it is saved.
  `thinking` streams the reasoning open and folds it when words begin (it stays open if `reasoning` is `open`);
  `words` shows the steps and the words; `folded` adds the reasoning in a closed fold; `done` shows only the line
  that says Tara is working, and the words when the reply is saved. Every level keeps that line, naming the tool at
  work; `tools: "off"` hides the list of steps, not the line.
- Older replies may lack reasoning, tool details, time or usage. Show what there is.

## API

Signed-in sessions only (no sign-in 401, an API key 403).

- `GET /v1/chat-style` → `{ "style": { …every setting… } }`
- `PUT /v1/chat-style` with any of the settings → the whole style. Settings left out keep their saved value; an
  unknown setting or value is a 400 and nothing is saved.

Only chosen settings are stored (`core.chat_style`), so a new setting reaches everyone with its default.

## CLI

```
tara style                      what is chosen
tara style ghost                use a preset
tara style set tools details    change one setting (on/off for switches)
tara status <chat-id>           prints the reply by your style; --json is never trimmed
```

## Not there yet

No mobile app exists. The desktop app does not read the style. No composer styles and no voice presets.
