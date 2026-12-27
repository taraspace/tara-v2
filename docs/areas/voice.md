# Voice

Speaking instead of typing in chat, and hearing the reply.

- **Route:** `POST /v1/audio/transcriptions` (`crates/gateway/src/segment.rs`): `{model, audio (base64 WAV), language?,
  diarize?}`, priced per clip on the caller's credit. The model's provider decides the call: `sarvam` (Saaras,
  `/speech-to-text`, 30 s a clip), `meta`, or any OpenAI-compatible provider whose model hears (`gemini`, through chat
  with an `input_audio` part).
- **Tara Router** (`model: "tara-router"`, the web's default): not a model. The gateway picks by `language`: Indian
  languages to `sarvam-saaras-v4`, everything else and none to `gemini-transcribe-35`, and charges the one used. With no
  language chosen the web reads the script that came back and names it on the next clip. The choice is a rule, not a
  measured ranking; Devanagari is taken as Hindi and Bengali script as Bengali. Amazon is not part of it (none of
  Amazon's speech to text is wired up).
- **Read aloud:** its own page, Settings → Read aloud (on or off, speed, which device voice; kept in the browser). With the mic open, the reply to a spoken message is read with the browser's voices
  (`lib/voice/speak.ts`, free; Markdown, code and links left out). **Talking over** (on by default): the mic
  stays on, words matching what was just read are dropped (LinguaLocal's check), anything else stops the reading; with a
  provider's voice a loud voice also stops it at once (the threshold is a guess). The mic asks the browser to cancel all
  system sound only when replies are read aloud (`echoCancellation: "all"`; not every browser or system does). Speakers can still leak through:
  headphones, or turn talking over off. A voice send also stops a reply still
  being written. Off: the mic is muted while reading. Speakers are not told apart. A language
  with no voice on the device is not read (often Burmese); 
- **Phones** play sound only when it starts inside a tap. Pressing the microphone (or the speaker button) unlocks one player
  for the visit (`allowSound` in `speak.ts`), and every reply is read through it; never make a new `Audio` for a reply. If the
  device still refuses, the person is told to press the speaker button.
- **The speaker button** under a reply uses the same reader and voice (web; the desktop app uses the device's default).
  The web shows it under every reply, whatever the chat style says.
- **Mixed languages:** a device reads a reply piece by piece, a voice per script (Latin pieces in English). Nothing is
  switched by itself: when the chosen reader cannot read a script (no device voice; Sarvam outside India's languages),
  nothing is read and the person is told to choose Gemini. The speaker button's hover says who would read. Hearing:
  Sarvam uses `codemix`.
- **Who reads:** this device (default, free) or a `speech` model through `POST /v1/audio/speech`
  (`crates/gateway/src/speech.rs`, per character): `sarvam-bulbul-v3` (Indian languages and English; the language is
  taken from the script), `gemini-tts` (`gemini-3.8-flash-tts`, has Thai and Burmese) or Polly (English; shown only with
  its AWS keys). Prices are placeholders. The web fetches 500 characters at a time and plays them in order.
- **Spoken messages** (sent from the recording bar or by Auto send) carry a hidden note telling Tara the words were
  heard, show **Spoken** under them on the web, and leave the note out of chat titles. Words dictated, closed and then
  sent by hand count as typed. The CLI and desktop show the note as written.
- **Auto send** (off by default; Settings → Voice and a switch in the recording bar): sends about 2 s after the person
  stops speaking, once the words are written. Nothing to check first.
- **Languages:** Sarvam hears Indian languages and English. Muse lists 25 (Thai, not Burmese) and takes the chosen one
  as a hint (`languageBias`); the web does not offer Burmese for it. Use Gemini for Burmese; its accuracy there has not
  been measured here.
- **Gemini:** one model offered, `gemini-transcribe-35` (`gemini-3.5-transcribe`), the default. Tara Router is in the
  gateway but not offered in the app for now. A clip ends after about 1.4 s of quiet.
  It ignores prompts: the language goes as `audioTranscriptionConfig.languageCodes` on Gemini's own `generateContent`.
  With no language, short clips come out in random languages. The key's quota ran out (429) after heavy testing.
- **Adding a voice provider:** a `transcribe` route and price in `config/routes.json`; code only for a new request shape
  (`Api` in `config.rs`, one arm in `segment.rs`). The web lists every `transcribe` model by itself.
- **Web:** the mic button in the message box (`components/chat/voice-button.tsx`) reuses the Interpreter's listener
  (`lib/interpreter/listen.ts`: silence skipped, clips of 15 s at most); words arrive in the box and the person sends
  them. While recording the box is locked, and the bar has close (the words stay in the box to edit) and send
  (send them and keep listening; on a new chat the button is rebuilt and reopens the mic). Silence is not sent, so it
  costs nothing; the mic closes by itself five minutes after it was opened or last sent from. Model and language are in
  the sidebar's Settings → Voice (`components/settings/voice-section.tsx`, `lib/voice/client.ts`), kept in the browser. Sound is not stored.
- **Opening fast:** the bar shows as soon as the microphone hears. The speech model (6 MB the first time, then kept by the
  browser for a year and in memory for the visit) loads behind it, and up to 32 s of sound is held for it; after 10 s
  without it, or when the person sends or closes first, loudness decides instead. Pressing the button while it opens
  cancels. If the device takes the microphone (a call, another app) for 5 s, the bar closes and says so. A changed
  file in `public/ort`, `public/models` or the worklet needs its new hash in `FILES` (`listen.ts`; a test checks).
- **Setup:** `SARVAM_API_KEY` and `sarvam` in `PROVIDERS` (the production `PROVIDERS` secret too, or its models are
  hidden); Gemini uses `GEMINI_API_KEY`.
- **Gaps:** clip prices are placeholders; no language list from the gateway (the web keeps its own); no CLI or desktop
  screen; no rate limit of its own; the button has not been tried with a real microphone.

**Other Sarvam models:** `sarvam-bulbul-v4` (personas such as `shubh_enhi_ads`), chat `sarvam-105b` (`/v2/chat/completions`;
it thinks first, so a small token limit can leave no words). Prices of all new Sarvam entries are placeholders.
Sarvam's chat models read text only: the gateway swaps each picture for a note (`route::words_only`).
- **In a video:** Tara's voice saved as an MP3, with captions, is the Video app's `narrate` ([video.md](video.md)).
