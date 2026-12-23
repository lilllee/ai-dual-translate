import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SETTINGS,
  batchFor,
  cleanFolderName,
  defaultNotesFolder,
  defaultTargetLanguage,
  defaultsFrom,
  endpoints,
  fetchModels,
  normalizeSettings,
  probeAdvice,
  probeChat,
  probeModelFor,
  siteOf,
  probeTranslate,
  resolveReadService,
  resolveService,
  targetLanguageOf,
} from "../lib/settings.js";
import { CONFIG } from "../lib/config.js";

const REQUEST = { requestTimeoutMs: 1000, retry: 1, retryDelayMs: 0 };
const server = (over = {}) => ({
  id: "proxy",
  name: "구독 프록시",
  baseUrl: "http://127.0.0.1:8317/v1",
  apiKey: "my-key",
  body: {},
  models: [],
  concurrency: 2,
  ...over,
});

// ---------- 주소 ----------

test("기본 주소(/v1)에서 번역·모델 목록 주소를 만든다", () => {
  assert.deepEqual(endpoints("http://127.0.0.1:8317/v1"), {
    chat: "http://127.0.0.1:8317/v1/chat/completions",
    models: "http://127.0.0.1:8317/v1/models",
  });
});

test("주소 끝의 / 와 앞뒤 공백은 무시한다", () => {
  assert.equal(endpoints("  http://127.0.0.1:8317/v1/ ").chat, "http://127.0.0.1:8317/v1/chat/completions");
});

test("/v1 을 빼고 적어도 붙여 준다", () => {
  assert.equal(endpoints("http://llm.test:8000").chat, "http://llm.test:8000/v1/chat/completions");
});

test("chat/completions 까지 다 적은 주소도 받아들인다", () => {
  assert.deepEqual(endpoints("http://llm.test:8000/v1/chat/completions"), {
    chat: "http://llm.test:8000/v1/chat/completions",
    models: "http://llm.test:8000/v1/models",
  });
});

test("/v1 이 아닌 경로(예: /api/v3)는 그대로 쓴다", () => {
  assert.equal(endpoints("https://example.test/api/v3").chat, "https://example.test/api/v3/chat/completions");
});

// ---------- 저장된 설정 정리 ----------

test("저장된 설정이 없으면 기본값: Ollama 와 구독 프록시가 목록에 있고, 모델은 아직 고르지 않았다", () => {
  const settings = normalizeSettings(undefined);
  assert.deepEqual(settings, DEFAULT_SETTINGS);
  assert.deepEqual(settings.servers.map((s) => s.baseUrl), ["http://127.0.0.1:11434/v1", "http://127.0.0.1:8317/v1"]);
  assert.deepEqual(settings.selected, { serverId: settings.servers[0].id, model: "" });
});

test("올라가는 기본값에는 내부망 주소가 없다", () => {
  for (const { baseUrl } of DEFAULT_SETTINGS.servers) assert.equal(new URL(baseUrl).hostname, "127.0.0.1");
});

// 내부망 주소 같은 개인 설정은 저장소에 올리지 않는 config.local.json 에 둔다.
test("개인 설정 파일의 서버 목록이 기본값이 되고, 첫 서버의 첫 모델이 처음 선택된다", () => {
  const defaults = defaultsFrom({ servers: [server({ id: "mine", models: ["my-model"] })] });
  assert.deepEqual(defaults.servers, [server({ id: "mine", models: ["my-model"] })]);
  assert.deepEqual(defaults.selected, { serverId: "mine", model: "my-model" });
  assert.deepEqual(normalizeSettings(undefined, defaults), defaults);
});

test("개인 설정 파일이 없거나 쓸 만한 서버가 없으면 올라가는 기본값을 쓴다", () => {
  assert.deepEqual(defaultsFrom(null), DEFAULT_SETTINGS);
  assert.deepEqual(defaultsFrom({ servers: [{ name: "주소 없음" }] }), DEFAULT_SETTINGS);
});

test("기본값을 돌려받아 고쳐도 원본 기본값은 바뀌지 않는다", () => {
  normalizeSettings(undefined).servers[0].name = "바뀜";
  assert.notEqual(DEFAULT_SETTINGS.servers[0].name, "바뀜");
});

