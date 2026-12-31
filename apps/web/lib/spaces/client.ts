import { createTaraSpaces, type SpaceDoor } from "@tara/sdk";

import { authorization } from "@/lib/core";

/**
 * The website calls its own address; `next.config.ts` passes it on to the core. Signed out the token is
 * empty, and the core shows what is open to anyone.
 */
export const spacesClient = createTaraSpaces({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length), () => ""),
});

/** The tools that leave a Space different (`crates/spaces/src/tools.rs`). */
export const changesSpaces = (tool: string) =>
  tool === "create_space" || tool === "update_space" || tool === "set_space_access" || tool === "write_space_page" || tool === "save_sandbox_file" || tool === "bulk_run";

export const DOORS: Record<SpaceDoor, { name: string; means: string }> = {
  private: { name: "Only you", means: "Nobody else can get in, invited people included." },
  members: { name: "Invited people", means: "The people you invite can get in once they sign in with that email." },
  public: { name: "Everyone", means: "Anyone can get in, signed in or not, and it is listed in Explore." },
  link: { name: "Anyone with the link", means: "Share links have no screen yet. Invited people can still get in." },
};

/** What the file chooser offers a guest of a Space; its owner may add any kind. The core decides what is really taken. */
export const ACCEPTED = ".jpg,.jpeg,.png,.gif,.webp,.mp3,.m4a,.wav,.ogg,.flac,.mp4,.m4v,.mov,.webm,.pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.json,.srt,.vtt,.log";

export const fileSize = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/** A button's label from a file's name: no ending, at most 40 characters. */
export const buttonLabel = (name: string) => [...name.replace(/\.[^.]+$/, "")].slice(0, 40).join("").trim() || "Open";

export type Kind = "image/jpeg" | "image/png" | "image/gif" | "image/webp" | "application/pdf" | "text/plain"
  | "audio/mpeg" | "audio/mp4" | "audio/wav" | "audio/ogg" | "audio/flac" | "video/mp4" | "video/webm" | "model/gltf-binary" | "application/octet-stream";

/** What a file's bytes are, from its first 16. A quick action knows only the file's id, so the bytes say. A MOV is called
 * MP4: browsers that can play one do, but some refuse its own name. "octet-stream" has no preview. */
export function sniff(bytes: Uint8Array): Kind {
  const starts = (text: string, at = 0) => [...text].every((letter, index) => bytes[at + index] === letter.charCodeAt(0));
  if (starts("\xFF\xD8\xFF")) return "image/jpeg";
  if (starts("\x89PNG")) return "image/png";
  if (starts("GIF8")) return "image/gif";
  if (starts("RIFF") && starts("WEBP", 8)) return "image/webp";
  if (starts("%PDF-")) return "application/pdf";
  if (starts("ID3") || (bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2)) return "audio/mpeg";
  if (starts("RIFF") && starts("WAVE", 8)) return "audio/wav";
  if (starts("OggS")) return "audio/ogg";
  if (starts("fLaC")) return "audio/flac";
  if (starts("ftyp", 4)) return starts("M4A ", 8) || starts("M4B ", 8) ? "audio/mp4" : "video/mp4";
  if (starts("\x1A\x45\xDF\xA3")) return "video/webm";
  if (starts("glTF")) return "model/gltf-binary";
  // Text has no NUL; a program, an archive or data nearly always has one this early.
  if (starts("PK\x03\x04") || bytes.includes(0)) return "application/octet-stream";
  return "text/plain";
}
