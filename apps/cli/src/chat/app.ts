/**
 * `tara` and `tara chat`: Tara's own terminal screen. Replies are made by the core; this only shows them as they
 * stream (`chat.events`) and sends what the person types. Nothing here decides anything.
 */
import { DEFAULT_THREAD_STYLE, isOpen, type ChatAsk, type ChatEvent, type ChatSummary, type ChatView, type TaraChat, type ThreadStyle } from "@tara/sdk";

import { savedStyle, signedChat } from "../jobs.ts";
import { signedApi } from "../context.ts";
import { usageRows } from "../usage.ts";
import { clean } from "../format.ts";
import type { Context } from "../context.ts";
import * as edit from "./editor.ts";
import { parseKeys, type Key } from "./keys.ts";
import { askRows, fit, transcript, width, wrap, type Live } from "./layout.ts";
import { paint } from "./paint.ts";
import { openScreen } from "./screen.ts";

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const INPUT_MAX = 6;

type Picker = {
  kind: "sessions" | "models" | "settings";
  title: string;
  items: { label: string; value: string }[];
  index: number;
  query: string;
};

export { fit };

/** The input box as rows, and where the cursor is in them. Long lines break at the edge. */
export function inputRows(editor: edit.Editor, columns: number, prompt = "› "): { rows: string[]; row: number; col: number } {
  const room = Math.max(1, columns - width(prompt));
  const rows: string[] = [];
  let line = "";
  let cursor = { row: 0, col: 0 };
  let offset = 0;
  const mark = () => (cursor = { row: rows.length, col: width(line) });
  for (const char of editor.text) {
    if (char === "\n") {
      if (offset === editor.cursor) mark();
      rows.push(line);
      line = "";
    } else {
      if (width(line + char) > room) {
        rows.push(line);
        line = "";
      }
      if (offset === editor.cursor) mark();
      line += clean(char);
    }
    offset += char.length;
  }
  if (editor.cursor >= editor.text.length) mark();
  rows.push(line);
  return { rows, row: cursor.row, col: cursor.col + width(prompt) };
}

