// 사용자가 고른 폴더(Obsidian vault)에 노트를 쓴다.
// 폴더 핸들은 IndexedDB 에 둔다: chrome.storage 에는 핸들을 넣을 수 없고, IndexedDB 는 설정 화면과 service worker 가 함께 쓴다.
// 읽고 쓰는 함수는 폴더 핸들을 인자로 받는다 (테스트는 가짜 폴더를 넘긴다: tests/fake-dir.js).
import "../content/notes.js"; // 노트의 글 만들기

const { noteFileName, uniqueName, buildNote, readNoteHead, digestNote, savedBefore, noteKey, rankKeywords, parseKeywords, relatedNotes, linkedFirst, parseLinks, localDate } = globalThis.__dualtrNotes;

const DB_NAME = "dualtr";
const STORE = "handles";
const KEY = "vault";
const HEAD_BYTES = 4096; // 주소와 키워드(태그)는 노트 맨 앞의 머리말에 있다: 앞부분만 읽는다
const KEYWORDS_TO_MODEL = 200;
const COMPARE_MAX = 8; // 새 글과 비교하려고 모델에게 보이는 노트 수
const GIST_CHARS = 1500; // 그 노트 하나에서 보이는 글자 수

// ---------- 폴더 핸들 보관 ----------

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore(mode, run) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export async function getVaultHandle() {
  return (await withStore("readonly", (store) => store.get(KEY))) ?? null;
}

export async function setVaultHandle(handle) {
  await withStore("readwrite", (store) => store.put(handle, KEY));
}

export async function clearVaultHandle() {
  await withStore("readwrite", (store) => store.delete(KEY));
}

// "granted" | "prompt" | "denied". 브라우저는 "이번만"과 "방문할 때마다"를 구분해 알려 주지 않는다.
export async function permissionOf(handle) {
  try {
    return await handle.queryPermission({ mode: "readwrite" });
  } catch {
    return "prompt";
  }
}

// ---------- 폴더 읽기 ----------

// 폴더에 있는 모든 이름 (파일이든 폴더든).
async function namesIn(dir) {
  const names = [];
  for await (const [name] of dir.entries()) names.push(name);
  return names;
}

// 확장이 만든 노트들: [{ name, url, keywords }]. 머리말이 없거나 형식이 다른 파일은 우리 것이 아니다.
export async function scanNotes(dir) {
  const notes = [];
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind !== "file" || !/\.md$/i.test(name)) continue;
    try {
      const file = await handle.getFile();
      const head = readNoteHead(await file.slice(0, HEAD_BYTES).text());
      if (head) notes.push({ name, ...head });
    } catch {
      // 읽지 못하는 파일은 건너뛴다 (다른 프로그램이 잡고 있는 파일 등)
    }
  }
  return notes;
}

// 지금 보는 글을 남긴 적이 있는지 (content/notes.js 의 savedBefore). 머리말만 읽는다. 폴더에 닿지 못하면 null: 알려 주려는 것일 뿐이다.
export async function findSaved({ root, folder, url, source }) {
  const notes = [];
  try {
    for await (const [name, handle] of (await root.getDirectoryHandle(folder)).entries()) {
      if (handle.kind !== "file" || !/\.md$/i.test(name)) continue;
      const head = await handle.getFile().then((file) => file.slice(0, HEAD_BYTES).text(), () => "");
      const note = digestNote(name, head);
      if (note) notes.push(note);
    }
  } catch {
    return null;
  }
  return savedBefore(notes, { url, source });
}

/**
 * 새 글을 전에 남긴 글과 견준다: 폴더 훑기 → 키워드 묻기 → 태그가 겹치는 노트를 골라 → 어떻게 이어지는지 묻기.
 *   askKeywords(existing): saveArticleNote 와 같다
 *   askLinks(notes): 노트들 [{ title, text }] 을 보이고 답(글)을 받는다. 노트에서는 글이 말한 것(한 줄, 인사이트)만 보낸다.
 * 돌려주는 것: { keywords, links: [{ file, title, date, url, kind, why }] }. 남길 때 그대로 돌려받아 다시 묻지 않는다.
 * 남긴 글이 없거나 키워드를 못 받으면 null. 비교는 덤이다: 실패해도 알리지 않는다.
 */
