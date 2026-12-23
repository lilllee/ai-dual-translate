import { test } from "node:test";
import assert from "node:assert/strict";
import "../content/rules.js";

const { shouldTranslateText, isNavLike, groupBlocks, nearestGroup } = globalThis.__dualtrRules;

const RULES = { minWords: 4, minChars: 24, cjkMinChars: 8, targetLanguage: "ko", targetScriptRatio: 0.5 };

test("문장 길이의 본문은 번역 대상이다", () => {
  assert.equal(shouldTranslateText("The quick brown fox jumps over the lazy dog.", { isHeading: false }, RULES), true);
});

test("메뉴처럼 짧은 글씨는 번역하지 않는다", () => {
  assert.equal(shouldTranslateText("Sign in", { isHeading: false }, RULES), false);
  assert.equal(shouldTranslateText("Pricing", { isHeading: false }, RULES), false);
});

test("단어가 4개 미만이어도 24자 이상이면 번역한다", () => {
  assert.equal(shouldTranslateText("Internationalization considerations", { isHeading: false }, RULES), true);
});

test("단어 4개면 24자 미만이어도 번역한다", () => {
  assert.equal(shouldTranslateText("I am on it", { isHeading: false }, RULES), true);
});

test("제목은 짧아도 번역한다", () => {
  assert.equal(shouldTranslateText("Introduction", { isHeading: true }, RULES), true);
});

test("글자가 없는 블록은 제목이어도 번역하지 않는다", () => {
  assert.equal(shouldTranslateText("2024-12-02 · 14:30 · $1,299.00 (12%)", { isHeading: false }, RULES), false);
  assert.equal(shouldTranslateText("1.2.3", { isHeading: true }, RULES), false);
});

test("이미 한국어인 블록은 번역하지 않는다", () => {
  assert.equal(shouldTranslateText("오늘 서울의 날씨는 맑고 기온은 영하 2도입니다.", { isHeading: false }, RULES), false);
  assert.equal(shouldTranslateText("소개", { isHeading: true }, RULES), false);
});

test("한글이 조금 섞인 영어 문장은 번역한다", () => {
  assert.equal(
    shouldTranslateText("The Korean word 김치 refers to a traditional fermented vegetable dish.", { isHeading: false }, RULES),
    true,
  );
});

test("띄어쓰기 없는 일본어·중국어 문장은 8자 이상이면 번역한다", () => {
  assert.equal(shouldTranslateText("今日は天気がいいですね。", { isHeading: false }, RULES), true);
  assert.equal(shouldTranslateText("登录", { isHeading: false }, RULES), false);
});

// isNavLike(블록 글자, 블록 안 링크들의 글자, 규칙) — 실제 사이트에서 본 줄들로 검사한다.
test("짧은 링크만 늘어선 줄은 메뉴로 본다 (구분 기호가 섞여도)", () => {
  assert.equal(
    isNavLike(
      "Hacker News new | past | comments | ask | show | jobs | submit",
      ["Hacker News", "new", "past", "comments", "ask", "show", "jobs", "submit"],
      RULES,
    ),
    true,
  );
  assert.equal(isNavLike("Latest news World affairs Technology Science", ["Latest news", "World affairs", "Technology", "Science"], RULES), true);
});

test("짧은 링크가 대부분인 부가 정보 줄도 본문이 아니다", () => {
  assert.equal(
    isNavLike("1332 points by mtw14 13 hours ago | 543 comments", ["mtw14", "13 hours ago", "543 comments"], RULES),
    true,
  );
});

test("문장 길이의 링크가 있으면(기사 제목 + 출처 링크) 메뉴가 아니다", () => {
  assert.equal(
    isNavLike(
      "Amazon Ergo: A fast, cost-effective open-weights model (aboutamazon.com)",
      ["Amazon Ergo: A fast, cost-effective open-weights model", "aboutamazon.com"],
      RULES,
    ),
    false,
  );
});

test("링크가 일부만 섞인 문단은 메뉴가 아니다", () => {
  assert.equal(
    isNavLike(
      "See Web workers for general information about worker types and use cases",
      ["Web workers", "worker types", "use cases"],
      RULES,
    ),
    false,
  );
});

test("링크가 많아도 마침표로 끝나는 문장은 메뉴가 아니다", () => {
  assert.equal(
    isNavLike("Paris is the capital and largest city of France.", ["Paris", "capital", "largest city", "France"], RULES),
    false,
  );
});

test("링크가 하나뿐인 블록은 메뉴가 아니다", () => {
  assert.equal(isNavLike("Read the docs", ["Read the docs"], RULES), false);
});

