# ai-dual-translate

[한국어](README.ko.md)

A Chrome / Edge extension. It puts the translation on a new line under the original text, summarizes the page you are reading, and saves what you took from it to Obsidian.
The model is yours: Ollama, LM Studio, vLLM, or any OpenAI-compatible API. You need one of those — the extension does not come with a model.

> This is a personal project. I build it for my own use and fix what bothers me while using it.
> You are welcome to use it or fork it, but issues and pull requests may go unanswered.

![Translation shown under each paragraph](docs/images/translate.png)

![Summary panel next to the article](docs/images/summary.png)

## Install

```
git clone https://github.com/lilllee/ai-dual-translate.git
```

No git? **Code → Download ZIP** on GitHub, then unzip.

`chrome://extensions` (Edge: `edge://extensions`) → turn on Developer mode → **Load unpacked** → pick the folder.

The settings page opens. Add your model server, press **Test connection**, then **Save**.
**Test connection** sends one short sentence to the model and shows how long the reply took. If the model spends time thinking before it answers, it says so and offers the setting that turns thinking off.

To update: `git pull`, then press the reload button on the extensions page. There is no auto-update.

## Use

1. Click the icon → pick a model (translation and analysis can use different models: see "Translation model and analysis model" below)
2. **Translate this tab** (or `Alt+A`)

Only paragraphs on screen are translated. It continues as you scroll. Menus, buttons and code are left alone. Paragraphs already in your language are skipped.

Translations are remembered until you close the browser, so reloading a page or opening it again does not ask the model again. For a fresh translation: icon → **Translate again**.

For a single paragraph, right-click on it → **Translate this paragraph**; translation for the tab stays off. Do it again on the same paragraph to remove the translation.

For terms that keep coming out differently, fill in the **Glossary** in the settings, one per line: `term = translation`. A term on its own, like `Kubernetes`, is left untranslated. Only terms that appear in the text are sent to the model, for translations as well as summaries and answers. After a change, only paragraphs that contain the term are translated again.

For a site you read often, tick **Always translate …** in the popup and its pages are translated as soon as they open. The list can also be edited in the settings. If you turn translation off in a tab, it stays off while that tab is on the site.

## PDF summary and analysis

Press **Alt+S** on the PDF you are viewing for a summary, or choose **Summarize this PDF** or **Analyze this PDF** from the extension popup. The result opens beside the document, or in a separate tab if the browser cannot open the side panel. PDF.js reads the file locally and sends the title and extracted text to your selected analysis model.

For local PDF tabs, turn on **Allow access to file URLs** once in the extension details. The reader also reads temporary PDFs (`blob:`) directly from their tab and uses existing sign-in cookies when requesting web PDFs. The reader shows the page range and character count. Image-only scans need OCR first, and password-protected files need an unlocked copy. Text in tables and multi-column layouts follows the order stored in the PDF.

## Summary · analysis

Instead of copying the URL into a chatbot:

- `Alt+S` → summary
- icon → **Summarize this page** / **Analyze this page** / **Insights from this page**
- right-click the page → the same three
- select some text, right-click it → **Ask about the selection** (leave the question empty for an explanation)
- right-click a link → the same three for the linked page, opened in a new tab next to this one

A panel opens on the right. The text it read can be opened at the top of the panel. Only the article text is sent (no menus, sidebars or comments; articles inside an iframe work too). When a post is only a line or two and the replies are the content, the replies are read instead. The answer appears as it is written.
You can ask follow-up questions in the panel, or go straight to the **Ask** tab without a summary. `Esc` closes it.
If you would rather not have the panel cover the article, choose **In the browser's side panel** under **Reading panel** in the settings. It opens beside the page and keeps the answer when the tab moves on (**Read this page** reads the new one). If the browser refuses to open the side panel, the panel opens on the page.
The first summary or analysis of an article is remembered the same way. **Regenerate** asks the model again.
Summaries, analysis and insights are written by the **Analysis** model picked in the popup (it can differ from the translation model: see "Translation model and analysis model" below). Its name is shown at the top of the panel.

