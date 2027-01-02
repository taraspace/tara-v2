import { errorText } from "@/lib/api";
import { authorization, failure } from "@/lib/core";

/**
 * A file that is not a picture or short text (a PDF book, a data set, a zip, a program: any kind) going with the next message. It does not go through the core or a model:
 * the core hands out a link to the private bucket, this browser sends the file there, and the message only names it.
 * Tara copies it into a sandbox to work on it.
 */
export type Upload = {
  id: string;
  name: string;
  size: number;
  /** 0 to 1 while sending. */
  progress: number;
  state: "sending" | "ready" | "failed";
  /** The core's id for the file, once the core has it. */
  attachmentId?: string;
  /** A table's first lines, so Tara knows its columns without opening it. */
  start?: string;
  error?: string;
};

export const MAX_UPLOAD = 2 * 1024 ** 3;
/** The most our own server passes on, when the browser cannot reach the bucket. */
const MAX_THROUGH = 100 * 1024 ** 2;

/** Files whose words are no use as they are, whatever their size. */
const BIG = /\.(pdf|docx?|pptx?|xlsx?|epub|zip|tar|gz|tgz|7z|mp3|wav|m4a|mp4|mov|mkv|webm|parquet|sqlite|db|ipynb)$/i;
/** As much text as goes into a message; a longer file is uploaded. */
export const TEXT_BYTES = 60_000;

const TABLE = /\.(csv|tsv)$/i;

/** The first three lines of a table, on one line. */
export async function tableStart(file: File) {
  if (!TABLE.test(file.name)) return undefined;
  const text = await file.slice(0, 2000).text().catch(() => "");
  return text.replace(/^\ufeff/, "").split(/\r?\n/).slice(0, 3).join(" ⏎ ").replace(/[\[\]\0]/g, "_").slice(0, 300) || undefined;
}

/** Any kind of file can be sent. What its bytes are decides how it goes, not its name: short text goes into the message,
 * everything else is uploaded for a sandbox to open. `tables`: where uploads can be used, a CSV is one too, so its numbers
 * reach the sandbox as they are and are not paid for as words on every step. */
export async function wantsUpload(file: File, tables = false) {
  if (tables && TABLE.test(file.name)) return true;
  if (file.size > TEXT_BYTES || BIG.test(file.name)) return true;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    return text.includes("\0");
  } catch {
    return true;
  }
}

const clean = (name: string) => name.replace(/[`\r\n\[\]]/g, "_").slice(0, 120) || "file";

function put(url: string, file: File, headers: Record<string, string>, progress: (part: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => { if (event.lengthComputable) progress(event.loaded / event.total); };
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : reject(new Error(`The upload was refused (${request.status}).`)));
    request.onerror = () => reject(new Error("The upload was cut off. Check the connection and try again."));
    request.send(file);
  });
}

/** Sends one file; `update` hears the progress. Resolves with the finished upload, never throws. */
export async function sendUpload(file: File, update: (change: Partial<Upload>) => void): Promise<void> {
  if (file.size === 0) return update({ state: "failed", error: "The file is empty." });
  if (file.size > MAX_UPLOAD) return update({ state: "failed", error: "Files up to 2 GB can be attached." });
  try {
    const begin = await fetch("/v1/attachments", {
      method: "POST",
      headers: { ...(await authorization()), "content-type": "application/json" },
      body: JSON.stringify({ name: clean(file.name), size: file.size, contentType: file.type || "application/octet-stream" }),
    });
    if (!begin.ok) throw await failure(begin);
    const made: { id: string; upload: { url: string; direct: boolean } } = await begin.json();
    const progress = (part: number) => update({ progress: part });
    // A link to the bucket carries its own signature; our own address needs the sign-in.
    const through = async () => put(`/v1/attachments/${made.id}/data`, file, await authorization(), progress);
    if (!made.upload.direct) await through();
    else {
      // Straight to the bucket; if this browser cannot reach it, through our own server.
      await put(made.upload.url, file, {}, progress).catch((error) => {
        if (file.size > MAX_THROUGH) throw error;
        return through();
      });
    }
    const done = await fetch(`/v1/attachments/${made.id}/done`, { method: "POST", headers: await authorization() });
    if (!done.ok) throw await failure(done);
    update({ state: "ready", progress: 1, attachmentId: made.id });
  } catch (error) {
    update({ state: "failed", error: errorText(error, "The upload failed.") });
  }
}

/** The line that tells Tara which files are kept for her; the words of the files never go into the message. */
export function withUploads(text: string, uploads: Upload[]) {
  const lines = uploads
    .filter((upload) => upload.state === "ready" && upload.attachmentId)
    .map((upload) => `[Attached file: ${clean(upload.name)}, ${upload.size} bytes, id ${upload.attachmentId}]${upload.start ? `\n[First lines: ${upload.start}]` : ""}`);
  return [text, ...lines].filter(Boolean).join("\n\n");
}

/** What is in a file sent earlier; `first`: only that many bytes from its start. */
export async function readAttachment(id: string, first?: number) {
  const answer = await fetch(`/v1/attachments/${id}/data${first ? `?first=${first}` : ""}`, { headers: await authorization() });
  if (answer.status === 404) throw new Error("This file is no longer kept. Files are kept for 30 days.");
  if (!answer.ok) throw await failure(answer);
  return answer;
}
