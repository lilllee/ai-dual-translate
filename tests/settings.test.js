import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, defaultsFrom, endpoints, fetchModels, normalizeSettings, resolveService } from "../lib/settings.js";

const REQUEST = { requestTimeoutMs: 1000, retry: 1, retryDelayMs: 0 };
const server = (over = {}) => ({
  id: "proxy",
  name: "구독 프록시",
  baseUrl: "http://127.0.0.1:8317/v1",
  apiKey: "my-key",
  body: {},
  models: [],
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

test("저장된 설정이 없으면 기본값: 로컬 LLM 과 구독 프록시가 목록에 있고, 모델은 아직 고르지 않았다", () => {
  const settings = normalizeSettings(undefined);
  assert.deepEqual(settings, DEFAULT_SETTINGS);
  assert.deepEqual(settings.servers.map((s) => s.baseUrl), ["http://127.0.0.1:8000/v1", "http://127.0.0.1:8317/v1"]);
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
