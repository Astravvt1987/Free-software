# Worx Voice

A free voice assistant for Windows. Say its name (the default is "Jarvis") and talk to it. It answers out loud, opens apps and websites, keeps notes and to-dos, sets timers and reminders, and can find and read files in folders you choose. Electron, MIT licence.

**Speech to text** runs on your PC with Whisper (a small model, downloaded once, about 40 MB). Your voice is never sent anywhere. Only the words, as text, go to the "brain" you pick.

**The brain** is one of two, switchable in Settings:
- **Claude**: needs your own API key from the Anthropic console. The key is stored encrypted on your PC. There is a daily token limit (300,000 by default) so a bug or a long chat cannot run up a surprise bill. Use prepaid credit for an extra hard limit.
- **Ollama**: a local model on your own PC, free and fully offline once set up. Use a model that supports tools (for example `qwen2.5:7b` or `llama3.1`).

**What it can do**: answer questions and chat, tell the time, open installed apps, open websites and web searches, notes, to-dos, timers, reminders (spoken when due), search and read text/markdown/csv/json/docx files, open documents, and create new .txt/.md/.csv files. 

**Safety**: it only sees folders you add in Settings. It never opens programs or scripts, never overwrites a file, and asks you (by voice or button) before creating a file or deleting a note. Text from documents is treated as data, not instructions.

**Using it**: say "Jarvis, what time is it" or press Ctrl+Alt+J or the circle and just talk. After a reply it keeps listening for a few seconds, so you can carry on without the wake word. Press Escape or "Stop talking" to cut it off. You can also type. It stays in the tray when you close the window.

- Run from source: `npm install && npm start`
- Tests: `node test/unit.js` and, under Electron, `node_modules/.bin/electron test/driver.js test/s-basic.js`
- Build the Windows installer (on Windows): `npm install && npm run dist`
- Releases are built by `.github/workflows/voice-release.yml` when Worx Voice's files change on `main`. The version comes from `voice/package.json`.

Not included yet: interrupting it by voice while it is speaking, controlling music or volume, calendar and email access, other languages, and a custom neural voice (it uses the voices installed in Windows).

## Licences

Worx Voice is MIT licensed. It uses Whisper (MIT, by OpenAI) through transformers.js (Apache 2.0) and ONNX Runtime (MIT). Windows may show "Windows protected your PC" because the installer isn't code-signed. Choose More info, then Run anyway.