test("블록을 최대 개수 단위로 순서대로 묶는다", () => {
  const items = ["a", "b", "c", "d", "e"].map((text) => ({ text }));
  const groups = groupBlocks(items, { maxBlocksPerRequest: 2, maxCharsPerRequest: 1000 });
  assert.deepEqual(
    groups.map((g) => g.map((i) => i.text)),
    [["a", "b"], ["c", "d"], ["e"]],
  );
});

test("글자 수 합계가 한도를 넘으면 다음 묶음으로 넘긴다", () => {
  const items = ["aaaa", "bbbb", "cc"].map((text) => ({ text }));
  const groups = groupBlocks(items, { maxBlocksPerRequest: 4, maxCharsPerRequest: 6 });
  assert.deepEqual(
    groups.map((g) => g.map((i) => i.text)),
    [["aaaa"], ["bbbb", "cc"]],
  );
});

test("한도보다 긴 블록 하나는 버리지 않고 단독 묶음으로 보낸다", () => {
  const items = ["aa", "bbbbbbbbbb", "cc"].map((text) => ({ text }));
  const groups = groupBlocks(items, { maxBlocksPerRequest: 4, maxCharsPerRequest: 5 });
  assert.deepEqual(
    groups.map((g) => g.map((i) => i.text)),
    [["aa"], ["bbbbbbbbbb"], ["cc"]],
  );
});

test("빈 목록은 묶음이 없다", () => {
  assert.deepEqual(groupBlocks([], { maxBlocksPerRequest: 4, maxCharsPerRequest: 10 }), []);
});

const { isSameText } = globalThis.__dualtrRules;

test("번역 결과가 원문과 같으면(고유명사 제목 등) 같은 글로 본다", () => {
  assert.equal(isSameText("Service Worker API", "Service Worker API"), true);
});

test("공백·대소문자만 다른 것도 같은 글로 본다", () => {
  assert.equal(isSameText("Service  Worker\nAPI", " service worker api "), true);
});

test("실제로 번역된 글은 같은 글이 아니다", () => {
  assert.equal(isSameText("Getting started", "시작하기"), false);
});

const { pickTextColor } = globalThis.__dualtrRules;
const BLACK = "rgb(0, 0, 0)";
const GRAY = "rgb(130, 130, 130)";
const BLUE = "rgb(0, 0, 238)";

test("번역문 색: 링크가 섞인 문장은 링크 색이 아니라 본문 글자 색을 쓴다", () => {
  // "Not to be confused with [Transliteration] or [Word-sense disambiguation]." — 링크 글자가 더 많아도 본문색
  const parts = [
    { color: BLACK, chars: 24, inLink: false },
    { color: BLUE, chars: 15, inLink: true },
    { color: BLACK, chars: 4, inLink: false },
    { color: BLUE, chars: 25, inLink: true },
    { color: BLACK, chars: 1, inLink: false },
  ];
  assert.equal(pickTextColor(parts), BLACK);
});

test("번역문 색: 글자가 거의 전부 링크인 제목 줄은 그 링크 색을 쓴다", () => {
  // "[Amazon Ergo: A fast ... model] ([aboutamazon.com])" — 블록 기본색(회색)은 괄호뿐
  const parts = [
    { color: BLACK, chars: 54, inLink: true },
    { color: GRAY, chars: 2, inLink: false },
    { color: GRAY, chars: 15, inLink: true },
    { color: GRAY, chars: 1, inLink: false },
  ];
  assert.equal(pickTextColor(parts), BLACK);
});

test("번역문 색: 본문 글자 색이 여러 가지면 글자가 가장 많은 색", () => {
  const parts = [
    { color: GRAY, chars: 10, inLink: false },
    { color: BLACK, chars: 80, inLink: false },
  ];
  assert.equal(pickTextColor(parts), BLACK);
});

test("번역문 색: 글자가 없으면 색을 정하지 않는다", () => {
  assert.equal(pickTextColor([]), "");
});

// ---------- 번역할 언어가 한국어가 아닐 때 ----------

const to = (targetLanguage) => ({ ...RULES, targetLanguage });
const JAPANESE = "今日は天気がいいですね。散歩に行きましょう。";
const CHINESE = "今天天气很好，我们去公园散步吧。";
const ENGLISH = "The service worker is the extension's event handler.";

