import { test } from "node:test";
import assert from "node:assert/strict";
import { createCache, isCacheable, readKey, translateWithCache, translationKey } from "../lib/cache.js";

// 번역문·요약을 브라우저가 켜져 있는 동안 기억한다 (새로고침하거나 같은 글을 다시 열어도 다시 요청하지 않는다).

const SERVICE = { apiUrl: "http://vllm.test/v1/chat/completions", model: "qwen-test", bodyConfigs: { temperature: 0 } };
const KOREAN = { code: "ko", name: "Korean" };

// chrome.storage.session 흉내. quota: 담을 수 있는 글자 수 (넘으면 실제처럼 던진다).
function fakeStorage({ quota = Infinity } = {}) {
  const data = new Map();
  const size = (entries) => entries.reduce((sum, [key, value]) => sum + key.length + JSON.stringify(value).length, 0);
  return {
    data,
    calls: { get: 0, set: 0, clear: 0 },
    async get(keys) {
      this.calls.get++;
      if (keys === null) return Object.fromEntries(data);
      return Object.fromEntries(keys.filter((key) => data.has(key)).map((key) => [key, data.get(key)]));
    },
    async set(items) {
      this.calls.set++;
      const next = new Map([...data, ...Object.entries(items)]);
      if (size([...next]) > quota) throw new Error("Session storage quota bytes exceeded.");
      for (const [key, value] of Object.entries(items)) data.set(key, value);
    },
    async remove(keys) {
      for (const key of keys) data.delete(key);
    },
    async clear() {
      this.calls.clear++;
      data.clear();
    },
  };
}

// translate 가 불린 원문 묶음을 기록한다. 번역문은 "[역] 원문".
function recorder() {
  const calls = [];
  const translate = async (texts) => {
    calls.push(texts);
    return texts.map((text) => `[역] ${text}`);
  };
  return { calls, translate };
}

const keyOf = (text) => translationKey(SERVICE, KOREAN, text);

test("처음 보는 문단은 번역을 요청하고, 같은 문단을 다시 물으면 요청하지 않는다", async () => {
  const cache = createCache(fakeStorage());
  const { calls, translate } = recorder();

  assert.deepEqual(await translateWithCache(["one", "two"], { cache, keyOf, translate }), ["[역] one", "[역] two"]);
  assert.deepEqual(await translateWithCache(["one", "two"], { cache, keyOf, translate }), ["[역] one", "[역] two"]);
  assert.deepEqual(calls, [["one", "two"]]);
});

test("일부만 기억하고 있으면 나머지만 요청하고, 순서는 원문 그대로다", async () => {
  const cache = createCache(fakeStorage());
  const { calls, translate } = recorder();

  await translateWithCache(["b"], { cache, keyOf, translate });
  const result = await translateWithCache(["a", "b", "c"], { cache, keyOf, translate });
  assert.deepEqual(result, ["[역] a", "[역] b", "[역] c"]);
  assert.deepEqual(calls, [["b"], ["a", "c"]]);
});

test("모델·서버·추가 요청 값·번역할 언어가 다르면 따로 기억한다", async () => {
  const base = await translationKey(SERVICE, KOREAN, "hello");
  assert.equal(await translationKey(SERVICE, KOREAN, "hello"), base);
  assert.notEqual(await translationKey({ ...SERVICE, model: "other" }, KOREAN, "hello"), base);
  assert.notEqual(await translationKey({ ...SERVICE, apiUrl: "http://other.test/v1/chat/completions" }, KOREAN, "hello"), base);
  assert.notEqual(await translationKey({ ...SERVICE, bodyConfigs: { temperature: 1 } }, KOREAN, "hello"), base);
  assert.notEqual(await translationKey(SERVICE, { code: "ja", name: "Japanese" }, "hello"), base);
  assert.notEqual(await translationKey(SERVICE, KOREAN, "hello!"), base);
});

test("키에는 원문이나 서버 주소가 그대로 드러나지 않는다", async () => {
  const key = await translationKey(SERVICE, KOREAN, "a secret paragraph");
  assert.match(key, /^t:[0-9a-f]{40,}$/);
  assert.ok(!key.includes("secret") && !key.includes("vllm"));
});

test("API 키는 키를 만드는 데 쓰이지 않는다 (키를 바꿔도 같은 번역이다)", async () => {
  assert.equal(
    await translationKey({ ...SERVICE, apiKey: "one" }, KOREAN, "hello"),
    await translationKey({ ...SERVICE, apiKey: "two" }, KOREAN, "hello"),
  );
});

test("번역이 실패하면 아무것도 기억하지 않고 오류를 그대로 던진다", async () => {
  const storage = fakeStorage();
  const cache = createCache(storage);
  const failing = async () => {
    throw Object.assign(new Error("down"), { code: "NETWORK_ERROR" });
  };
  await assert.rejects(translateWithCache(["one"], { cache, keyOf, translate: failing }), { code: "NETWORK_ERROR" });
  assert.equal(storage.data.size, 0);
});

