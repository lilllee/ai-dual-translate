import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanGlossary, formatGlossary, parseGlossary, termsIn } from "../lib/glossary.js";
import { buildMessages, buildReadMessages } from "../lib/prompts.js";
import { readKey, translationKey } from "../lib/cache.js";
import { normalizeSettings } from "../lib/settings.js";

// 용어집 (lib/glossary.js)

const names = (terms) => terms.map(({ from }) => from).join();
const LIST = parseGlossary("agent = 에이전트\ncontext window = 컨텍스트 창\nRAG=검색 증강 생성\nC++\n推論 = 추론");

test("한 줄에 하나씩 적은 것을 읽는다. 번역어가 없으면 원어 그대로 둔다", () => {
  assert.deepEqual(parseGlossary("  agent =  에이전트 \r\n\n = 빈 것\nKubernetes\nHTTPS =\na = b = c\nAgent = 대리인"), [
    { from: "Agent", to: "대리인" },
    { from: "Kubernetes", to: "Kubernetes" },
    { from: "HTTPS", to: "HTTPS" },
    { from: "a", to: "b = c" },
  ]);
  assert.equal(formatGlossary(LIST), "agent = 에이전트\ncontext window = 컨텍스트 창\nRAG = 검색 증강 생성\nC++\n推論 = 추론");
  assert.deepEqual(parseGlossary(formatGlossary(LIST)), LIST);
});

test("설정에 남은 이상한 값은 버린다", () => {
  assert.deepEqual(cleanGlossary("agent"), []);
  assert.deepEqual(cleanGlossary([null, 3, { from: 7 }, { from: "a\nb", to: ["x"] }]), [{ from: "a b", to: "a b" }]);
  assert.deepEqual(normalizeSettings({}).glossary, []);
  assert.deepEqual(normalizeSettings({ glossary: LIST }).glossary, LIST);
});

test("글에 나온 용어만 고른다", () => {
  assert.equal(names(termsIn(LIST, "Agents fill the <t1>context</t1>\nwindow quickly.")), "agent,context window");
  assert.equal(names(termsIn(LIST, "Storage and reagents.")), ""); // 다른 낱말의 일부
  assert.equal(names(termsIn(LIST, "Written in C++, with rag.")), "RAG,C++");
  assert.equal(names(termsIn(LIST, "大規模推論の話")), "推論");
  assert.deepEqual(termsIn([], "agent"), []);
  assert.deepEqual(termsIn(undefined, "agent"), []);
});

test("용어가 있을 때만 프롬프트에 붙는다", () => {
  const terms = termsIn(LIST, "An agent.");
  const [system, user] = buildMessages(["An agent."], "Korean", { title: "T", terms });
  assert.match(system.content, /- agent → 에이전트$/);
  assert.ok(!user.content.includes("에이전트"));
  assert.deepEqual(buildMessages(["Hi."], "Korean", { title: "T", terms: [] }), buildMessages(["Hi."], "Korean", { title: "T" }));
  const request = { mode: "summary", article: { title: "T", text: "An agent." } };
  assert.match(buildReadMessages(request, "Korean", { terms })[0].content, /- agent → 에이전트$/);
  assert.deepEqual(buildReadMessages(request, "Korean", { terms: [] }), buildReadMessages(request, "Korean"));
});

test("용어를 바꾸면 그 용어가 든 글만 새로 받는다", async () => {
  const service = { apiUrl: "http://a.test/v1", model: "m" };
  const language = { code: "ko", name: "Korean" };
  const plain = await translationKey(service, language, "An agent.");
  assert.equal(await translationKey(service, language, "An agent.", []), plain); // 용어가 없으면 전과 같은 키
  const one = await translationKey(service, language, "An agent.", [{ from: "agent", to: "에이전트" }]);
  assert.notEqual(one, plain);
  assert.notEqual(await translationKey(service, language, "An agent.", [{ from: "agent", to: "대리인" }]), one);
  const request = { mode: "summary", article: { title: "T", text: "An agent." } };
  assert.equal(await readKey(service, language, request, []), await readKey(service, language, request));
  assert.notEqual(await readKey(service, language, request, [{ from: "agent", to: "에이전트" }]), await readKey(service, language, request));
});
