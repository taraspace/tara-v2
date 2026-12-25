import { describe, expect, test } from "bun:test";

import { allowSound, cannot, isEcho, play, remember, runs, spoken, stretches } from "../lib/voice/speak";

describe("sound on a phone", () => {
  test("a player started in a tap reads later; without one the person is told what to press", async () => {
    let tapping = false;
    let made = 0;
    /** As a phone does it: a player may play once it has been started inside a tap. */
    class Phone {
      src = "";
      onended: (() => void) | null = null;
      trusted = false;
      constructor() { made += 1; }
      pause() {}
      async play() {
        this.trusted ||= tapping;
        if (!this.trusted) throw new DOMException("denied", "NotAllowedError");
        setTimeout(() => this.onended?.(), 0);
      }
    }
    const before = Object.getOwnPropertyDescriptor(globalThis, "Audio");
    Object.defineProperty(globalThis, "Audio", { value: Phone, configurable: true });
    try {
      const refused = await play(new Blob(["a"]), 1).then(() => null, (problem: Error) => problem.message);
      expect(refused).toContain("Press the speaker");
      tapping = true;
      allowSound("gemini-tts");
      tapping = false;
      await play(new Blob(["a"]), 1);
      await play(new Blob(["b"]), 1);
      expect(made).toBe(1);
    } finally {
      if (before) Object.defineProperty(globalThis, "Audio", before); else Reflect.deleteProperty(globalThis, "Audio");
    }
  });
});

describe("telling her own voice from the person's", () => {
  test("what she just said is an echo, something else is not", () => {
    remember("The weather in Bangkok is very hot today.", 1_000);
    expect(isEcho("weather in Bangkok is very hot", 2_000)).toBe(true);
    expect(isEcho("stop, tell me about Yangon instead", 2_000)).toBe(false);
    expect(isEcho("weather in Bangkok is very hot", 60_000)).toBe(false);
  });
  test("a piece from the middle of a long reply, written down a little wrong, is still hers", () => {
    remember("Burmese is a Sino-Tibetan language spoken in Myanmar by about thirty million people, and its round script comes from writing on palm leaves. Would you like to hear more about its history or try a few greetings together?", 100_000);
    expect(isEcho("round scrip comes from writing on pom leaves", 101_000)).toBe(true);
    expect(isEcho("about thirty million people", 101_000)).toBe(true);
    expect(isEcho("yes teach me some greetings please", 101_000)).toBe(false);
    expect(isEcho("no, what is the weather tomorrow", 101_000)).toBe(false);
  });
});

describe("reading a reply aloud", () => {
  test("a reader that cannot read the language says so, and Gemini reads all", () => {
    expect(cannot("sarvam-bulbul-v3", runs("မင်္ဂလာပါ"))).toContain("Sarvam can't read Burmese");
    expect(cannot("sarvam-bulbul-v3", runs("नमस्ते and hello"))).toBe("");
    expect(cannot("gemini-tts", runs("မင်္ဂလာပါ"))).toBe("");
  });
  test("a name joined by marks is read as its words", () => {
    expect(spoken("Use `edit_picture_file` on **photo-7-edited** _now_")).toBe("Use edit picture file on photo 7 edited now");
  });
  test("each language of a mixed reply is its own piece", () => {
    expect(runs("မင်္ဂလာပါ Tara Space က 2 ခု")).toEqual([{ lang: "my", text: "မင်္ဂလာပါ" }, { lang: "", text: "Tara Space" }, { lang: "my", text: "က 2 ခု" }]);
    expect(runs("Just English, 3 words.")).toEqual([{ lang: "", text: "Just English, 3 words." }]);
  });
  test("code, link addresses and marks are not said", () => {
    expect(spoken("## Hi\n- **Read** [this](https://a.example/x)\n```js\nsecret()\n```\nsee https://b.example")).toBe("Hi Read this see");
  });
  test("long text is said in short stretches, losing nothing", () => {
    const text = `${"word ".repeat(100).trim()}. Short one. Another.`;
    const parts = stretches(text);
    expect(parts.every((part) => part.length <= 180)).toBe(true);
    expect(parts.join(" ")).toBe(text);
  });
});