test("저장된 서버 목록과 선택을 그대로 살린다", () => {
  const settings = normalizeSettings({ servers: [server()], selected: { serverId: "proxy", model: "gpt-x" } });
  assert.deepEqual(settings.servers, [server()]);
  assert.deepEqual(settings.selected, { serverId: "proxy", model: "gpt-x" });
});

// 설정을 한 번 저장한 뒤에 개인 설정 파일(config.local.json)에 키를 적으면, 저장된 값이 우선이라 그 키가 쓰이지 않았다.
test("저장된 서버의 키가 비어 있으면 개인 설정 파일의 같은 서버 키를 쓴다", () => {
  const defaults = defaultsFrom({ servers: [server({ id: "local", baseUrl: "http://10.0.0.1:8000/v1", apiKey: "" }), server({ apiKey: "file-key" })] });
  const stored = { servers: [server({ apiKey: "", models: ["gpt-x"] })], selected: { serverId: "proxy", model: "gpt-x" } };
  const settings = normalizeSettings(stored, defaults);
  assert.equal(settings.servers[0].apiKey, "file-key");
  assert.deepEqual(settings.servers[0].models, ["gpt-x"]); // 키만 채운다
});

test("저장된 키가 있으면 그 키를 쓰고, 주소를 바꾼 서버에는 파일의 키를 보내지 않는다", () => {
  const defaults = defaultsFrom({ servers: [server({ apiKey: "file-key" })] });
  assert.equal(normalizeSettings({ servers: [server({ apiKey: "typed-key" })] }, defaults).servers[0].apiKey, "typed-key");
  assert.equal(normalizeSettings({ servers: [server({ apiKey: "", baseUrl: "http://example.com/v1" })] }, defaults).servers[0].apiKey, "");
  // 주소를 적는 모양만 다른 것은 같은 주소다.
  assert.equal(normalizeSettings({ servers: [server({ apiKey: "", baseUrl: "http://127.0.0.1:8317" })] }, defaults).servers[0].apiKey, "file-key");
});

test("주소가 없는 서버는 버리고, 빠진 항목은 채운다", () => {
  const settings = normalizeSettings({
    servers: [{ id: "a", name: "주소 없음" }, { baseUrl: " http://10.0.0.1:9000/v1 ", models: [" m1 ", "", "m1", 3] }],
  });
  assert.equal(settings.servers.length, 1);
  const [only] = settings.servers;
  assert.equal(only.baseUrl, "http://10.0.0.1:9000/v1");
  assert.equal(only.name, "10.0.0.1:9000");
  assert.equal(only.apiKey, "");
  assert.deepEqual(only.body, {});
  assert.deepEqual(only.models, ["m1"]);
  assert.ok(only.id);
});

test("서버가 하나도 남지 않으면 기본 목록으로 돌아간다", () => {
  assert.deepEqual(normalizeSettings({ servers: [] }).servers, DEFAULT_SETTINGS.servers);
});

test("선택한 서버가 목록에서 사라졌으면 첫 서버의 첫 모델을 고른다", () => {
  const settings = normalizeSettings({
    servers: [server({ id: "x", models: ["m1", "m2"] })],
    selected: { serverId: "gone", model: "old" },
  });
  assert.deepEqual(settings.selected, { serverId: "x", model: "m1" });
});

// 분석 모델(요약·분석·인사이트·키워드)은 번역 모델과 따로 고른다. 고른 적이 없으면 번역 모델과 같다.
test("분석 모델을 따로 고르지 않았으면 번역 모델과 같다", () => {
  const settings = normalizeSettings({ servers: [server()], selected: { serverId: "proxy", model: "gpt-x" } });
  assert.deepEqual(settings.selectedRead, { serverId: "proxy", model: "gpt-x" });
  assert.notEqual(settings.selectedRead, settings.selected); // 한 객체를 나눠 쓰지 않는다
});

