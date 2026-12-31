// 번역문과 요약을 기억해 둔다: 새로고침하거나 같은 글을 다시 열어도 모델에 다시 묻지 않는다.
// 두는 곳은 chrome.storage.session — 메모리에만 있고 브라우저를 닫으면 사라진다. 읽은 글이 디스크에 남지 않게
// 하려는 선택이다 (그래서 며칠 뒤에 다시 연 글은 새로 번역한다).
// background(service worker)에서 쓴다. 저장소는 밖에서 넣어 주므로 node 테스트에서도 돈다.
import "../content/rich.js"; // parseTagged (링크·강조 표시가 온전한지)

const { parseTagged } = globalThis.__dualtrRich;

// 프롬프트를 고쳐 같은 원문의 결과가 달라지게 되면 올린다 (예전 기억을 쓰지 않게).
export const TRANSLATION_VERSION = 1;
export const READ_VERSION = 3;

const TRANSLATION_PREFIX = "t:";
const READ_PREFIX = "r:";

// 키는 해시로 만든다: 원문이 길어도 짧고, 저장소의 키만 봐서는 무슨 글인지 알 수 없다.
async function digest(parts) {
  const bytes = new TextEncoder().encode(JSON.stringify(parts));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// 결과를 바꾸는 것만 키에 넣는다: 서버·모델·추가 요청 값·번역할 언어. API 키는 넣지 않는다.
const serviceParts = (service, language) => [service.apiUrl, service.model, service.bodyConfigs ?? {}, language.code];

// terms: 그 글에 나온 용어집의 용어. 없으면 키에 넣지 않는다: 용어집을 고쳐도 상관없는 글의 기억은 남는다.
const termParts = (terms) => (terms?.length ? [terms.map(({ from, to }) => [from, to])] : []);

export async function translationKey(service, language, text, terms) {
  return TRANSLATION_PREFIX + (await digest([TRANSLATION_VERSION, ...serviceParts(service, language), text, ...termParts(terms)]));
}

// 읽기 패널의 첫 답(요약·분석). 이어 묻는 질문의 답은 기억하지 않는다.
export async function readKey(service, language, { mode, article }, terms) {
  const parts = [READ_VERSION, ...serviceParts(service, language), mode, article.title, article.text, !!article.truncated, ...termParts(terms)];
  return READ_PREFIX + (await digest(parts));
}

// 짧은 부탁(키워드, 비교)의 답. 보낸 것이 그대로일 때만 같은 답을 쓴다: 그 사이에 노트가 늘었으면 보내는 것이 달라져 새로 묻는다.
export async function askKey(service, messages) {
  return READ_PREFIX + (await digest(["ask", ...serviceParts(service, { code: "" }), messages]));
}

// 링크·강조 표시(<t1>…</t1>)를 단 원문인데 번역문에서 표시가 깨지거나 빠졌으면 기억하지 않는다:
// 화면에는 글자만 보여 주지만, 다음에는 온전한 번역을 다시 받아 볼 기회를 남긴다.
export function isCacheable(source, translation) {
  if (!translation) return false;
  const ids = [...source.matchAll(/<t(\d+)>/g)].map((match) => Number(match[1]));
  if (ids.length === 0) return true;
  if (!parseTagged(translation, ids)) return false;
  return ids.every((id) => translation.includes(`<t${id}>`));
}

/**
 * storage: chrome.storage.session 과 같은 모양 (get / set / remove / clear). 없으면 아무것도 기억하지 않는다.
 * 저장소가 말썽이어도 번역은 되어야 하므로 여기서 나는 오류는 밖으로 내보내지 않는다.
 */
export function createCache(storage) {
  return {
    // keys 와 같은 순서의 배열. 없는 것은 undefined.
    async getMany(keys) {
      if (!storage || keys.length === 0) return keys.map(() => undefined);
      try {
        const found = await storage.get(keys);
        return keys.map((key) => found[key]);
      } catch {
        return keys.map(() => undefined);
      }
    },

    // entries: [[key, value], …]. 가득 차면 통째로 비우고 새 것만 넣는다 (오래된 것부터 고르는 장부를 두지 않는다).
    async setMany(entries) {
      if (!storage || entries.length === 0) return;
      const items = Object.fromEntries(entries);
      try {
        await storage.set(items);
      } catch {
        try {
          await storage.clear();
          await storage.set(items);
        } catch {
          // 하나가 저장소보다 크다: 기억하지 않는다
        }
      }
    },

    // prefix 로 시작하는 것만 지운다 ("t:" = 번역). 주지 않으면 전부.
    async clear(prefix) {
      if (!storage) return;
      try {
        if (!prefix) return await storage.clear();
        const keys = Object.keys(await storage.get(null)).filter((key) => key.startsWith(prefix));
        if (keys.length > 0) await storage.remove(keys);
      } catch {
        // 지우지 못했다: 다음에 가득 차면 비워진다
      }
    },
  };
}

/**
 * 기억하고 있는 문단은 그대로 돌려주고, 나머지만 translate(texts) 로 번역해 기억한다.
 * 돌려주는 배열은 texts 와 같은 길이·같은 순서다. translate 가 던지면 그대로 던진다.
 */
export async function translateWithCache(texts, { cache, keyOf, translate }) {
  const keys = await Promise.all(texts.map(keyOf));
  const result = await cache.getMany(keys);
  const missing = texts.map((_, index) => index).filter((index) => typeof result[index] !== "string");
  if (missing.length === 0) return result;

  const fresh = await translate(missing.map((index) => texts[index]));
  const entries = [];
  missing.forEach((index, n) => {
    result[index] = fresh[n];
    if (isCacheable(texts[index], fresh[n])) entries.push([keys[index], fresh[n]]);
  });
  await cache.setMany(entries);
  return result;
}

export const PREFIXES = { translation: TRANSLATION_PREFIX, read: READ_PREFIX };
