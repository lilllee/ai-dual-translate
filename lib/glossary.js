// 용어집: 어떤 말을 어떻게 옮길지 사용자가 정해 둔 목록 (설정 화면). 번역과 요약·묻기가 함께 쓴다.
// 목록을 통째로 보내지 않고 그 글에 나온 용어만 보낸다: 지시가 짧게 남고, 글에 없는 용어가 번역문에 끼어들 틈이 없다.
const MAX_ENTRIES = 300;
const MAX_LENGTH = 80; // 용어 하나의 글자 수
const MAX_SENT = 40; // 한 요청에 넣는 용어 수

const clean = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, MAX_LENGTH) : "");

// [{ from, to }]. 옮길 말이 비었으면 원어 그대로 둔다는 뜻이다. 같은 원어를 두 번 적었으면 나중 것.
export function cleanGlossary(raw) {
  if (!Array.isArray(raw)) return [];
  const terms = new Map();
  for (const entry of raw) {
    const from = clean(entry?.from);
    if (from) terms.set(from.toLowerCase(), { from, to: clean(entry.to) || from });
  }
  return [...terms.values()].slice(0, MAX_ENTRIES);
}

// 설정 화면의 글 상자: 한 줄에 "원어 = 번역어"
export const parseGlossary = (text) =>
  cleanGlossary(
    String(text ?? "")
      .split("\n")
      .map((line) => {
        const [from, ...to] = line.split("=");
        return { from, to: to.join("=") };
      }),
  );
export const formatGlossary = (glossary) => glossary.map(({ from, to }) => (to === from ? from : `${from} = ${to}`)).join("\n");

// 이 글에 나온 용어들. 띄어 쓰는 언어의 낱말은 다른 낱말의 일부("rag" 와 "storage")를 잡지 않게 앞뒤를 보고, 복수형은 함께 잡는다.
export function termsIn(glossary, text) {
  if (!glossary?.length) return [];
  const plain = String(text ?? "").replace(/<\/?t\d+>/g, "").replace(/\s+/g, " ");
  return glossary
    .filter(({ from }) => {
      const word = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const spaced = !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u.test(from);
      return new RegExp(spaced ? `(?<![\\p{L}\\p{N}])${word}(?:e?s)?(?![\\p{L}\\p{N}])` : word, "iu").test(plain);
    })
    .slice(0, MAX_SENT);
}