test("따로 고른 분석 모델은 그대로 둔다", () => {
  const settings = normalizeSettings({
    servers: [server(), server({ id: "big" })],
    selected: { serverId: "proxy", model: "gpt-x" },
    selectedRead: { serverId: "big", model: "big-model" },
  });
  assert.deepEqual(settings.selected, { serverId: "proxy", model: "gpt-x" });
  assert.deepEqual(settings.selectedRead, { serverId: "big", model: "big-model" });
});

test("분석 모델의 서버가 사라졌으면 번역 모델을 따른다", () => {
  const settings = normalizeSettings({
    servers: [server()],
    selected: { serverId: "proxy", model: "gpt-x" },
    selectedRead: { serverId: "gone", model: "old" },
  });
  assert.deepEqual(settings.selectedRead, { serverId: "proxy", model: "gpt-x" });
});

test("분석 모델 값이 망가졌으면 정리한다", () => {
  const base = { servers: [server(), server({ id: "big" })], selected: { serverId: "proxy", model: "gpt-x" } };
  assert.deepEqual(normalizeSettings({ ...base, selectedRead: "big" }).selectedRead, { serverId: "proxy", model: "gpt-x" });
  assert.deepEqual(normalizeSettings({ ...base, selectedRead: { serverId: "big", model: 7 } }).selectedRead, { serverId: "proxy", model: "gpt-x" });
});

// 모델을 하나도 고르지 않은 채(새로 설치, "기본값으로")로 설정이 저장되면 분석 모델이 빈 값으로 남는다.
// 그 뒤 팝업에서 모델을 한 번 고르면 번역뿐 아니라 요약도 되어야 한다.
test("분석 모델이 비어 있으면 고른 적이 없는 것이다: 번역 모델을 따른다", () => {
  const first = normalizeSettings({ servers: [server()], selected: { serverId: "proxy", model: "" } });
  assert.deepEqual(first.selectedRead, { serverId: "proxy", model: "" });
  const picked = normalizeSettings({ ...first, selected: { serverId: "proxy", model: "gpt-x" } }); // 팝업에서 번역 모델을 골랐다
  assert.deepEqual(picked.selectedRead, { serverId: "proxy", model: "gpt-x" });
  assert.equal(resolveReadService(picked, REQUEST).model, "gpt-x");
});

test("기본값에도 분석 모델이 있고 번역 모델과 같다", () => {
  assert.deepEqual(DEFAULT_SETTINGS.selectedRead, DEFAULT_SETTINGS.selected);
});

test("서버별 동시 요청 수는 숫자만 받아 1~8 사이 정수로 정리한다", async (context) => {
  const cases = [[undefined, 2], [4, 4], ["4", 2], [NaN, 2], [null, 2], [0, 1], [-2, 1], [99, 8], [3.7, 3]];
  for (const [value, expected] of cases) {
    await context.test(`${typeof value === "string" ? JSON.stringify(value) : String(value)} → ${expected}`, () => {
      const { servers: [normalized] } = normalizeSettings({ servers: [server({ concurrency: value })] });
      assert.equal(normalized.concurrency, expected);
    });
  }
});

test("개인 설정 파일의 동시 요청 수도 같은 범위로 정리한다", () => {
  assert.equal(defaultsFrom({ servers: [server({ concurrency: 10 })] }).servers[0].concurrency, 8);
});

test("서버를 기본 목록으로 되돌려도 동시 요청 수는 2다", () => {
  assert.ok(normalizeSettings().servers.every((entry) => entry.concurrency === 2));
});

// ---------- 번역 요청에 쓸 서버 ----------

test("선택한 서버·모델로 요청 정보를 만든다", () => {
  const settings = normalizeSettings({
    servers: [server({ body: { temperature: 0 } })],
    selected: { serverId: "proxy", model: "gpt-x" },
  });
  assert.deepEqual(resolveService(settings, REQUEST), {
    apiUrl: "http://127.0.0.1:8317/v1/chat/completions",
    apiKey: "my-key",
    model: "gpt-x",
    bodyConfigs: { temperature: 0 },
    ...REQUEST,
  });
});

