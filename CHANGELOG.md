# Changelog

Versions are bumped in `manifest.json` and `package.json` together (a test checks that they match).

## 0.29.0 — 2026-12-31

- **Insights are compared with what you read before.** When a notes folder is set up, related notes are looked up as soon as the insights are ready, and the panel shows which earlier article makes the same point, a different one, or adds something. Nothing is shown when no article really connects. The result is saved under `## Related`. This sends the insights of up to eight related notes (not your own lines) to the analysis model; it is on by default and can be turned off under **Save to Obsidian** in the settings.
- **Insights say more.** Each one now gives the ground and what follows from it, instead of repeating its bold claim in other words.
- **Better quotes.** The sentences worth quoting have to make sense on their own; introductions, instructions and repetitions of the title are left out.
- Related notes that you turned into ordinary Markdown links are recognized when the page is saved again, instead of being kept as a duplicate.

## 0.28.2 — 2026-12-23

- Fewer repeated requests: when a model puts the paragraph separator at the end of a line instead of on its own line, the reply is now used as it is instead of asking for each paragraph again.

## 0.28.1 — 2026-12-23

- Fixed: a paragraph whose translation you removed while it was still loading came back when the answer arrived.

## 0.28.0 — 2026-12-23

- **Glossary.** Decide in the settings how certain terms are written (`term = translation`, or a term on its own to leave it untranslated). Used for translations, summaries and answers. Only terms that appear in the text are sent, and after a change only the paragraphs that contain them are translated again.

## 0.27.0 — 2026-12-23

- **Translate one paragraph.** Right-click on a paragraph → **Translate this paragraph**, without turning translation on for the tab. The same menu item removes the translation again.

## 0.26.0 — 2026-12-23

- **Always translate a site.** Tick **Always translate …** in the popup and pages on that site are translated as soon as they open. The list can be edited in the settings and is empty at first. Turning translation off in a tab keeps it off while the tab stays on that site.

## 0.25.0 — 2026-12-23

- **Web articles can be read in the browser's side panel.** Choose it under **Reading panel** in the settings; the default is still a panel on the page. The side panel keeps the answer when the tab moves to another page and offers to read the new one.

## 0.24.0 — 2026-12-23

- **Foreign words that slip into an answer are repaired.** Small models sometimes drop a Chinese or Vietnamese word into a Korean summary. After an answer arrives, pieces with letters that belong neither to the target language nor to the article are rewritten by one short extra request. Quotes and code are left alone.

## 0.23.0 — 2026-12-23

- **Read again later**: a checkbox above the save button adds a `later: true` property to the note. In Obsidian, search for `[later:true]` to list them. Saving again keeps whatever value the note has.

## 0.22.0 — 2026-12-23

- **Requests at once now covers all tabs.** Each page used to count only its own, so three translated tabs could send three times the number you set. When there is room, the tab you are looking at goes first.
- **Paragraphs on screen are translated first**, even after scrolling past many others.

## 0.21.1 — 2026-12-23

- Fixed an extra blank line between the insights and the summary in a saved note.

## 0.21.0 — 2026-12-23

- **From a quote to its place in the article**: under each quote in the insights, "Find it on the page" scrolls to the sentence and selects it. In the note it is a link that opens the article at that place (not for PDFs). Quotes from an original read together with a link post open the original.

## 0.20.0 — 2026-12-23

- **The panel says when you already saved an article**, with the date. It also recognizes the original of a link post you saved, and the other way round. For this, opening the panel reads the front matter of the notes in your subfolder; nothing of it is sent anywhere.

## 0.19.0 — 2026-12-23

- **Questions and answers can go into the note.** A checkbox appears once you have asked something about the page: on in the Ask tab, off in the others. Each save adds the new ones after the old. The Ask tab can also save them on their own, without a summary.

## 0.18.0 — 2026-12-23

- **Save from any tab**: a summary or an analysis can be saved to Obsidian too, not only the insights. Every answer made for the page goes into the note (insights, summary, analysis). Saving again replaces only the kinds you made this time, and a section of your own is kept even if it has the same name as one of ours.

## 0.17.1 — 2026-12-23

- **The title of a link post no longer ends with the site's name** ("… | Board"). It is taken from the link to the original, in the panel, the file name and the note.

## 0.17.0 — 2026-12-23

- **Read the original too**: on a link post, one button reads the original article as well and makes the summary again from both. The original opens in a background tab for a moment and is closed. Quotes are checked against both texts, and the saved note keeps both.

## 0.16.0 — 2026-12-23

- **Ask your saved notes**: the Ask tab can answer from the notes in your Obsidian subfolder instead of the current page, and links the articles it used. Also in the popup. It sends your own lines, the insights and the sections you added, not the article text, and only when you ask.

## 0.15.0 — 2026-12-23

- **Notes record the full title, author and publication date** (`title`, `author`, `published`). The title was only in the file name, cut at 80 characters. Author and date are written only when the page states them.

## 0.14.0 — 2026-12-23

