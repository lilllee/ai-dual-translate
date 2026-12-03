# Changelog

Versions are bumped in `manifest.json` and `package.json` together (a test checks that they match).

## 0.2.0 — 2026-12-03

Made ready for other people to install.

- First run opens the settings page with a three-step guide.
- Settings page: add a server from presets (Ollama, LM Studio, vLLM, OpenAI API, OpenRouter); servers running on your computer are marked.
- "Test connection" now also checks that requests are accepted. Ollama serves the model list but refuses requests from extensions (HTTP 403) until `OLLAMA_ORIGINS` is set; this is reported with what to do.
- Error messages say what to do: wrong API key (401), wrong model name (404), server not running.
- Choose the language to translate into: Korean, English, Japanese, Chinese (Simplified / Traditional), Spanish, French, German. It starts as the browser's language.
- Interface in English and Korean, following the browser.
- The default server list is now Ollama and the ChatGPT proxy. Settings you already saved are kept.
- Reading panel: Japanese and Chinese answers wrap between characters.
- Fixed: "Test connection" counted one model too many when the hand-written model list was empty.
- Requires Chrome / Edge 116 or newer (stated in the manifest).
- MIT license.

## 0.1.0

- Translation under the original text, paragraph by paragraph, as you scroll.
- Pick the server and model from the popup.
- Reading panel: summary and analysis of the current page, with follow-up questions.
- Answers rendered with @pierre/words (tables, task lists, nested lists).