export async function findLinks({ root, folder, url, source, askKeywords, askLinks }) {
  try {
    const dir = await root.getDirectoryHandle(folder);
    const notes = await scanNotes(dir);
    if (notes.length === 0) return null;
    const existing = rankKeywords(notes.map((note) => note.keywords), KEYWORDS_TO_MODEL);
    const keywords = parseKeywords(await askKeywords(existing), existing);
    if (keywords.length === 0) return null;

    const chosen = [];
    for (const { file } of relatedNotes(notes, keywords, { url, max: Infinity, loose: true })) {
      if (chosen.length === COMPARE_MAX) break;
      const note = digestNote(file, await readText(dir, file).catch(() => ""));
      // 이 글을 소개한 글이나 이 글의 원래 글은 같은 이야기다: 견줄 것이 없다.
      if (note?.gist && !savedBefore([note], { url, source })) chosen.push(note);
    }
    const answer = chosen.length > 0 ? await askLinks(chosen.map(({ title, gist }) => ({ title, text: gist.slice(0, GIST_CHARS) }))).catch(() => "") : "";
    const links = parseLinks(answer, chosen.map(({ title }) => title)).map(({ index, kind, why }) => {
      const { file, title, date, url: address } = chosen[index];
      return { file, title, date, url: address, kind, why };
    });
    return { keywords, links };
  } catch {
    return null;
  }
}

// 물을 때 모델에게 줄 노트들: { notes: [{ file, title, date, url, keywords, text }], total }. 최근 것부터 maxChars 까지만 담는다.
// 하위 폴더가 아직 없으면(남긴 글이 없으면) 빈 목록. 고른 폴더에 닿지 못하면 code 가 붙은 오류를 던진다.
export async function readNotes({ root, folder, maxChars }) {
  const found = [];
  try {
    for await (const [name, handle] of (await root.getDirectoryHandle(folder)).entries()) {
      if (handle.kind !== "file" || !/\.md$/i.test(name)) continue;
      const text = await handle.getFile().then((file) => file.text(), () => ""); // 읽지 못하는 파일은 건너뛴다
      const note = digestNote(name, text);
      if (note?.text) found.push(note);
    }
  } catch (err) {
    if (err?.name === "NotFoundError") return { notes: [], total: 0 };
    throw Object.assign(err, { code: failureCode(err) });
  }
  found.sort((a, b) => (a.date === b.date ? (a.file < b.file ? 1 : -1) : a.date < b.date ? 1 : -1));
  let left = maxChars;
  const notes = found.filter((note) => (left -= note.text.length + note.title.length) >= 0);
  return { notes, total: found.length };
}

// 노트 하나를 통째로 읽는다. 그 사이에 지워졌으면 ""(새로 쓰면 된다). 다른 까닭으로 못 읽으면 던진다.
async function readText(dir, name) {
  let handle;
  try {
    handle = await dir.getFileHandle(name);
  } catch (err) {
    if (err?.name === "NotFoundError") return "";
    throw err;
  }
  return (await handle.getFile()).text();
}

// ---------- 쓰기 ----------

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function writeOnce(dir, name, text) {
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  try {
    await writable.write(text);
    await writable.close();
  } catch (err) {
    await writable.abort?.().catch(() => {}); // 쓰던 것을 놓는다
    throw err;
  }
  // 마무리가 됐다는데 파일이 비어 있으면 실패다 ("남겼습니다"라고 했는데 노트가 비어 있는 것이 가장 나쁘다).
  // 크기만 본다: 내용을 다시 읽으면 Obsidian 이 그 파일을 읽는 것과 부딪칠 수 있다.
  if (text.length > 0 && (await sizeOf(handle)) === 0) throw new DOMException("The file is empty after writing.", "InvalidStateError");
}

async function sizeOf(handle) {
  try {
    return (await handle.getFile()).size;
  } catch {
    return -1; // 확인하지 못한 것은 실패가 아니다
  }
}

// 파일 하나를 쓴다. 실패하면 던진다.
// Obsidian 이 지켜보는 폴더에 새 노트를 만들면, 마무리(close)가 InvalidStateError 로 실패하는 일이 잦다:
// 빈 파일이 생긴 순간 Obsidian 이 그것을 건드려서다. 잠깐 기다렸다 다시 쓰면 된다 (이미 있는 파일에 쓰는 것은 실패하지 않았다).
export async function writeFile(dir, name, text, { retries = 3, waitMs = 300, sleep = pause } = {}) {
  let existed = true;
  try {
    await dir.getFileHandle(name);
  } catch (err) {
    if (err?.name !== "NotFoundError") throw err;
    existed = false;
  }
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        return await writeOnce(dir, name, text);
      } catch (err) {
        if (err?.name !== "InvalidStateError" || attempt >= retries) throw err;
        await sleep(waitMs * (attempt + 1));
      }
    }
  } catch (err) {
    // 이번에 새로 만든 파일이면 지운다: 0바이트 노트를 남기지 않는다. 덮어쓰려던 노트는 그대로 둔다.
    if (!existed) await dir.removeEntry(name).catch(() => {});
    throw err;
  }
}