- **Original article of a link post**: on sites that post a link and discuss it (Hacker News, GeekNews), the page behind the title is shown as a link in the panel and saved in the note's `source` property.
- When a note is overwritten, a `source` you edited by hand is kept.

## 0.13.0 — 2026-12-23

- **Ask tab**: ask about the page without making a summary first.
- **Ask about the selection**: select text → right-click → ask. The selected part goes with the question; leave the question empty to have it explained.
- **Fixed**: stopping a follow-up question before the answer began left a question that could not be followed up. The question now goes back to the box.

## 0.12.0 — 2026-12-23

- **Read a link**: right-click a link → summary, analysis or insights of the linked page. It opens in a new tab next to the current one, so pages that need a login or fill in their text with scripts work too. Before, the menu on a link worked on the page you were already on.

## 0.11.0 — 2026-12-23

- **See what was read**: the line with the article length at the top of the panel opens the exact text that was sent to the model.

## 0.10.0 — 2026-12-23

- **Comments are left out on discussion sites**: a comment section is recognized by its heading ("댓글과 토론", "12 Comments", "Hacker News 의견들") or by the name of its box, even when it is longer than the article. Before, such comments were summarized together with the article and saved in the note. When the post itself is shorter than 200 characters, the discussion is the content and is read.

## 0.9.4 — 2026-12-23

- **The same article with tracking tags in its address is the same article**: `utm_…`, `fbclid`, `gclid` and similar, and `ref=` followed by a site name, are ignored when checking whether an article was already saved. Everything else in the address (`topic?id=…`, `ref=main`) still counts. The note keeps the address you saved from.

## 0.9.3 — 2026-12-23

- **Related notes are stricter**: when two notes share only one tag, they are linked only if that tag is rare in the folder (on one other note, or on 4% of them at most). Broad tags such as `AI-Safety` or `AI-Agents` alone no longer connect articles that have little to do with each other. Notes already written are not changed.

## 0.9.2 — 2026-12-23

- **Overwriting a note keeps what is yours**: the date it was first saved, tags and other properties, **My note**, sections you made (`#` or `##`), lines you added under **Related**, and what you wrote after the article. A memo typed in the panel is added below the one already there. Before, the whole file was written anew.
- Edits inside the generated sections or the article text stay when the new content is the same, and are replaced when it changed. The overwrite question says so. If the end of the article itself changed, its old ending may stay behind the new text: it cannot be told apart from something you wrote.
- If the note cannot be read, it is not overwritten. If no keywords come back, the tags already there stay.

## 0.9.1 — 2026-12-23

- **Fixed**: on pages where the comments are much longer than the article (link boards such as GeekNews), only the comments were read and the article itself was dropped. Text left between the title and the chosen block is now kept, in front of it. The same rule brings back an opening paragraph that sits outside the main block on some sites.

## 0.9.0 — 2026-12-09

- Summarize or analyze a text PDF alongside its original tab. PDF.js extracts text on the device and the existing analysis model receives the text. The reader shows the page range and flags truncation or pages without extractable text.
- The popup recognizes the current PDF tab, including local files with file access enabled and temporary blob URLs. Press **Alt+S** for a summary or choose **Analyze this PDF**. Web PDF requests can use existing sign-in cookies. Image-only scans require OCR and password-protected documents require an unlocked copy.

## 0.8.0 — 2026-12-09

A tidier popup, settings page and reading panel. Nothing changes in how translation or reading works.

- **Popup**: the things to do on this tab (translate, summarize, analyze, insights) are one row each, with the keyboard shortcut at the end of the row. The shortcut is read from the browser, so it stays right after you change it on the extension shortcuts page; the fixed "Alt+A translate · Alt+S summarize" line is gone. **Translation** and **Analysis** are two tabs on top of the model list. While translation is on, the button shows a green dot. The popup is 320px wide (was 300px), and **Server settings** moved next to **Model**.
- **Settings**: each group (language, model servers, Save to Obsidian) has its name and description on the left and its fields on the right; on a narrow window they stack. **Test connection**, its result and **Remove** sit in a strip under each server. Nothing overflows down to a 240px-wide window.
- **Reading panel**: the first sentence of an answer (one-line summary, main claim, in one line) is set a size larger and section headings are small labels, so the point is what you see first. The question box and **Ask** share one border. Summary / Analysis / Insights can be walked with the arrow keys (Home / End jump to the ends); Enter or Space picks the focused tab, so passing over a tab does not send a request. A long model name shows in full on hover.
- **Fixed**: picking a model and turning translation on right away could leave the popup button reading "Translate this tab" although translation was on. Requests from the popup are now handled in order.
- **Fixed**: in a window narrower than 420px the left edge of the reading panel was cut off by the width of the page's scrollbar.

## 0.7.0 — 2026-12-08

One model for translating, another for reading.