**Insights** pulls out what you would want to remember later: one line, three or four insights, and a sentence worth quoting. It is not a summary: instead of shortening what the text says, it picks what is not obvious, what goes against a common assumption, and what you can carry over to your own work, and the bold start of each bullet is a claim rather than a topic ("Attention is the bottleneck", not "Bottleneck"). The ground for it and what follows from it come after. The model decides for itself whether the text is technical or an opinion piece and picks accordingly.
**Worth quoting** is one or two sentences copied from the text as written, with a translation underneath. **Find it on the page** scrolls to the sentence and selects it. The note gets a link that opens the article at that place (not for PDFs). The extension checks each one against the article and removes any that is not there word for word (made up or reworded by the model), in the panel and in the note. A quote can therefore disappear once the answer has finished.
When a word of some other language slips into an answer (a Chinese word in a Korean summary, say), only that piece is sent back to the model once to be rewritten. Words that are in the article, quotes and code are left alone. Stray English words are not detected.
**Copy to share**, under the answer, puts three lines on the clipboard — title, the one line, address — to paste into a chat. If you wrote a note of your own, it goes on the line after the title.

If a shortcut does nothing, set it at `chrome://extensions/shortcuts`. Insights has no default shortcut.

## Save to Obsidian

So that an article you read leaves something on your side. **Save to Obsidian**, under a summary, an analysis or the insights, writes one note into your vault. Every answer made for the page goes in (insights, summary, analysis, in that order). Saving the page again keeps the kinds you did not make this time.

```
---
title: "The full title of the article"
url: "https://example.com/post"
author: "Dana Park"
published: 2026-11-30
saved: 2026-12-04
tags:
  - LLM
  - AI-safety
---
## My note
(only if you wrote one)
## In one line
…
## Insights
…
## Worth quoting
> A sentence copied from the article
>
> (its translation)
>
> [Find it on the page](https://example.com/post#:~:text=…)
## Questions and answers
(only if you chose to save them)
## Related
- [[2026-11-20 Something you read before]] (LLM)
  - **Different point**: the earlier article says …, while this one says ….
## Original
(the article text, not translated)
```

Once, at the start:

1. Settings → **Save to Obsidian** → **Choose folder**, and pick your vault folder. That grant lasts only while the settings tab stays open.
2. After restarting the browser, press **Allow access** in settings and choose "Allow on every visit". It does not ask again after that.