test("저장소가 가득 차면 비우고 새 것만 넣는다 (번역은 그대로 돌려준다)", async () => {
  const storage = fakeStorage({ quota: 160 }) // 하나(키 66자 + 번역문)는 들어가고 둘은 넘친다;
  const cache = createCache(storage);
  const { translate } = recorder();

  await translateWithCache(["first paragraph that takes up room"], { cache, keyOf, translate });
  const result = await translateWithCache(["second paragraph that takes up room"], { cache, keyOf, translate });
  assert.deepEqual(result, ["[역] second paragraph that takes up room"]);
  assert.equal(storage.calls.clear, 1);
  assert.deepEqual([...storage.data.values()], ["[역] second paragraph that takes up room"]);
});

test("하나가 저장소보다 커서 비워도 들어가지 않으면 기억하지 않을 뿐 번역은 돌려준다", async () => {
  const cache = createCache(fakeStorage({ quota: 10 }));
  const { translate } = recorder();
  assert.deepEqual(await translateWithCache(["too long to store"], { cache, keyOf, translate }), ["[역] too long to store"]);
});

test("저장소를 읽지 못하면 기억이 없는 것으로 보고 번역한다", async () => {
  const storage = fakeStorage();
  storage.get = async () => {
    throw new Error("storage broken");
  };
  const { calls, translate } = recorder();
  assert.deepEqual(await translateWithCache(["one"], { cache: createCache(storage), keyOf, translate }), ["[역] one"]);
  assert.equal(calls.length, 1);
});

test("저장소가 없는 브라우저에서도 번역은 된다 (기억만 하지 않는다)", async () => {
  const cache = createCache(undefined);
  const { calls, translate } = recorder();
  await translateWithCache(["one"], { cache, keyOf, translate });
  await translateWithCache(["one"], { cache, keyOf, translate });
  assert.equal(calls.length, 2);
});

test("링크·강조 표시가 깨지거나 빠진 번역은 기억하지 않는다 (다음에 다시 받아 본다)", () => {
  const source = "See <t1>the docs</t1> and <t2>this note</t2>.";
  assert.equal(isCacheable(source, "<t1>문서</t1>와 <t2>이 메모</t2>를 보세요."), true);
  assert.equal(isCacheable(source, "<t1>문서</t1>와 이 메모를 보세요."), false); // 2번이 빠졌다
  assert.equal(isCacheable(source, "<t1>문서와 <t2>이 메모</t2>를 보세요."), false); // 닫히지 않았다
  assert.equal(isCacheable(source, "<t3>문서</t3>와 <t2>이 메모</t2>를 보세요."), false); // 모르는 번호
  assert.equal(isCacheable("Plain text.", "그냥 글."), true);
  assert.equal(isCacheable("Plain text.", ""), false);
});

test("표시가 깨진 번역은 돌려주기는 하지만 저장하지 않는다", async () => {
  const storage = fakeStorage();
  const cache = createCache(storage);
  const translate = async () => ["문서를 보세요.", "[역] plain"];
  const result = await translateWithCache(["See <t1>the docs</t1>.", "plain"], { cache, keyOf, translate });
  assert.deepEqual(result, ["문서를 보세요.", "[역] plain"]);
  assert.deepEqual([...storage.data.values()], ["[역] plain"]);
});

test("번역 기억만 지우면 요약 기억은 남는다", async () => {
  const storage = fakeStorage();
  const cache = createCache(storage);
  const article = { title: "T", text: "Body of the article.", truncated: false };
  const summaryKey = await readKey(SERVICE, KOREAN, { mode: "summary", article });
  await cache.setMany([[await keyOf("one"), "[역] one"], [summaryKey, "## 한 줄 요약"]]);

  await cache.clear("t:");
  assert.deepEqual(await cache.getMany([await keyOf("one"), summaryKey]), [undefined, "## 한 줄 요약"]);
});

test("요약 키: 같은 글·같은 모드·같은 모델이면 같고, 하나라도 다르면 다르다", async () => {
  const article = { title: "T", text: "Body of the article.", truncated: false };
  const base = await readKey(SERVICE, KOREAN, { mode: "summary", article });
  assert.match(base, /^r:[0-9a-f]{40,}$/);
  assert.equal(await readKey(SERVICE, KOREAN, { mode: "summary", article: { ...article } }), base);
  assert.notEqual(await readKey(SERVICE, KOREAN, { mode: "analysis", article }), base);
  assert.notEqual(await readKey(SERVICE, KOREAN, { mode: "summary", article: { ...article, text: "Changed body." } }), base);
  assert.notEqual(await readKey(SERVICE, KOREAN, { mode: "summary", article: { ...article, truncated: true } }), base);
  assert.notEqual(await readKey({ ...SERVICE, model: "other" }, KOREAN, { mode: "summary", article }), base);
  assert.notEqual(await readKey(SERVICE, { code: "en", name: "English" }, { mode: "summary", article }), base);
});