- The popup now has two picks under **Model**: **Translation** (paragraph translation) and **Analysis** (summary, analysis, insights, follow-up questions, and the keywords asked when saving a note). Press a row, then pick a model from the list below. The popup opens with **Translation** pressed, so picking from the list right away works as before.
- After updating, both are the model you had picked. Changing one does not change the other. When no model has been picked yet, the first pick sets both.
- Requests at once (per server) follows the translation model's server. A tab paused after a server error resumes only when the translation model changes.
- **Test connection** tries the translation model picked on that server, or the analysis model if only that one is picked there.

## 0.6.0 — 2026-12-04

Insights that are insights, and quotes checked against the article.

- **Insights are picked differently.** The answer used to read like a second summary. It now looks for what is not obvious, what goes against a common assumption, why something works or fails, and what you can carry over to your own work. There are three or four bullets, the most important first, and each starts with the point itself in bold, written as a claim rather than a topic ("Attention is the bottleneck", not "Bottleneck"). The one-line section states the point instead of describing the article.
- **Nothing added.** The instructions now say that every number and name must be in the text as the text gives it, that a "maybe" stays a maybe, and that no verdict is added. In an opinion piece the reasoning is reported as the author's. This came from testing with a small local model, which changed figures and added conclusions when asked for strong claims.
- **Worth quoting** (Korean: 기억할 문장): a new last section with one or two sentences copied from the article, and a translation under each when the sentence is not in your language. The extension checks every quote against the article text and removes those that are not there word for word, so a sentence the model made up or reworded is not saved as the author's. Quotation marks, punctuation and spacing may differ; the words may not. If no quote survives, the section is left out. The check runs when the answer has finished, so a quote shown while the answer is being written can disappear.
- A saved note keeps the quotes as a blockquote under `## Worth quoting`. Notes saved earlier are not changed.

Tested by running both configured models on ten public articles of different kinds (opinion, tutorial, reference, long essay, discussion thread, encyclopedia entry) and reading the answers.

## 0.5.0 — 2026-12-04

Notes that link to what you read before, and a line of your own.

- **Related notes**: when you save, earlier notes in the folder that share tags with this one are linked from the new note (`## Related`, up to three `[[links]]`), so articles connect to each other in Obsidian's graph and backlinks, not only through tags. The panel lists them after saving; a title opens that article's original page. No extra model call: they are picked from the tags already read from the folder — most shared tags first, then rarer tags, then newer notes.
- **A line of your own**: a box above **Save to Obsidian**. What you type goes to the top of the note (`## My note`) and into **Copy to share**. It is cleaned like the rest of the note, so links and tags typed there are written as plain text.
- The **To try** section of an insights answer is gone. It was filled in for every article whether or not the text offered anything to try. Something to try now appears as one of the insight bullets, and only when the text itself names it. Notes saved earlier keep the section.

## 0.4.1 — 2026-12-04

- The **Takeaways** tab is now called **Insights** (Korean: 인사이트), in the panel, the popup, the right-click menu and the shortcut list.
- The middle heading of the answer, and of a saved note, changes with it. Notes saved earlier keep their old heading and are still read.

## 0.4.0 — 2026-12-04

Takeaways, and saving what you read to Obsidian.

- New panel tab **Takeaways**: one line, what to take away, things to try. Opens from the popup, the right-click menu, or a shortcut you set (no default key).
- **Save to Obsidian**: writes a note (address, tags, takeaways, original text) into a subfolder of the vault folder you choose in settings. Nothing is written unless you press it.
- Keywords are picked when saving and written to the note's `tags` property, reusing the tags already in that folder so notes link up (tag pane, search, and the graph view with **Tags** turned on).
- Saving the same article again asks before overwriting. A new note never takes the name of a file that is already there.
- Text going into a note is cleaned so that opening it in Obsidian does not load or run anything: images, embeds, HTML, non-`http(s)` links, code-block language tags, Templater and Dataview markers. `#tags` and to-do boxes in the article stay plain text.
- **Copy to share**: title, the one line, and the address, for pasting into a chat.
- Settings page: folder, access and subfolder name. Access that survives a restart needs Chrome / Edge 122.
- Fixed: an API key written to `config.local.json` after settings had been saved once was ignored, and the server answered HTTP 401. A saved server with an empty key now uses the key of the same server (same id and address) from the file.

## 0.3.0 — 2026-12-03

Faster and less repeated work for translation and summaries.

- Translations are remembered until the browser closes: reloading a page or opening it again does not ask the model again. Popup → "Translate again" forgets them and translates the tab from scratch. Kept in memory only (`chrome.storage.session`), never written to disk.
- The first summary or analysis of an article is remembered the same way. "Regenerate" asks again.
- Paragraphs already in the language you translate into are skipped for English, Spanish, French and German too (browser language detection; only when it is sure).
- The page title is sent with the paragraphs as context, so short or ambiguous lines are translated to fit the page.
- "Test connection" now translates one short sentence, shows how long it took, and says when the model is thinking before it answers (with a button that adds the vLLM / Qwen setting to turn that off).
- New server setting "Requests at once" (1–8, default 2). The vLLM preset starts at 4.
- HTTP 429: the server's `Retry-After` / `retry-after-ms` is honored (up to 10 seconds); a longer wait is reported with the number of seconds.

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
