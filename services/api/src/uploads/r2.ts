import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

/** Pictures a chat message can carry. Apps shrink them before sending, so the limit is small. */
export const UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export type UploadType = (typeof UPLOAD_TYPES)[number];
export const MAX_UPLOAD_BYTES = 1024 * 1024;

export type UploadConfig = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
};

export type Storage = {
  put: (key: string, bytes: Uint8Array, contentType: UploadType) => Promise<void>;
  getObject: (key: string) => Promise<{ body: ReadableStream<Uint8Array> | null; contentType: string | null }>;
};

/** Keys are scoped to the uploader, so a chat can only point at its own files. */
export const chatPrefix = (userId: string) => `chat/${userId}/`;

/** Profile pictures sit apart from chat files: any signed-in member may look at one, nobody else may write it. */
export const avatarPrefix = (userId: string) => `avatar/${userId}/`;
export const newAvatarKey = (userId: string, type: UploadType) => `${avatarPrefix(userId)}${randomUUID()}.${type.slice("image/".length)}`;
/** Where an avatar is served from; this address is what `user.image` holds. */
export const avatarPath = (key: string) => `/v1/${key.replace(/^avatar\//, "avatars/")}`;

export const newKey = (userId: string, type: UploadType) => `${chatPrefix(userId)}${randomUUID()}.${type.slice("image/".length)}`;

const starts = (bytes: Uint8Array, signature: string, at = 0) => [...signature].every((char, index) => bytes[at + index] === char.charCodeAt(0));

/** What the bytes themselves say they are, whatever the sender claimed. */
export function imageType(bytes: Uint8Array): UploadType | null {
  if (starts(bytes, "\xff\xd8\xff")) return "image/jpeg";
  if (starts(bytes, "\x89PNG\r\n\x1a\n")) return "image/png";
  if (starts(bytes, "RIFF") && starts(bytes, "WEBP", 8)) return "image/webp";
  if (starts(bytes, "GIF87a") || starts(bytes, "GIF89a")) return "image/gif";
  return null;
}

const TYPES: Record<string, UploadType> = { jpeg: "image/jpeg", jpg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };

/** Local development storage: files under a folder, no bucket. */
export function folderStorage(folder: string): Storage {
  const root = resolve(folder);
  const pathFor = (key: string) => {
    const full = resolve(root, key);
    if (full !== root && !full.startsWith(root + sep)) throw new Error("key outside the uploads folder");
    return full;
  };
  return {
    async put(key, bytes) {
      const full = pathFor(key);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, bytes);
    },
    async getObject(key) {
      const full = pathFor(key);
      const bytes = await readFile(full);
      const contentType = TYPES[full.slice(full.lastIndexOf(".") + 1).toLowerCase()] ?? null;
      return { body: new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } }), contentType };
    },
  };
}

export function r2Storage(config: UploadConfig): Storage {
  const client = new S3Client({
    region: "auto",
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  const { bucket } = config;
  return {
    async put(key, bytes, contentType) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: contentType }));
    },
    async getObject(key) {
      const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return {
        body: (object.Body?.transformToWebStream() as ReadableStream<Uint8Array> | undefined) ?? null,
        contentType: object.ContentType ?? null,
      };
    },
  };
}