- It writes only inside one subfolder of the folder you chose (`Reading` by default; change it in settings). Other notes are neither read nor changed.
- Keywords are asked from the model when you save and written to the note's `tags` property. The model is told to reuse the tags already in that folder first, so notes end up linked. They work in the tag pane and search right away; in the graph view, turn on **Tags** in the filters to see them as nodes.
- For a link post (Hacker News, GeekNews and the like), the address of the **original article** behind the title is written to the `source` property. The panel shows that link too, and **Read the original too** reads that article as well: it opens in a background tab for a moment, then closes, and the summary, the quotes and the saved text cover both.
- `author` and `published` are written only when the page states them.
- Tags cannot contain spaces, so `AI safety` is written `AI-safety` (`C++` becomes `Cpp`, `C#` becomes `Csharp`).
- **Related notes**: up to three notes in that folder that share tags with this one are written under `## Related` as `[[links]]`, so articles connect directly in Obsidian's graph and backlinks. The panel lists them after saving, and a title opens that article's original page in a new tab. They are picked by most shared tags, then rarer tags, then newer notes, without another model call. A single shared tag links two notes only when that tag is rare in the folder.
- **Compared with what you read before**: once a folder is set up, related notes are looked up when the insights are ready, and the panel shows under them which earlier article makes the same point, a different one, or fills a gap. Nothing is shown when no article really connects. Saving writes it under `## Related`. It takes two more short requests and can be turned off under **Save to Obsidian** in the settings.
- **Ask your saved notes**: icon → **Ask your saved notes**, or the panel's **Ask** tab → **Notes you saved**. It reads your own lines, the insights and the sections you added from the notes in the subfolder (not the article text), answers, and links the articles it used. With a very large number of notes it reads the most recent ones that fit and says how many. The answer is not saved.
- **A line of your own**: type in the box above the buttons and it goes to the top of the note (`## My note`). It is optional. It is cleaned like the rest (see below), so links and tags typed there stay plain text.
- **Save the questions and answers too**: once you have asked something about the page, a checkbox appears above the buttons. With it on, the questions and answers go under `## Questions and answers`, and each later save adds the new ones at the end. It is on in the Ask tab and off in the others. From the Ask tab you can save just those, without a summary.
- **If you saved the article before**, the panel shows the date at the top. It also tells you when you saved the original and are now looking at a post that links to it, or the other way round.
- With **Read again later** checked, the note gets a `later: true` property. Search for `[later:true]` in Obsidian to list them, and switch it off in the note when you are done. Saving again does not switch it back on.
- Saving the same article again asks before overwriting. Tracking tags in the address (`utm_…`, `fbclid` and the like) do not make it a different article. Overwriting keeps the first saved date, your tags and properties, **My note**, the questions and answers, sections you made (`#` or `##`) and what you wrote after the article. Edits inside the generated sections or the article text are replaced when those change.
- Text that goes into a note is cleaned: images, embeds, HTML and links that are not `http(s)` are made to show as plain text (a `\` is put in front), and code blocks lose their language tag. Opening a note should not load or run anything.
- `#tags` and `- [ ]` inside the article are kept as plain text too, so someone else's tags and to-dos do not end up in your lists.

## Model server

Anything that speaks OpenAI's `/v1/chat/completions`.

Icon → **Server settings** → **Add a server**: Ollama, LM Studio, vLLM, OpenAI API, OpenRouter, or type an address. Servers running on your computer are marked.
The address and API key stay in this browser.

**Requests at once** (per server, 1–8, default 2): how many translation requests are sent together. A server that handles several requests at the same time (vLLM) is faster at 4. A server that handles one at a time gains nothing above 2. The number covers all tabs together. The tab you are looking at and the paragraphs on screen go first. Summaries and questions are not counted.

If the server answers HTTP 429 with a `Retry-After` header, the extension waits that long and tries once more (up to 10 seconds; longer waits are reported instead).

### Translation model and analysis model

Pick them separately with the two tabs under **Model** in the popup. **Translation** is used for paragraph translation; **Analysis** for summary, analysis, insights, follow-up questions, and note keywords.
Press a tab, then pick a model from the list below it. The popup opens with Translation pressed. Each action in the popup shows its keyboard shortcut at the end of the row, if one is set.

They start out the same. Pick them separately to translate with a fast model and read with a larger one.
Requests at once follows the translation model's server. A translation paused after a server error resumes only when the translation model changes.

### Ollama

Ollama refuses requests from browser extensions unless you allow them. The model list loads, but translation fails with HTTP 403.
Set `OLLAMA_ORIGINS` and restart Ollama:

```
# Windows (PowerShell), then quit Ollama from the tray and start it again
setx OLLAMA_ORIGINS "chrome-extension://*"

# macOS, then restart the Ollama app
launchctl setenv OLLAMA_ORIGINS "chrome-extension://*"

# Linux (systemd): systemctl edit ollama, add the line below under [Service], then systemctl restart ollama
Environment="OLLAMA_ORIGINS=chrome-extension://*"

# or just for one run
OLLAMA_ORIGINS="chrome-extension://*" ollama serve
```

`chrome-extension://*` lets every extension you have installed talk to Ollama. To allow only this one, use its ID from the extensions page: `chrome-extension://<id>`.

Long articles need a large context window. If summaries ignore the end of a page, raise `OLLAMA_CONTEXT_LENGTH`.

Checked with Ollama 0.40.19 on Windows (the one-run form).

### ChatGPT subscription

Through a local proxy ([CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)). Instructions are in Korean: [docs/PROXY.md](docs/PROXY.md), or hand [docs/AGENT_SETUP.md](docs/AGENT_SETUP.md) to a coding agent.
This is an unofficial route and may be against the service's terms. Use it at your own risk.

### Your own defaults

Copy `config.local.example.json` to `config.local.json` and edit it. It replaces the default server list and is ignored by git.

## Language

The interface is English or Korean, following the browser.
The language to translate into is set on the settings page: Korean, English, Japanese, Chinese (Simplified / Traditional), Spanish, French, German. It starts as your browser's language.

Most testing has been English → Korean. Other languages use the same prompts and have had little testing.

## Privacy

- Page text goes to the server you configured, and nowhere else. There is no telemetry and no server of ours.
- Server addresses and API keys are stored in this browser only (`chrome.storage.local`).
- Translations and the first summary / analysis of an article are kept in the browser's memory (`chrome.storage.session`) so the same text is not sent twice. They are not written to disk and are gone when the browser closes.
- One thing is written to disk: when you have chosen a folder and press **Save to Obsidian**, a note (address, keywords, insights, original text) is written into that folder's subfolder. Nothing is written unless you press it.
- To pick keywords when saving, the article title, the insights and the keyword names already in that folder are sent to the server you configured.
- Once a folder is chosen, opening the panel reads the front matter (address and date) of the notes in that subfolder to see whether you saved this article before. Nothing of this is sent anywhere.
- Once a folder is chosen, making insights also sends the article title, the insights, the keyword names already in that folder, and the titles and insights (or summaries) of up to eight related notes to the analysis model's server, to compare them. Your own lines and the sections you added are not sent. Turn it off in the settings and nothing of this is sent. The result is drawn where the page you are reading cannot see it.
- When you ask your saved notes, your own lines, the insights and the sections you added from the notes in that folder are sent to the analysis model's server. They are not sent otherwise.
- If the translation model and the analysis model are on different servers, paragraphs go to the translation model's server, and the article text for summaries, analysis and insights, as well as the keyword request, go to the analysis model's server.
- The page title is sent along with the paragraphs, as context for the translation.
- It asks for access to all sites because it has to read and write on whatever page you translate or summarize. Nothing about a page is read or sent until you turn it on there (sites you marked **Always translate** turn on when they open; there are none at first).

## Limits

- Web page features support Chrome / Edge 116 and newer. PDF reading was tested on Chrome and Edge 158. The upstream PDF.js legacy build lists support for Chrome 125 and newer. [PDF.js browser support](https://github.com/mozilla/pdf.js/wiki/Frequently-Asked-Questions#which-browsersenvironments-are-supported)
- Page reading is unavailable on `chrome://` pages and the extension store. PDFs support reading and analysis. Inline paragraph translation is available on web pages.
- The article finder is rule-based. On list pages and portals it can pick the wrong block.
- Very long articles are cut at 120,000 characters (`reader.maxChars` in `lib/config.js`).
- The panel covers 420px of the page (the settings can move it to the side panel). For a link opened from the context menu, the browser may refuse the side panel because it had to wait for the new tab; the panel then opens on the page.
- Folder access that survives a browser restart needs Chrome / Edge 122. Below that, saving works only while the settings tab is open.
- Code blocks in a note have no language tag (no syntax highlighting). A code block that was inside a list is moved out of it.
- In Obsidian's editing view a note shows backslashes such as `\<`, `\$`, `\#`. They do not show in reading view.
- Dataview's `key:: value` notation is not blocked. If an article has such a line, it is read as a field of that note.
- With Obsidian running, writing a brand-new note sometimes fails; it waits briefly and writes again. If it still fails it says so and leaves no empty file behind.
- When translating into a Latin-script language (English, Spanish, …), the browser's language detection decides whether a paragraph is already in that language. Short lines it is not sure about are still sent; they are dropped when the model returns them unchanged.

## Layout

```
manifest.json
background.js        sends requests, turns tabs on and off
content/content.js   finds paragraphs, attaches translations
content/rules.js     what to translate
content/rich.js      keeps links and emphasis
content/article.js   extracts the article (summary · analysis)
content/panel.js     the reading panel
content/notes.js     builds the note text (file name, cleaning, keywords)
content/i18n.js      interface text (en, ko)
lib/ai-client.js     chat/completions
lib/prompts.js       prompts
lib/cache.js         remembers translations and answers until the browser closes
lib/render.js        answer (Markdown) → HTML
lib/settings.js      servers, translation and analysis models, language, sites to always translate
lib/glossary.js      the glossary
lib/cache.js         remembers translations and first answers until the browser closes
lib/limiter.js       keeps to the number of simultaneous requests per server
lib/stray.js         repairs foreign words that slip into an answer
lib/vault.js         reads and writes notes in the chosen folder
popup/  options/     screens
pdf/                 PDF reading screen and page text extraction
side/                reads web articles in the side panel
vendor/words/        @pierre/words core (Markdown renderer, WASM)
_locales/            name and description for the browser
```

No build step, no npm dependencies.

## Tests

```
npm test               # unit. needs only node 22+
npm run test:e2e:setup # real browser, fake model: first run, settings page, languages
npm run test:e2e:pdf   # signed-in, local and blob PDF tabs, Korean text and empty pages
npm run test:e2e:site  # real browser, fake model: always translate a site, translate one paragraph, glossary
npm run test:e2e:side  # real browser, fake model: reading in the side panel
npm run test:e2e:notes # real browser, fake model: insights, saving to Obsidian (writes to a virtual folder)
npm run test:e2e       # real browser + real model. needs config.local.json
npm run test:e2e:long  # a model that answers late (about a minute)
```

## License

MIT. The libraries in `vendor/words/` and `vendor/pdfjs/` use Apache-2.0. Additional licenses for PDF fonts and CMaps accompany those resources.
