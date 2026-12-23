# Chat style

What a person sees in a chat is one saved choice for every app (`docs/chat-style.md`). The settings are in
`packages/sdk/src/thread-style.json` (the core checks saves against it) and what a reply shows is decided by
`replyParts` in `@tara/sdk`: apps draw its answer and add no rules of their own. No style may hide words, artifacts,
questions, approvals or errors.