test("일본어로 번역할 때: 일본어 글은 건너뛰고, 중국어·영어·한국어 글은 번역한다", () => {
  assert.equal(shouldTranslateText(JAPANESE, { isHeading: false }, to("ja")), false);
  assert.equal(shouldTranslateText(CHINESE, { isHeading: false }, to("ja")), true); // 가나가 없으면 일본어가 아니다
  assert.equal(shouldTranslateText(ENGLISH, { isHeading: false }, to("ja")), true);
  assert.equal(shouldTranslateText("오늘 서울의 날씨는 맑고 기온은 영하 2도입니다.", { isHeading: false }, to("ja")), true);
});

test("중국어로 번역할 때: 중국어 글은 건너뛰고, 일본어 글은 번역한다 (간체·번체 모두)", () => {
  for (const code of ["zh-CN", "zh-TW"]) {
    assert.equal(shouldTranslateText(CHINESE, { isHeading: false }, to(code)), false, code);
    assert.equal(shouldTranslateText(JAPANESE, { isHeading: false }, to(code)), true, code); // 가나가 있으면 중국어가 아니다
    assert.equal(shouldTranslateText(ENGLISH, { isHeading: false }, to(code)), true, code);
  }
});

test("영어처럼 글자만으로 가릴 수 없는 언어는 모두 보낸다 (같은 글이 돌아오면 붙이지 않는다)", () => {
  assert.equal(shouldTranslateText(ENGLISH, { isHeading: false }, to("en")), true);
  assert.equal(shouldTranslateText("Le service worker est le gestionnaire d'événements.", { isHeading: false }, to("en")), true);
  assert.equal(shouldTranslateText(JAPANESE, { isHeading: false }, to("fr")), true);
});

// ---------- 브라우저의 언어 감지 (chrome.i18n.detectLanguage) ----------
// 영어·스페인어처럼 글자 종류로 가릴 수 없는 언어가 번역할 언어일 때, 이미 그 언어인 문단을 보내지 않는다.

const { needsLanguageDetection, isDetectedAsTarget } = globalThis.__dualtrRules;
const detected = (isReliable, ...languages) => ({
  isReliable,
  languages: languages.map(([language, percentage]) => ({ language, percentage })),
});

test("글자 종류로 가릴 수 없는 언어만 언어 감지를 쓴다", () => {
  for (const code of ["en", "es", "fr", "de"]) assert.equal(needsLanguageDetection(code), true, code);
  for (const code of ["ko", "ja", "zh-CN", "zh-TW", undefined, ""]) assert.equal(needsLanguageDetection(code), false, String(code));
});

test("감지가 믿을 만하고 번역할 언어와 같으면 이미 그 언어인 글이다", () => {
  assert.equal(isDetectedAsTarget(detected(true, ["en", 100]), "en"), true);
  assert.equal(isDetectedAsTarget(detected(true, ["es", 97]), "es"), true);
});

test("다른 언어로 감지되면 번역한다", () => {
  assert.equal(isDetectedAsTarget(detected(true, ["es", 100]), "en"), false);
});

test("믿을 만하지 않은 감지(짧은 제목, 명령줄)로는 건너뛰지 않는다", () => {
  assert.equal(isDetectedAsTarget(detected(false, ["en", 100]), "en"), false);
});

test("다른 언어가 많이 섞인 글은 건너뛰지 않는다", () => {
  assert.equal(isDetectedAsTarget(detected(true, ["en", 62], ["es", 37]), "en"), false);
  assert.equal(isDetectedAsTarget(detected(true, ["es", 12], ["en", 88]), "en"), true); // 순서와 상관없이 가장 많은 언어
});

test("다음에 보낼 묶음: 화면에 보이는 것 가운데 맨 위, 없으면 가장 가까운 것", () => {
  const at = (top) => ({ top, bottom: top + 50 });
  assert.equal(nearestGroup([at(-900), at(400), at(100), at(900)], 800), 2);
  assert.equal(nearestGroup([at(-900), at(-300), at(1500)], 800), 1); // 위로 250, 아래로 700
  assert.equal(nearestGroup([null, at(5000)], 800), 1); // 사라진 문단은 맨 뒤로
  assert.equal(nearestGroup([null, null], 800), 0);
  assert.equal(nearestGroup([at(100), at(100)], 800), 0); // 같으면 먼저 묶인 것
});

test("감지 결과가 없거나 모양이 다르면 건너뛰지 않는다", () => {
  for (const value of [undefined, null, {}, { isReliable: true }, detected(true), { isReliable: true, languages: "en" }]) {
    assert.equal(isDetectedAsTarget(value, "en"), false);
  }
});

test("지역이 붙은 표시는 같은 언어로 본다", () => {
  assert.equal(isDetectedAsTarget(detected(true, ["en", 100]), "en-GB"), true);
  assert.equal(isDetectedAsTarget(detected(true, ["pt-BR", 100]), "pt"), true);
});
