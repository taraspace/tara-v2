import { authorization, failure } from "@/lib/core";

/**
 * A big file (a PDF book, a data set) going with the next message. It does not go through the core or a model:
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
  error?: string;
};

export const MAX_UPLOAD = 2 * 1024 ** 3;

/** Which files go the big way: not pictures, and not something a message can carry as text. */
const BIG = /\.(pdf|docx?|pptx?|xlsx?|epub|zip|tar|gz|tgz|7z|mp3|wav|m4a|mp4|mov|mkv|webm|parquet|sqlite|db|ipynb)$/i;
export const wantsUpload = (file: File) => file.size > 240_000 || BIG.test(file.name);

/** What the file picker adds for big files. */
export const UPLOAD_TYPES = ".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.epub,.zip,.tar,.gz,.tgz,.7z,.parquet,.sqlite,.ipynb,application/pdf";

const clean = (name: string) => name.replace(/[`\r\n\[\]]/g, "_").slice(0, 120) || "file";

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
    // A link to the bucket carries its own signature; our own address needs the sign-in.
    const headers = made.upload.direct ? {} : await authorization();
    await new Promise<void>((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open("PUT", made.upload.url);
      for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value as string);
      request.upload.onprogress = (event) => { if (event.lengthComputable) update({ progress: event.loaded / event.total }); };
      request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : reject(new Error(`The upload was refused (${request.status}).`)));
      request.onerror = () => reject(new Error("The upload was cut off. Check the connection and try again."));
      request.send(file);
    });
    const done = await fetch(`/v1/attachments/${made.id}/done`, { method: "POST", headers: await authorization() });
    if (!done.ok) throw await failure(done);
    update({ state: "ready", progress: 1, attachmentId: made.id });
  } catch (error) {
    update({ state: "failed", error: error instanceof Error ? error.message : "The upload failed." });
  }
}

/** The line that tells Tara which files are kept for her; the words of the files never go into the message. */
export function withUploads(text: string, uploads: Upload[]) {
  const lines = uploads
    .filter((upload) => upload.state === "ready" && upload.attachmentId)
    .map((upload) => `[Attached file: ${clean(upload.name)}, ${upload.size} bytes, id ${upload.attachmentId}]`);
  return [text, ...lines].filter(Boolean).join("\n\n");
}