export async function chatScreen(argv: string[], context: Context) {
  const chat: TaraChat = await signedChat(context);
  const account = context.account(async () => (await signedApi(context)).coreToken());
  const flag = (name: string) => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? undefined : argv[at + 1];
  };
  const wanted = argv.find((word, at) => !word.startsWith("--") && !(at > 0 && argv[at - 1].startsWith("--")));

  const models = (await chat.models()).map((model) => model.id);
  if (models.length === 0) throw new Error("No model is available right now.");
  let model = flag("model") ?? models[0];
  let style: ThreadStyle = await savedStyle(chat).catch(() => DEFAULT_THREAD_STYLE);

  let id = wanted ?? crypto.randomUUID();
  let view = (wanted ? await chat.read(wanted) : null) as ChatView | null;
  let live = null as Live | null;
  let turn = null as string | null;
  let watching = null as AbortController | null;
  let editor = edit.empty;
  const history: string[] = [];
  let historyAt = -1;
  let scroll = 0;
  let notice = "";
  // Genius Mode (opt in): helpers work under deadlines the core enforces. Off unless asked for.
  let genius = argv.includes("--genius");
  let picker = null as Picker | null;
  let panel = null as { title: string; rows: string[] } | null;
  const queue: string[] = [];
  const pending: string[] = [];
  const answered = new Set<string>();
  let frame = 0;
  let quit: () => void = () => {};
  const finished = new Promise<void>((resolve) => (quit = resolve));

  const screen = openScreen();
  let drawing: ReturnType<typeof setTimeout> | null = null;

  const openAsk = (): ChatAsk | undefined =>
    view?.turns.at(-1)?.asks.find((ask) => ask.state === "open" && ask.kind !== "device" && !answered.has(ask.call));
  const busy = () => turn !== null;

  function render() {
    drawing = null;
    const { cols, rows: height } = screen.size();
    const spin = SPINNER[frame % SPINNER.length];
    const ask = picker || panel ? undefined : openAsk();
    const askLines = ask ? askRows(ask, cols) : [];
    const box = inputRows(editor, cols);
    const visible = box.rows.length > INPUT_MAX ? Math.max(0, Math.min(box.row - INPUT_MAX + 1, box.rows.length - INPUT_MAX)) : 0;
    const boxRows = box.rows.slice(visible, visible + INPUT_MAX);
    const inputHeight = picker || panel ? 0 : boxRows.length;
    const bodyHeight = Math.max(1, height - 3 - inputHeight - askLines.length);

    const out: string[] = [];
    const title = clean(view?.title || "New chat");
    const right = ` ${genius ? "genius · " : ""}${model} `;
    const left = ` ${paint.bold(paint.accent("Tara"))} ${paint.dim("·")} ${paint.dim(fit(title, Math.max(4, cols - width(right) - 10)))}`;
    out.push(left + " ".repeat(Math.max(1, cols - width(left) - width(right))) + paint.dim(right));

    let body: string[];
    if (picker) {
      body = [`  ${paint.bold(picker.title)}`, `  ${paint.dim(picker.kind === "sessions" ? "search: " : "")}${picker.query}${picker.kind === "sessions" ? "▏" : ""}`, ""];
      const room = Math.max(1, bodyHeight - body.length);
      const from = Math.max(0, Math.min(picker.index - Math.floor(room / 2), picker.items.length - room));
      picker.items.slice(from, from + room).forEach((item, at) => {
        const selected = from + at === picker!.index;
        const text = fit(item.label, cols - 5);
        body.push(selected ? ` ${paint.accent("▸")} ${paint.bold(text)}` : `   ${text}`);
      });
      if (picker.items.length === 0) body.push(`   ${paint.dim(picker.kind === "sessions" ? "No chats found." : "Nothing to pick.")}`);
    } else if (panel) {
      body = [`  ${paint.bold(panel.title)}`, ""];
      // A line that starts at the edge is a heading; the rest is indented under it.
      for (const row of panel.rows) body.push(row && !row.startsWith(" ") ? `  ${paint.bold(paint.accent(row))}` : `  ${row}`);
    } else {
      const lines = transcript(view, style, cols, live, spin);
      for (const text of pending) lines.push("", ...wrap(text, cols - 2).map((row, at) => (at === 0 ? paint.accent("› ") : "  ") + paint.bold(row)));
      queue.forEach((text) => lines.push("", `${paint.dim("› " + fit(text.replace(/\s+/g, " "), cols - 14) + " (queued)")}`));
      const max = Math.max(0, lines.length - bodyHeight);
      scroll = Math.min(scroll, max);
      const end = lines.length - scroll;
      body = lines.slice(Math.max(0, end - bodyHeight), end);
    }
    while (body.length < bodyHeight) body.push("");
    out.push(...body.slice(0, bodyHeight));

    const state = panel
      ? "Esc closes"
      : picker
      ? "choose"
      : ask
        ? "waiting for you"
        : live
          ? `${spin} ${live.steps.some((step) => step.state === "running") ? "using tools" : "replying"} · Esc stops`
          : busy()
            ? `${spin} queued`
            : scroll > 0
              ? `↑ scrolled · PgDn`
              : "";
    const status = notice || state;
    out.push(paint.dim(`${"─".repeat(2)} ${status} ${"─".repeat(Math.max(0, cols - 5 - width(status)))}`));
    out.push(...askLines);
    if (!picker && !panel) boxRows.forEach((row, at) => out.push((at === 0 && visible === 0 ? paint.accent("› ") : "  ") + row));
    const hint = panel
      ? "Esc or Enter closes"
      : picker
      ? picker.kind === "sessions"
        ? "↑↓ choose · Enter open · Ctrl+N new chat · Esc back"
        : "↑↓ choose · Enter pick · Esc back"
      : "Enter send · Alt+Enter newline · Ctrl+O chats · /help";
    out.push(paint.dim(fit(` ${hint}`, cols)));
    while (out.length < height) out.push("");
    const cursor = picker || panel
      ? null
      : { row: 1 + bodyHeight + 1 + askLines.length + (box.row - visible), col: box.col };
    screen.draw(out.slice(0, height), cursor);
  }

  const draw = () => {
    drawing ??= setTimeout(render, 12);
  };
  const spinner = setInterval(() => {
    frame++;
    if (busy()) draw();
  }, 100);

  async function refresh() {
    view = await chat.read(id).catch(() => view);
    pending.length = 0;
    draw();
  }

  function apply(event: ChatEvent) {
    if (!live) return;
    if (event.type === "text") live.text += event.text;
    else if (event.type === "reasoning") live.reasoning += event.text;
    else if (event.type === "step") {
      live.text = "";
      live.reasoning = "";
    } else if (event.type === "tool") {
      let step = live.steps.find((each) => each.call === event.call);
      if (!step) live.steps.push((step = { call: event.call, name: event.name, state: "running" }));
      if (event.arguments !== undefined) step.arguments = event.arguments;
      if (event.status !== "started") step.state = event.status;
      if (event.ms !== undefined) step.ms = event.ms;
    }
    draw();
  }

  /** Watches one reply until it ends. The reply goes on without us if this stops. */
  async function watch(which: string) {
    watching?.abort();
    const mine = (watching = new AbortController());
    turn = which;
    try {
      while (!mine.signal.aborted) {
        live = { text: "", reasoning: "", steps: [] };
        try {
          for await (const event of chat.events(which, mine.signal)) {
            if (mine.signal.aborted) return;
            if (event.type === "saved") {
              await refresh();
              live = { text: "", reasoning: "", steps: [] };
            } else if (event.type === "asks" || event.type === "agents") await refresh();
            else apply(event);
            if (event.type === "end") break;
          }
        } catch {
          if (mine.signal.aborted) return;
        }
        await refresh();
        const now = view?.turns.find((each) => each.id === which);
        if (!now || !isOpen(now.status)) break;
        await new Promise((done) => setTimeout(done, 1000));
      }
    } finally {
      if (watching === mine) {
        live = null;
        turn = null;
        watching = null;
        const last = view?.turns.find((each) => each.id === which);
        if (last?.error) notice = fit(clean(last.error), 80);
        draw();
        const next = queue.shift();
        if (next !== undefined) void send(next);
      }
    }
  }

  async function send(text: string) {
    if (busy()) {
      queue.push(text);
      return draw();
    }
    const mine = crypto.randomUUID();
    pending.push(text);
    scroll = 0;
    turn = mine;
    live = { text: "", reasoning: "", steps: [] };
    draw();
    try {
      await chat.send(id, { id: mine, text, model, ask: true, ...(genius ? { genius: true } : {}) });
    } catch (problem) {
      pending.length = 0;
      live = null;
      turn = null;
      notice = fit(clean(problem instanceof Error ? problem.message : String(problem)), 80);
      return draw();
    }
    await refresh();
    void watch(mine);
  }

  async function open(chosen: string | null) {
    watching?.abort();
    watching = null;
    turn = null;
    live = null;
    queue.length = 0;
    pending.length = 0;
    answered.clear();
    scroll = 0;
    picker = null;
    id = chosen ?? crypto.randomUUID();
    view = null;
    if (chosen) {
      await refresh();
      const last = (view as ChatView | null)?.turns.at(-1);
      if (last && isOpen(last.status)) void watch(last.id);
    }
    draw();
  }

  async function sessions(query = "") {
    const list: ChatSummary[] = await chat.list(query).catch(() => []);
    picker = {
      kind: "sessions",
      title: "Chats",
      query,
      index: 0,
      items: list.map((item) => ({
        value: item.id,
        label: `${item.asking ? "! needs you" : item.working ? "● working" : "  "}  ${clean(item.title || "Untitled")}  ${paint.dim(new Date(item.updated_at).toLocaleDateString())}`,
      })),
    };
    draw();
  }

  async function answer(ask: ChatAsk, reply: Parameters<TaraChat["answer"]>[2]) {
    answered.add(ask.call);
    draw();
    const mine = view?.turns.at(-1)?.id;
    if (!mine) return;
    try {
      await chat.answer(mine, ask.call, reply);
    } catch (problem) {
      answered.delete(ask.call);
      notice = fit(clean(problem instanceof Error ? problem.message : String(problem)), 80);
    }
    await refresh();
  }

  function command(line: string) {
    const [name, ...rest] = line.slice(1).trim().split(/\s+/);
    const argument = rest.join(" ");
    switch (name) {
      case "new":
        return void open(null);
      case "chats":
      case "sessions":
        return void sessions();
      case "model":
        if (argument && models.includes(argument)) {
          model = argument;
          return void (notice = `model: ${model}`);
        }
        picker = { kind: "models", title: "Model", query: "", index: Math.max(0, models.indexOf(model)), items: models.map((each) => ({ label: each, value: each })) };
        return;
      case "settings":
      case "genius":
        if (argument === "on" || argument === "off") {
          genius = argument === "on";
          return void (notice = `Genius Mode ${argument}`);
        }
        picker = {
          kind: "settings",
          title: "Settings · Genius Mode (helpers work under deadlines; costs more credit)",
          query: "",
          index: genius ? 1 : 0,
          items: [
            { label: "Genius Mode off (normal)", value: "off" },
            { label: "Genius Mode on", value: "on" },
          ],
        };
        return;
      case "usage": {
        const days = argument ? Number(argument) : 7;
        if (!Number.isInteger(days) || days < 1 || days > 90) return void (notice = "Usage takes days from 1 to 90: /usage 30");
        panel = { title: `Usage · last ${days} day${days === 1 ? "" : "s"}`, rows: ["Loading…"] };
        void Promise.all([account.wallet(), account.usage(days)])
          .then(([balance, used]) => {
            if (panel) panel.rows = usageRows(balance, used);
          })
          .catch((problem) => {
            if (panel) panel.rows = [clean(problem instanceof Error ? problem.message : String(problem))];
          })
          .finally(draw);
        return;
      }
      case "rename":
        if (!argument || !view) return void (notice = "Say a name: /rename my title");
        return void chat.rename(id, argument).then(refresh).catch(() => (notice = "Could not rename."));
      case "stop":
        return void (turn && chat.stop(turn).catch(() => {}));
      case "quit":
      case "exit":
        return quit();
      case "help":
        notice = "/new /chats /model [id] /genius [on|off] /usage [days] /rename name /stop /quit · Alt+Enter newline · PgUp/PgDn scroll";
        return;
      default:
        notice = `No command /${name}. Try /help`;
    }
  }

  async function submit() {
    const text = editor.text.trim();
    if (!text) return;
    editor = edit.empty;
    historyAt = -1;
    if (history.at(-1) !== text) history.push(text);
    notice = "";
    const ask = openAsk();
    if (ask?.kind === "question") {
      const picked = ask.options[Number(text) - 1];
      return void answer(ask, { text: picked ?? text });
    }
    if (text.startsWith("/") && !text.startsWith("//")) return command(text);
    await send(text.startsWith("//") ? text.slice(1) : text);
  }

  function pickerKey(key: Key) {
    const current = picker!;
    const last = Math.max(0, current.items.length - 1);
    if (key.name === "escape" || (key.ctrl && key.name === "c")) picker = null;
    else if (key.name === "up") current.index = Math.max(0, current.index - 1);
    else if (key.name === "down") current.index = Math.min(last, current.index + 1);
    else if (key.name === "pageup") current.index = Math.max(0, current.index - 8);
    else if (key.name === "pagedown") current.index = Math.min(last, current.index + 8);
    else if (key.name === "enter") {
      const chosen = current.items[current.index]?.value;
      picker = null;
      if (chosen !== undefined && current.kind === "sessions") void open(chosen);
      else if (chosen !== undefined && current.kind === "settings") {
        genius = chosen === "on";
        notice = `Genius Mode ${chosen}`;
      } else if (chosen !== undefined) model = chosen;
    } else if (key.ctrl && key.name === "n" && current.kind === "sessions") void open(null);
    else if (current.kind === "sessions" && key.name === "backspace") void sessions(Array.from(current.query).slice(0, -1).join(""));
    else if (current.kind === "sessions" && key.name === "char" && key.text && !key.ctrl && !key.alt) void sessions(current.query + key.text);
    draw();
  }

  function press(key: Key) {
    if (panel) {
      if (key.name === "escape" || key.name === "enter" || key.text === "q" || (key.ctrl && key.name === "c")) panel = null;
      return draw();
    }
    if (picker) return pickerKey(key);
    notice = "";
    const ask = openAsk();
    if (ask?.kind === "approval" && !key.ctrl) {
      // A yes or no for an approval; nothing else is typed until it is answered.
      if (key.text?.toLowerCase() === "y") void answer(ask, { allow: true });
      else if (key.text?.toLowerCase() === "n" || key.name === "escape") void answer(ask, { allow: false });
      return draw();
    }
    if (key.ctrl) {
      switch (key.name) {
        case "c":
          if (turn) void chat.stop(turn).catch(() => {});
          else if (editor.text) editor = edit.empty;
          else quit();
          break;
        case "d":
          if (!editor.text) quit();
          else editor = edit.del(editor);
          break;
        case "o":
          void sessions();
          break;
        case "n":
          void open(null);
          break;
        case "l":
          screen.reset();
          break;
        case "a":
          editor = edit.home(editor);
          break;
        case "e":
          editor = edit.end(editor);
          break;
        case "w":
          editor = edit.deleteWord(editor);
          break;
        case "u":
          editor = edit.deleteToStart(editor);
          break;
        case "k":
          editor = edit.deleteToEnd(editor);
          break;
        case "j":
          editor = edit.insert(editor, "\n");
          break;
        case "left":
          editor = edit.wordLeft(editor);
          break;
        case "right":
          editor = edit.wordRight(editor);
          break;
      }
      return draw();
    }
    switch (key.name) {
      case "enter":
        if (key.alt) editor = edit.insert(editor, "\n");
        else if (editor.text.endsWith("\\")) editor = edit.insert({ text: editor.text.slice(0, -1), cursor: editor.cursor - 1 }, "\n");
        else void submit();
        break;
      case "newline":
        editor = edit.insert(editor, "\n");
        break;
      case "escape":
        if (turn) void chat.stop(turn).catch(() => {});
        break;
      case "backspace":
        editor = edit.backspace(editor);
        break;
      case "delete":
        editor = edit.del(editor);
        break;
      case "left":
        editor = key.alt ? edit.wordLeft(editor) : edit.left(editor);
        break;
      case "right":
        editor = key.alt ? edit.wordRight(editor) : edit.right(editor);
        break;
      case "home":
        editor = edit.home(editor);
        break;
      case "end":
        editor = edit.end(editor);
        break;
      case "up": {
        const moved = edit.vertical(editor, -1);
        if (moved) editor = moved;
        else if (history.length && (historyAt !== -1 || !editor.text)) {
          historyAt = historyAt === -1 ? history.length - 1 : Math.max(0, historyAt - 1);
          editor = { text: history[historyAt], cursor: history[historyAt].length };
        } else scroll += 1;
        break;
      }
      case "down": {
        const moved = edit.vertical(editor, 1);
        if (moved) editor = moved;
        else if (historyAt !== -1) {
          historyAt += 1;
          const text = history[historyAt] ?? "";
          if (historyAt >= history.length) historyAt = -1;
          editor = { text, cursor: text.length };
        } else scroll = Math.max(0, scroll - 1);
        break;
      }
      case "pageup":
        scroll += Math.max(1, screen.size().rows - 6);
        break;
      case "pagedown":
        scroll = Math.max(0, scroll - Math.max(1, screen.size().rows - 6));
        break;
      case "paste":
        editor = edit.insert(editor, clean2(key.text ?? ""));
        break;
      case "char":
        if (key.text && !key.alt) editor = edit.insert(editor, key.text);
        break;
      case "tab":
        editor = edit.insert(editor, "  ");
        break;
    }
    draw();
  }

  const onData = (data: Buffer) => {
    for (const key of parseKeys(data.toString("utf8"))) press(key);
  };
  const onResize = () => {
    screen.reset();
    draw();
  };
  const restore = () => screen.close();
  process.on("exit", restore);
  process.stdout.on("resize", onResize);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on("data", onData);

  if (view) {
    const last = (view as ChatView).turns.at(-1);
    if (last && isOpen(last.status)) void watch(last.id);
  }
  render();

  try {
    await finished;
  } finally {
    clearInterval(spinner);
    if (drawing) clearTimeout(drawing);
    watching?.abort();
    process.stdin.off("data", onData);
    process.stdout.off("resize", onResize);
    process.stdin.setRawMode(false);
    process.stdin.pause();
    process.off("exit", restore);
    screen.close();
  }
  if (view) context.out(`Chat ${id} carries on without you. Come back: tara chat ${id}`);
}

/** A paste keeps its lines and tabs, and drops anything else that could drive the terminal. */
const clean2 = (text: string) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
