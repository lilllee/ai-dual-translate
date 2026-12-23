// 답에 섞여 든 다른 나라 말을 찾아 고친다. 작은 모델은 한국어로 쓰다가 "자신만큼 giỏi한 엔지니어"처럼 엉뚱한 언어의 낱말을 끼워 넣는다.
// 프롬프트로 막아 보았지만 줄지 않았다. 그래서 다 받은 뒤에 찾아서, 그 조각만 다시 쓰게 한다.
// 글자의 종류로만 가린다: 쓰는 언어에 없는 글자이고 받은 글에도 없으면 모델이 지어 넣은 것이다. 영어 낱말은 가리지 않는다 (이름과 용어가 많다).
import { buildCorrectionMessages } from "./prompts.js";

const HAN = "\\p{Script=Han}";
const KANA = "\\p{Script=Hiragana}\\p{Script=Katakana}";
const HANGUL = "\\p{Script=Hangul}";
const REST = "\\p{Script=Cyrillic}\\p{Script=Arabic}\\p{Script=Hebrew}\\p{Script=Thai}\\p{Script=Devanagari}\\p{Script=Bengali}\\p{Script=Tamil}\\p{Script=Armenian}\\p{Script=Georgian}";
const VIETNAMESE = "\\u0102\\u0103\\u0110\\u0111\\u01A0\\u01A1\\u01AF\\u01B0\\u1EA0-\\u1EF9"; // 로마자 가운데 베트남어에만 쓰는 것
const LATIN = "\\p{Script=Latin}\\p{M}";
// 그 언어로 쓴 글에 나오면 이상한 글자. 그리스 글자는 수식에 쓰므로 넣지 않는다.
const LATIN_TEXT = HAN + KANA + HANGUL + REST;
const STRANGE = {
  ko: HAN + KANA + REST,
  ja: HANGUL + REST,
  "zh-CN": HANGUL + KANA + REST,
  "zh-TW": HANGUL + KANA + REST,
  en: LATIN_TEXT,
  es: LATIN_TEXT,
  fr: LATIN_TEXT,
  de: LATIN_TEXT,
};
const UNSPACED = ["ja", "zh-CN", "zh-TW"]; // 띄어 쓰지 않는 언어: 조각을 앞뒤로 넓히면 문장 전체가 된다
const MAX_PIECES = 12; // 이보다 많으면 낱말이 섞인 것이 아니라 답 전체가 다른 언어다

const foldSource = (source) => String(source ?? "").normalize("NFC").toLowerCase();

// 한 줄에서 섞인 말이 든 조각들: [{ start, end, piece }]. 조각은 앞뒤에 붙은 글자까지다 ("그任何时候도").
function strayPieces(line, given, code) {
  if (!STRANGE[code]) return [];
  const word = `(?:[${STRANGE[code]}]+|[${LATIN}]*[${VIETNAMESE}][${LATIN}]*)`;
  const [before, after] = UNSPACED.includes(code) ? ["", ""] : ["[\\p{L}\\p{N}\\p{M}]*?", "[\\p{L}\\p{N}\\p{M}]*"];
  return [...line.matchAll(new RegExp(before + word + after, "gu"))]
    .filter(([piece]) => piece.match(new RegExp(word, "gu")).some((found) => !given.includes(found.toLowerCase())))
    .map((match) => ({ start: match.index, end: match.index + match[0].length, piece: match[0] }));
}

// 답에서 섞인 말이 든 조각들: [{ index: 줄 번호, line, start, end, piece }]. 인용(">")은 원문이고 코드 블록은 코드라서 보지 않는다.
export function findStray(answer, source, code) {
  const given = foldSource(source);
  let fenced = false;
  return String(answer ?? "")
    .split("\n")
    .flatMap((line, index) => {
      if (/^\s*(`{3,}|~{3,})/.test(line)) fenced = !fenced;
      if (fenced || /^\s*>/.test(line)) return [];
      return strayPieces(line, given, code).map((found) => ({ index, line, ...found }));
    });
}

// 다시 쓴 조각을 믿어도 되는가: 이상한 말이 없어졌고, 숫자가 그대로이고, 꾸밈 표시나 설명이 붙지 않았다.
function isFix(before, after, given, code) {
  const numbers = (text) => (text.match(/\d+/g) ?? []).join(" ");
  return (
    !!after &&
    strayPieces(after, given, code).length === 0 &&
    numbers(after) === numbers(before) &&
    !/[*_`<>[\]:：]/.test(after) &&
    after.length <= before.length * 3 + 10
  );
}

// 섞인 말이 든 조각만 모델에게 다시 쓰게 한다 (한 번). 고치지 못한 것은 그대로 둔다.
// ask: 메시지를 받아 모델의 답을 돌려주는 함수
export async function repairStray(answer, { source, language, ask }) {
  const text = String(answer).normalize("NFC");
  const found = findStray(text, source, language.code);
  if (found.length === 0 || found.length > MAX_PIECES) return answer;
  let reply;
  try {
    reply = await ask(buildCorrectionMessages(found, language.name));
  } catch {
    return answer; // 답은 이미 다 받았다: 고치지 못해도 보여 준다
  }
  const fixes = new Map([...String(reply).matchAll(/^\s*(\d+)[.)]\s*(.*\S)/gm)].map((match) => [Number(match[1]), match[2]]));
  const given = foldSource(source);
  const lines = text.split("\n");
  // 뒤에서부터 바꾼다: 앞을 먼저 바꾸면 같은 줄의 뒤쪽 자리가 밀린다.
  for (let i = found.length - 1; i >= 0; i--) {
    const { index, start, end, piece } = found[i];
    const fixed = fixes.get(i + 1);
    if (isFix(piece, fixed, given, language.code)) lines[index] = lines[index].slice(0, start) + fixed + lines[index].slice(end);
  }
  return lines.join("\n");
}