test("고른 모델이 없으면 NO_MODEL 오류", () => {
  const settings = normalizeSettings({ servers: [server()], selected: { serverId: "proxy", model: "" } });
  assert.throws(() => resolveService(settings, REQUEST), (err) => err.code === "NO_MODEL");
});

test("분석 요청은 분석 모델의 서버·키·추가 값으로 간다", () => {
  const settings = normalizeSettings({
    servers: [server(), server({ id: "big", baseUrl: "http://big.test:9000/v1", apiKey: "big-key", body: { temperature: 0 } })],
    selected: { serverId: "proxy", model: "gpt-x" },
    selectedRead: { serverId: "big", model: "big-model" },
  });
  assert.deepEqual(resolveReadService(settings, REQUEST), {
    apiUrl: "http://big.test:9000/v1/chat/completions",
    apiKey: "big-key",
    model: "big-model",
    bodyConfigs: { temperature: 0 },
    ...REQUEST,
  });
  assert.equal(resolveService(settings, REQUEST).model, "gpt-x");
  assert.equal(resolveService(settings, REQUEST).apiUrl, "http://127.0.0.1:8317/v1/chat/completions");
});

test("모델을 하나도 고르지 않았으면 분석 요청도 NO_MODEL", () => {
  const settings = normalizeSettings({ servers: [server()], selected: { serverId: "proxy", model: "" } });
  assert.throws(() => resolveReadService(settings, REQUEST), { code: "NO_MODEL" });
});

test("고른 서버의 동시 요청 수만 batch 설정에 반영한다", () => {
  const settings = normalizeSettings({
    servers: [server(), server({ id: "second", concurrency: 4 })],
    selected: { serverId: "second", model: "fake-model" },
  });
  const original = { ...CONFIG.batch };
  assert.deepEqual(batchFor(settings), { ...original, maxConcurrentRequests: 4 });
  assert.deepEqual(CONFIG.batch, original);
});

test("고른 서버가 없으면 첫 서버의 동시 요청 수를 쓴다", () => {
  const settings = { servers: [server({ concurrency: 3 })], selected: { serverId: "gone" } };
  const batch = { maxConcurrentRequests: 2, intervalMs: 17 };
  assert.deepEqual(batchFor(settings, batch), { maxConcurrentRequests: 3, intervalMs: 17 });
});

test("동시 요청 수는 분석 모델이 아니라 번역 모델의 서버를 따른다", () => {
  const settings = normalizeSettings({
    servers: [server(), server({ id: "big", concurrency: 4 })],
    selected: { serverId: "proxy", model: "gpt-x" },
    selectedRead: { serverId: "big", model: "big-model" },
  });
  assert.equal(batchFor(settings).maxConcurrentRequests, 2);
});

// ---------- 모델 목록 ----------

const jsonFetch = (payload, calls = []) => async (url, init) => {
  calls.push({ url, init });
  return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
};

test("서버가 알려 주는 모델 목록을 읽는다 (OpenAI 형식)", async () => {
  const calls = [];
  const fetch = jsonFetch({ object: "list", data: [{ id: "gpt-a" }, { id: "gpt-b" }] }, calls);
  assert.deepEqual(await fetchModels(server(), { fetch }), ["gpt-a", "gpt-b"]);
  assert.equal(calls[0].url, "http://127.0.0.1:8317/v1/models");
  assert.equal(calls[0].init.headers.Authorization, "Bearer my-key");
});

test("API 키가 없으면 Authorization 헤더 없이 묻는다", async () => {
  const calls = [];
  await fetchModels(server({ apiKey: "" }), { fetch: jsonFetch({ data: [] }, calls) });
  assert.equal("Authorization" in calls[0].init.headers, false);
});

test("직접 적어 둔 모델을 앞에 두고 중복은 뺀다", async () => {
  const fetch = jsonFetch({ data: [{ id: "gpt-a" }, { id: "gpt-a(low)" }] });
  assert.deepEqual(await fetchModels(server({ models: ["gpt-a(low)"] }), { fetch }), ["gpt-a(low)", "gpt-a"]);
});

test("서버에 닿지 않으면 오류 (호출한 쪽이 '연결 안 됨'으로 보여 준다)", async () => {
  const fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  await assert.rejects(fetchModels(server(), { fetch }));
});

