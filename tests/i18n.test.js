import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import "../content/i18n.js";

// 화면 문구. 브라우저 언어가 한국어면 한국어, 아니면 영어로 보여 준다.
const { MESSAGES, t, pick, setLanguage } = globalThis.__dualtrI18n;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test("브라우저 언어가 한국어면 한국어, 그 밖에는 영어", () => {
  assert.equal(pick("ko"), "ko");
  assert.equal(pick("ko-KR"), "ko");
  assert.equal(pick("en-US"), "en");
  assert.equal(pick("ja"), "en");
  assert.equal(pick(undefined), "en");
});

test("문구에 값을 끼워 넣는다", () => {
  setLanguage("ko");
  assert.equal(t("errTimeout", { seconds: 120 }), "모델 서버가 120초 안에 응답하지 않았습니다.");
  setLanguage("en");
  assert.equal(t("errTimeout", { seconds: 120 }), "The model server did not respond within 120 seconds.");
});

test("끼워 넣는 값에 든 중괄호·달러 기호는 그대로 둔다", () => {
  setLanguage("en");
  assert.match(t("errHttp", { status: 500, detail: "bad {status} $& $1" }), /bad \{status\} \$& \$1$/);
});

test("없는 문구는 이름을 그대로 돌려준다 (화면이 비지 않게)", () => {
  assert.equal(t("noSuchKey"), "noSuchKey");
});

test("한국어와 영어에 같은 문구가 있고, 끼워 넣는 자리도 같다", () => {
  assert.deepEqual(Object.keys(MESSAGES.ko).sort(), Object.keys(MESSAGES.en).sort());
  for (const key of Object.keys(MESSAGES.en)) {
    assert.deepEqual(placeholders(MESSAGES.ko[key]), placeholders(MESSAGES.en[key]), key);
    assert.ok(MESSAGES.ko[key].trim() && MESSAGES.en[key].trim(), key);
  }
});

// 코드에서 쓰는 문구 이름: t("이름"), data-i18n="이름", data-i18n-속성="이름"
const SOURCES = ["background.js", ...["lib", "content", "popup", "options", "pdf"].flatMap((dir) => readdirSync(join(ROOT, dir)).map((f) => `${dir}/${f}`))].filter(
  (path) => /\.(js|html)$/.test(path) && path !== "content/i18n.js",
);
const used = new Set(
  SOURCES.flatMap((path) => [...read(path).matchAll(/\bt\(\s*"(\w+)"|data-i18n(?:-[a-z-]+)?="(\w+)"/g)].map((m) => m[1] ?? m[2])),
);

test("코드에서 쓰는 문구는 모두 표에 있다", () => {
  const missing = [...used].filter((key) => !(key in MESSAGES.en));
  assert.deepEqual(missing, []);
});

test("표에만 있고 쓰이지 않는 문구는 없다", () => {
  const unused = Object.keys(MESSAGES.en).filter((key) => !used.has(key));
  assert.deepEqual(unused, []);
});

test("화면 문구를 코드에 한국어로 직접 적지 않는다", () => {
  // 주석을 걷어 낸 뒤 한글이 남으면 문구 표를 거치지 않은 것이다.
  const stripped = (source) =>
    source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  // 언어 이름, 한국어 소제목, 노트 안의 한국어 이름표 (화면이 아니라 번역할 언어를 따르는 글이다), 노트를 둘 폴더의 처음 이름 (화면 문구가 아니라 폴더 이름이다),
  // 페이지에서 댓글 묶음의 제목을 알아보는 말
  const allowed = {
    "lib/config.js": /label: "[^"]*"/g,
    "lib/prompts.js": /Korean: \{[\s\S]*?\}/g,
    "content/article.js": /const COMMENTS_(SURE|MAYBE) =\s*\/.*\/;/g,
    "content/notes.js": /Korean: \{[^\n]*\}/g,
    "lib/settings.js": /"읽은 글"/g,
  };
  for (const path of SOURCES) {
    let source = stripped(read(path));
    if (allowed[path]) source = source.replace(allowed[path], "");
    const lines = source.split("\n").filter((line) => /[가-힣]/.test(line));
    assert.deepEqual(lines, [], path);
  }
});

// manifest.json 의 이름·설명·단축키 설명은 브라우저가 _locales 에서 읽는다.
test("manifest 가 쓰는 문구가 _locales 의 두 언어에 모두 있다", () => {
  const manifest = read("manifest.json");
  assert.equal(JSON.parse(manifest).default_locale, "en");
  const wanted = [...manifest.matchAll(/__MSG_(\w+)__/g)].map((m) => m[1]).sort();
  assert.ok(wanted.length >= 5, "이름·설명·단축키 설명");
  for (const locale of ["en", "ko"]) {
    const messages = JSON.parse(read(`_locales/${locale}/messages.json`));
    assert.deepEqual(Object.keys(messages).sort(), wanted, locale);
    for (const key of wanted) assert.ok(messages[key].message.trim(), `${locale}/${key}`);
  }
});

test("브라우저가 받는 길이 제한을 넘지 않는다 (이름 75자, 설명 132자)", () => {
  for (const locale of ["en", "ko"]) {
    const messages = JSON.parse(read(`_locales/${locale}/messages.json`));
    assert.ok(messages.extName.message.length <= 75, `${locale} 이름`);
    assert.ok(messages.extDescription.message.length <= 132, `${locale} 설명`);
  }
});
