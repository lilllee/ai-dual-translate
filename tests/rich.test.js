import { test } from "node:test";
import assert from "node:assert/strict";
import "../content/rich.js";

const { parseTagged, stripTags } = globalThis.__dualtrRich;

const t = (text) => ({ text });
const el = (id, ...children) => ({ id, children });

test("표시가 없는 번역문은 글자 하나로 읽는다", () => {
  assert.deepEqual(parseTagged("시작하기", []), [t("시작하기")]);
});

test("표시로 감싼 부분은 그 번호의 요소가 된다", () => {
  assert.deepEqual(parseTagged("서비스 워커는 <t1>이벤트 핸들러</t1>입니다.", [1]), [
    t("서비스 워커는 "),
    el(1, t("이벤트 핸들러")),
    t("입니다."),
  ]);
});

test("번역하며 순서가 바뀐 표시도 받아들인다", () => {
  assert.deepEqual(parseTagged("<t2>언어</t2>에서 <t1>번역</t1>이란", [1, 2]), [
    el(2, t("언어")),
    t("에서 "),
    el(1, t("번역")),
    t("이란"),
  ]);
});

test("겹쳐 감싼 표시는 안쪽 요소로 읽는다", () => {
  assert.deepEqual(parseTagged("<t1><t2>참고:</t2></t1> 본문", [1, 2]), [el(1, el(2, t("참고:"))), t(" 본문")]);
});

test("모델이 표시 하나를 빠뜨려도 나머지는 살린다", () => {
  assert.deepEqual(parseTagged("<t1>전사</t1>와 혼동하지 마십시오.", [1, 2]), [el(1, t("전사")), t("와 혼동하지 마십시오.")]);
});

test("원문에 없던 번호가 나오면 해석을 포기한다", () => {
  assert.equal(parseTagged("<t3>엉뚱한</t3> 표시", [1, 2]), null);
});

test("닫히지 않은 표시가 있으면 해석을 포기한다", () => {
  assert.equal(parseTagged("<t1>닫히지 않음", [1]), null);
});

test("열지 않고 닫은 표시가 있으면 해석을 포기한다", () => {
  assert.equal(parseTagged("닫기만</t1> 있음", [1]), null);
});

test("엇갈려 닫힌 표시는 해석을 포기한다", () => {
  assert.equal(parseTagged("<t1>가<t2>나</t1>다</t2>", [1, 2]), null);
});

test("같은 번호가 두 번 나오면 해석을 포기한다", () => {
  assert.equal(parseTagged("<t1>가</t1> <t1>나</t1>", [1]), null);
});

test("표시만 걷어내면 일반 글이 된다", () => {
  assert.equal(stripTags("<t1><t2>참고:</t2></t1> <t3>저장소</t3>를 쓰세요."), "참고: 저장소를 쓰세요.");
});

test("표시가 아닌 꺾쇠는 걷어내지 않는다", () => {
  assert.equal(stripTags("a < b 이고 <table> 은 그대로"), "a < b 이고 <table> 은 그대로");
});