test("모델 목록이 아닌 응답(HTML, 오류)은 오류", async () => {
  const html = async () => new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } });
  const denied = async () => new Response(JSON.stringify({ error: { message: "invalid api key" } }), { status: 401 });
  await assert.rejects(fetchModels(server(), { fetch: html }));
  await assert.rejects(fetchModels(server(), { fetch: denied }), /401/);
});

// ---------- 서버 프리셋 (설정 화면의 "서버 추가") ----------

test("프리셋은 저마다 쓸 수 있는 서버 하나가 된다", () => {
  assert.deepEqual(CONFIG.presets.map((p) => p.id), ["ollama", "lmstudio", "vllm", "openai", "openrouter"]);
  for (const preset of CONFIG.presets) {
    const { servers } = normalizeSettings({ servers: [{ ...preset, apiKey: "" }] });
    assert.equal(servers.length, 1, preset.id);
    assert.equal(servers[0].name, preset.name);
    assert.ok(endpoints(servers[0].baseUrl).chat.endsWith("/chat/completions"), preset.id);
  }
});

test("내 컴퓨터의 서버는 키 없이, 바깥 API 는 키가 있어야 쓴다고 표시한다", () => {
  for (const preset of CONFIG.presets) {
    const local = new URL(preset.baseUrl).hostname === "127.0.0.1";
    assert.equal(!!preset.needsKey, !local, preset.id);
  }
});

test("vLLM 프리셋은 동시 요청 수가 4다", () => {
  assert.equal(CONFIG.presets.find((preset) => preset.id === "vllm").concurrency, 4);
});

// ---------- 번역할 언어 ----------

test("번역할 언어의 처음 값은 브라우저 언어를 따른다. 목록에 없으면 영어", () => {
  assert.equal(defaultTargetLanguage("ko"), "ko");
  assert.equal(defaultTargetLanguage("ko-KR"), "ko");
  assert.equal(defaultTargetLanguage("ja"), "ja");
  assert.equal(defaultTargetLanguage("en-GB"), "en");
  assert.equal(defaultTargetLanguage("zh-CN"), "zh-CN");
  assert.equal(defaultTargetLanguage("zh"), "zh-CN");
  assert.equal(defaultTargetLanguage("zh-TW"), "zh-TW");
  assert.equal(defaultTargetLanguage("zh-HK"), "zh-TW");
  assert.equal(defaultTargetLanguage("sw"), "en");
  assert.equal(defaultTargetLanguage(undefined), "en");
});

test("고른 언어를 저장하고, 목록에 없는 값은 기본값으로 되돌린다", () => {
  assert.equal(normalizeSettings({ servers: [server()], targetLanguage: "ja" }).targetLanguage, "ja");
  assert.equal(normalizeSettings({ servers: [server()], targetLanguage: "xx" }).targetLanguage, DEFAULT_SETTINGS.targetLanguage);
  assert.equal(normalizeSettings({ servers: [server()] }, { ...DEFAULT_SETTINGS, targetLanguage: "ko" }).targetLanguage, "ko");
});

test("프롬프트에는 언어의 영어 이름을 쓴다", () => {
  assert.deepEqual(targetLanguageOf({ targetLanguage: "ko" }), { code: "ko", name: "Korean" });
  assert.deepEqual(targetLanguageOf({ targetLanguage: "zh-TW" }), { code: "zh-TW", name: "Traditional Chinese" });
});

// ---------- 연결 확인: 모델 목록(GET)은 주면서 요청(POST)은 막는 서버가 있다 (Ollama 의 출처 검사) ----------

const statusFetch = (status, body = "", calls = []) => async (url, init) => {
  calls.push({ url, init });
  return new Response(body, { status });
};

test("요청을 받아 주는 서버면 통과 (빈 요청이라 400 이 정상이다)", async () => {
  const calls = [];
  await probeChat(server(), { fetch: statusFetch(400, JSON.stringify({ error: { message: "model is required" } }), calls) });
  assert.equal(calls[0].url, "http://127.0.0.1:8317/v1/chat/completions");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "Bearer my-key");
});

