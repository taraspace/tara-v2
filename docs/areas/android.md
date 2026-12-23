# Android (LinguaLocal)

`apps/android` is the LinguaLocal Android app (Kotlin, Jetpack Compose; live interpreter for Thai, English and Burmese),
copied in from `Documents/lingualocal` at `203ea2e`, **as it was**: it still talks to Firebase AI Logic (Gemini), not the
core, and runs Silero VAD, CAM++ speaker and language-ID ONNX models on the phone. It is not in the Bun or Cargo
workspaces and has no CI. `app/google-services.json` is never committed (add your own). Direction: move its Gemini calls
to Tara Gateway and its projects to a core crate; the core side now exists as the Interpreter app (see below), the app itself is not repointed yet and is a reference.
Gap: nothing here is built or run from this repo yet.
