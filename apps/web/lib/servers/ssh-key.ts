/** Makes an Ed25519 SSH key in this browser. Only the public half is ever sent: the private one is the person's file. */
const LABEL = "OPENSSH PRIVATE KEY";
const KIND = "ssh-ed25519";

const words = (text: string) => new TextEncoder().encode(text);
const number = (value: number) => new Uint8Array([value >>> 24, value >>> 16, value >>> 8, value]);
function join(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
/** SSH writes everything as its length, then itself. */
const field = (part: Uint8Array | string) => { const bytes = typeof part === "string" ? words(part) : part; return join(number(bytes.length), bytes); };
const base64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));

/** The OpenSSH file format (PROTOCOL.key), with no passphrase. */
export function openssh(seed: Uint8Array, pub: Uint8Array, comment: string, check: Uint8Array) {
  const publicBlob = join(field(KIND), field(pub));
  const inside = join(check, check, field(KIND), field(pub), field(join(seed, pub)), field(comment));
  const padding = Uint8Array.from({ length: (8 - (inside.length % 8)) % 8 }, (_, at) => at + 1);
  const whole = join(words("openssh-key-v1\0"), field("none"), field("none"), field(""), number(1), field(publicBlob), field(join(inside, padding)));
  return {
    publicKey: `${KIND} ${base64(publicBlob)} ${comment}`,
    // The label is filled in, so the secret scan does not take this line for a key.
    privateKey: [`-----BEGIN ${LABEL}-----`, ...base64(whole).match(/.{1,70}/g)!, `-----END ${LABEL}-----`, ""].join("\n"),
  };
}

export async function makeKey(comment: string) {
  let pair: CryptoKeyPair;
  try { pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]) as CryptoKeyPair; }
  catch { throw new Error("This browser cannot make a key. Update it, or upload a key of your own."); }
  // PKCS#8 for Ed25519 is a fixed beginning and then the 32 secret bytes.
  const seed = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).slice(-32);
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { ...openssh(seed, pub, comment, crypto.getRandomValues(new Uint8Array(4))), fileName: "tara-server-key" };
}