test("내용 없는 403 은 확장의 요청을 막은 것이다 → ORIGIN_BLOCKED", async () => {
  await assert.rejects(probeChat(server(), { fetch: statusFetch(403) }), (err) => err.code === "ORIGIN_BLOCKED");
});

test("401 은 키 문제다 → UNAUTHORIZED", async () => {
  await assert.rejects(probeChat(server(), { fetch: statusFetch(401, "{}") }), (err) => err.code === "UNAUTHORIZED");
});

// ---------- 연결 확인: 짧은 문장 번역 ----------

const translationReply = (message) => ({ choices: [{ message }] });

test("짧은 번역은 모델·추가 값·인증을 보내고 응답 본문을 읽을 때까지 잰다", async () => {
  const calls = [];
  let time = 1000;
  const fetch = async (url, init) => {
    calls.push({ url, init });
    time += 200;
    return {
      ok: true,
      json: async () => {
        time += 350;
        return translationReply({ content: "안녕하세요." });
      },
    };
  };
  const body = { temperature: 0, chat_template_kwargs: { enable_thinking: false } };
  const result = await probeTranslate(server({ body }), "fake-model", { fetch, now: () => time });
  assert.deepEqual(result, { ms: 550, reasoning: false });
  assert.equal(calls.length, 1);
  const [{ url, init }] = calls;
  assert.equal(url, "http://127.0.0.1:8317/v1/chat/completions");
  assert.equal(init.method, "POST");
  assert.equal(init.headers.Authorization, "Bearer my-key");
  assert.equal(init.headers["Content-Type"], "application/json");
  const { messages, ...payload } = JSON.parse(init.body);
  assert.deepEqual(payload, { model: "fake-model", stream: false, ...body });
  assert.deepEqual(messages.map(({ role }) => role), ["system", "user"]);
  assert.ok(messages.every(({ content }) => typeof content === "string" && content.trim()));
});

test("응답의 추론 필드나 <think>로 추론 여부를 확인한다", async (context) => {
  const cases = [
    ["reasoning_content", { content: "번역", reasoning_content: "추론" }, true],
    ["reasoning", { content: "번역", reasoning: "추론" }, true],
    ["<think>", { content: "<think>추론</think>번역" }, true],
    ["빈 추론 필드", { content: "번역", reasoning_content: "", reasoning: "" }, false],
  ];
  for (const [name, message, expected] of cases) {
    await context.test(name, async () => {
      const result = await probeTranslate(server(), "fake-model", { fetch: jsonFetch(translationReply(message)) });
      assert.equal(result.reasoning, expected);
    });
  }
});

test("짧은 번역 실패를 상태와 응답 내용에 맞는 오류로 돌려준다", async (context) => {
  const cases = [
    ["UNAUTHORIZED", statusFetch(401), /401/],
    ["ORIGIN_BLOCKED", statusFetch(403), /OLLAMA_ORIGINS/],
    ["NOT_FOUND", statusFetch(404), /fake-model/],
    ["HTTP_ERROR", statusFetch(500, "upstream down"), /500.*upstream down/],
    ["HTTP_ERROR", statusFetch(403, "access denied"), /403.*access denied/],
    ["BAD_RESPONSE", statusFetch(200, "<!doctype html>")],
    ["BAD_RESPONSE", jsonFetch(translationReply({ content: null }))],
  ];
  for (const [code, fetch, message] of cases) {
    await context.test(code, async () => {
      await assert.rejects(() => probeTranslate(server(), "fake-model", { fetch }), { code, ...(message && { message }) });
    });
  }
});

test("번역 응답의 본문을 기다리다 시간이 지나면 TIMEOUT을 돌려준다", async () => {
  const fetch = async (_url, { signal }) => ({
    ok: true,
    json: () => new Promise((resolve, reject) => {
      // Node의 제한 시간 신호가 올 때까지 테스트 프로세스를 유지한다.
      const keepAlive = setTimeout(resolve, 1000);
      signal.addEventListener("abort", () => {
        clearTimeout(keepAlive);
        reject(signal.reason);
      }, { once: true });
    }),
  });
  await assert.rejects(() => probeTranslate(server(), "fake-model", { fetch, timeoutMs: 10 }), { code: "TIMEOUT" });
});

