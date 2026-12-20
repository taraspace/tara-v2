import { UPLOAD_TYPES } from "@/lib/chat/attachments";
import { PICTURE_TYPES } from "@/lib/pictures";

/**
 * A file going with the next message. The core takes text and pictures only, so a file is read in this browser
 * and its words go into the message, fenced and named. Gap: PDFs and Office files need the core to read them.
 */
export type TextFile = { id: string; name: string; text: string };

/** What the core takes in one message is 100,000 bytes; this leaves room for what the person writes. */
export const FILES_BYTES = 80_000;
export const MAX_FILES = 8;
const FILE_BYTES = 60_000;

/** What the file picker offers: pictures, and the text kinds people share most. */
export const FILE_TYPES = [
  PICTURE_TYPES,
  UPLOAD_TYPES,
  "text/*,application/json,application/xml,application/x-yaml,application/sql,application/javascript",
  ".md,.mdx,.txt,.csv,.tsv,.json,.jsonl,.yaml,.yml,.toml,.ini,.env.example,.xml,.html,.css,.scss,.log,.sql",
  ".js,.jsx,.ts,.tsx,.mjs,.cjs,.py,.rb,.go,.rs,.java,.kt,.swift,.c,.h,.cpp,.hpp,.cs,.php,.sh,.ps1,.lua,.r,.dart,.vue,.svelte",
].join(",");

export const isPicture = (file: File) => PICTURE_TYPES.split(",").includes(file.type);

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** Reads files as text, or says why one was left out. Binary files (a NUL in them) are refused. */
export async function readTextFiles(files: File[], have: TextFile[]): Promise<{ added: TextFile[]; problem: string | null }> {
  const added: TextFile[] = [];
  let used = have.reduce((sum, file) => sum + bytes(file.text), 0);
  let problem: string | null = null;
  for (const file of files) {
    if (have.length + added.length >= MAX_FILES) { problem = `Up to ${MAX_FILES} files go with one message.`; break; }
    if (file.size > FILE_BYTES * 4) { problem = `${file.name} is too big to send as text.`; continue; }
    const text = await file.text().catch(() => null);
    if (text === null || text.includes("\0")) { problem = `${file.name} is not a text file. Pictures and text files can be added.`; continue; }
    const size = bytes(text);
    if (size > FILE_BYTES) { problem = `${file.name} is over ${FILE_BYTES / 1000} KB of text.`; continue; }
    if (used + size > FILES_BYTES) { problem = "Those files are more text than one message can carry."; continue; }
    used += size;
    added.push({ id: crypto.randomUUID(), name: file.name.replace(/[`\r\n]/g, "_").slice(0, 120) || "file", text });
  }
  return { added, problem };
}

/** The message with each file after it, in a fence longer than any run of backticks inside. */
export function withFiles(text: string, files: TextFile[]) {
  if (!files.length) return text;
  const blocks = files.map((file) => {
    const longest = Math.max(2, ...(file.text.match(/`+/g) ?? []).map((run) => run.length));
    const fence = "`".repeat(longest + 1);
    const lang = file.name.includes(".") ? file.name.split(".").pop() : "";
    return `${file.name}\n${fence}${lang}\n${file.text.replace(/\n$/, "")}\n${fence}`;
  });
  return [text, ...blocks].filter(Boolean).join("\n\n");
}