function failureCode(err) {
  if (err?.name === "NotAllowedError" || err?.name === "SecurityError") return "NEEDS_PERMISSION";
  if (err?.name === "NotFoundError") return "FOLDER_MISSING"; // 폴더가 지워졌거나 옮겨졌다
  return "WRITE_FAILED";
}

/**
 * 글 하나를 노트로 남긴다: 폴더 훑기 → 키워드 묻기 → 쓰기.
 *   root: 사용자가 고른 폴더, folder: 그 안에서 쓸 하위 폴더 이름 (이 폴더 밖은 읽지도 쓰지도 않는다)
 *   article: { title, text, truncated, chars, totalChars }
 *   memo: 사용자가 적은 메모 (없으면 "")
 *   askKeywords(existing): 모델에게 키워드를 묻는다. 이미 쌓인 키워드를 받아 답(글)을 돌려준다.
 *   links: 견주어 본 결과 (findLinks 의 links). 관련 글 아래에 어떻게 이어지는지 적는다
 * 돌려주는 것
 *   { ok: true, file, keywords, keywordsFailed, related }  keywords: 노트의 머리말에 적은 태그 (모델에게 못 받았으면 빈 목록)
 *                                                          related: 노트에 이은, 전에 읽은 관련 글 [{ file, title, date, url, shared, kind, why }]
 *   { ok: false, code: "EXISTS", file }                      같은 주소의 노트가 있다 → 덮어쓸지 물어야 한다
 *   { ok: false, code: "NEEDS_PERMISSION" | "FOLDER_MISSING" | "WRITE_FAILED", message }
 */
export async function saveArticleNote({ root, folder, url, article, insight, asked = [], memo = "", later = false, languageName, overwrite = false, now = new Date(), links = [], askKeywords }) {
  try {
    const dir = await root.getDirectoryHandle(folder, { create: true });
    const notes = await scanNotes(dir);

    // 사용자가 Obsidian 에서 그 노트에 생각을 덧붙였을 수 있다: 묻지 않고 덮지 않는다.
    const same = notes.find((note) => noteKey(note.url) === noteKey(url));
    if (same && !overwrite) return { ok: false, code: "EXISTS", file: same.name };

    // 키워드를 못 받아도 글은 남긴다.
    const existing = rankKeywords(notes.map((note) => note.keywords), KEYWORDS_TO_MODEL);
    let keywords = [];
    try {
      keywords = parseKeywords(await askKeywords(existing), existing);
    } catch {
      // 서버가 꺼졌거나 모델을 고르지 않았다
    }

    // 다시 남기는 글에는 있던 태그도 남는다 (직접 붙인 것일 수 있다).
    const tags = [...new Map([...keywords, ...(same?.keywords ?? [])].map((tag) => [tag.toLowerCase(), tag])).values()];

    // 전에 읽은 글 가운데 태그가 겹치는 것을 노트에 잇는다. 이미 훑은 머리말에서 고르므로 모델을 더 부르지 않는다.
    const related = linkedFirst(relatedNotes(notes, tags, { url, max: Infinity }), links, relatedNotes(notes, tags, { url, max: Infinity, loose: true }));

    const saved = localDate(now);
    // 같은 글이면 그 파일에 다시 쓴다. 새 글이면 폴더의 어떤 파일과도 겹치지 않는 이름을 쓴다 (남의 파일을 덮지 않는다).
    // 이름은 쓰기 직전에 다시 본다: 키워드를 기다리는 동안(길면 1분 넘게) 다른 탭이 같은 제목의 글을 남겼을 수 있다.
    const file = same?.name ?? uniqueName(noteFileName({ title: article.title, url, date: saved }), new Set(await namesIn(dir)));
    // 덮어쓸 노트는 쓰기 직전에 읽는다: 메모와 덧붙인 글을 새 노트로 옮긴다. 읽지 못하면 던져서, 덮지 않는다.
    const previous = same ? await readText(dir, file) : "";
    await writeFile(dir, file, buildNote({ ...article, url, saved, keywords, insight, asked, memo, later, related, languageName, previous }));
    return { ok: true, file, keywords: keywords.length > 0 ? tags : [], keywordsFailed: keywords.length === 0, related };
  } catch (err) {
    return { ok: false, code: failureCode(err), message: err?.message ?? String(err) };
  }
}