test("시험 모델은 고른 모델, 카드에 적은 첫 모델, 서버 목록 순으로 찾는다", async (context) => {
  const selected = { serverId: "proxy", model: "chosen" };
  const empty = { ...selected, model: "" };
  // [이름, 서버, 설정, 서버가 알려 준 목록, 기대값]
  const cases = [
    ["고른 모델", server({ models: ["typed"] }), { selected }, ["listed"], "chosen"],
    ["카드에 적은 첫 모델", server({ id: "other", models: ["typed", "next"] }), { selected }, ["listed"], "typed"],
    ["서버 목록의 첫 모델", server(), { selected: empty }, ["listed", "next"], "listed"],
    ["모델 없음", server(), { selected: empty }, [], ""],
    ["그 서버에서 고른 분석 모델", server({ id: "big", models: ["typed"] }), { selected, selectedRead: { serverId: "big", model: "big-model" } }, ["listed"], "big-model"],
    ["둘 다 그 서버면 번역 모델", server({ models: ["typed"] }), { selected, selectedRead: { serverId: "proxy", model: "big-model" } }, ["listed"], "chosen"],
  ];
  for (const [name, entry, settings, listed, expected] of cases) {
    await context.test(name, () => assert.equal(probeModelFor(entry, settings, listed), expected));
  }
});

test("추론은 속도와 무관하게 안내하고, 추론이 없으면 3초부터 느리다고 안내한다", async (context) => {
  for (const [ms, reasoning, expected] of [[400, true, "reasoning"], [4000, true, "reasoning"], [2999, false, "ok"], [3000, false, "slow"]]) {
    await context.test(expected, () => assert.equal(probeAdvice({ ms, reasoning }), expected));
  }
  await context.test("기준 시간 변경", () => assert.equal(probeAdvice({ ms: 1200, reasoning: false }, { slowMs: 1000 }), "slow"));
});

test("노트를 둘 하위 폴더 이름: 기본값은 화면 언어를 따른다", () => {
  assert.equal(defaultNotesFolder("ko-KR"), "읽은 글");
  assert.equal(defaultNotesFolder("en-US"), "Reading");
  assert.equal(defaultNotesFolder(undefined), "Reading");
});
test("항상 번역할 사이트: 주소에서 이름을 얻고, 손으로 적은 목록을 정리한다", () => {
  assert.equal(siteOf("https://www.Example.com/post?a=1"), "example.com");
  assert.equal(siteOf("http://localhost:3000/"), "localhost");
  for (const url of ["chrome://settings", "file:///C:/a.html", "about:blank", "", undefined]) assert.equal(siteOf(url), null);
  assert.deepEqual(normalizeSettings({}).autoSites, []);
  assert.deepEqual(normalizeSettings({ autoSites: "example.com" }).autoSites, []);
  assert.deepEqual(
    normalizeSettings({ autoSites: [" en.wikipedia.org ", "", "https://www.example.com/a/b", "example.com", "not a site", 7] }).autoSites,
    ["en.wikipedia.org", "example.com"],
  );
});
test("읽기 패널은 고르지 않으면 페이지 위에 뜬다", () => {
  assert.equal(normalizeSettings({}).panelPlace, "page");
  assert.equal(normalizeSettings({ panelPlace: "side" }).panelPlace, "side");
  assert.equal(normalizeSettings({ panelPlace: "left" }).panelPlace, "page");
});
test("하위 폴더 이름은 한 단계 이름으로 정리하고, 비면 기본값", () => {
  assert.equal(cleanFolderName("  읽은/글:모음. ", "x"), "읽은글모음");
  assert.equal(cleanFolderName("../..", "x"), "x");
  assert.equal(cleanFolderName(42, "x"), "x");
  assert.equal(normalizeSettings({ notesFolder: "Clips" }).notesFolder, "Clips");
  assert.equal(normalizeSettings({}).notesFolder, DEFAULT_SETTINGS.notesFolder);
});
