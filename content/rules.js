// 무엇을 번역할지 판정하는 순수 함수 모음.
// content script(일반 스크립트)와 node 테스트가 함께 쓰므로 import/export 없이 전역에 올린다.
(() => {
  const LETTER = /\p{L}/gu;
  const WORD_CHAR = /[\p{L}\p{N}]/gu;
  const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
  const HANGUL = /\p{Script=Hangul}/gu;
  const HAN = /\p{Script=Han}/gu;
  const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;

  const count = (text, regex) => (text.match(regex) || []).length;

  // 이미 번역할 언어로 쓰인 글인가. 글자 종류로 가릴 수 있는 언어만 판정한다 (한국어·일본어·중국어).
  // 영어·프랑스어처럼 같은 글자를 쓰는 언어는 가릴 수 없어 모두 보낸다: 모델이 같은 글을 돌려주면 붙이지 않는다 (isSameText).
  function isTargetLanguage(text, letters, rules) {
    const share = (regex) => count(text, regex) / letters > rules.targetScriptRatio;
    switch (String(rules.targetLanguage ?? "").split("-")[0]) {
      case "ko":
        return share(HANGUL);
      case "ja": // 한자만 있으면 중국어일 수 있다 → 가나가 있어야 일본어
        return count(text, KANA) > 0 && share(CJK);
      case "zh": // 가나가 섞였으면 일본어
        return count(text, KANA) === 0 && share(HAN);
      default:
        return false;
    }
  }

  // 글자 종류로 가릴 수 없는 언어(영어·스페인어·프랑스어·독일어 등)가 번역할 언어일 때만
  // 브라우저의 언어 감지(chrome.i18n.detectLanguage)에 물어본다. 한국어·일본어·중국어는 위의 판정으로 충분하다.
  function needsLanguageDetection(targetLanguage) {
    const base = String(targetLanguage ?? "").split("-")[0];
    return !!base && !["ko", "ja", "zh"].includes(base);
  }

  // 감지 결과({ isReliable, languages: [{ language, percentage }] })가 "이미 번역할 언어로 쓴 글"이라고 하는가.
  // 틀리게 건너뛰면 번역이 빠지므로 확실할 때만 그렇다고 한다: 감지가 믿을 만하고, 그 언어가 글의 대부분일 때.
  // (짧은 제목이나 명령줄은 "믿을 만하지 않음"으로 나온다 → 지금처럼 모델에 보낸다.)
  function isDetectedAsTarget(detection, targetLanguage, minPercentage = 80) {
    if (!detection?.isReliable || !Array.isArray(detection.languages)) return false;
    const top = detection.languages.reduce((best, entry) => (!best || entry.percentage > best.percentage ? entry : best), null);
    if (!top || top.percentage < minPercentage) return false;
    const base = (code) => String(code ?? "").toLowerCase().split("-")[0];
    return base(top.language) === base(targetLanguage);
  }

  function shouldTranslateText(text, { isHeading }, rules) {
    const letters = count(text, LETTER);
    if (letters === 0) return false;

    if (isTargetLanguage(text, letters, rules)) return false;

    return isHeading || isSentenceLength(text, rules);
  }

  function isSentenceLength(text, rules) {
    if (count(text, CJK) >= rules.cjkMinChars) return true;
    const trimmed = text.trim();
    return trimmed.split(/\s+/).length >= rules.minWords || trimmed.length >= rules.minChars;
  }

  // 짧은 링크 여러 개가 글자의 대부분인 줄(메뉴, "작성자 · 3시간 전 · 댓글 12개" 같은 부가 정보)은
  // 본문이 아니다. 문장 길이의 링크가 있거나(기사 제목 링크) 문장부호로 끝나면 본문으로 본다.
  function isNavLike(text, linkTexts, rules) {
    if (linkTexts.length < 2) return false;
    if (/[.!?。！？]["'”’)\]]*$/.test(text.trim())) return false;
    if (linkTexts.some((link) => isSentenceLength(link, rules))) return false;
    const ratio = count(linkTexts.join(""), WORD_CHAR) / (count(text, WORD_CHAR) || 1);
    return ratio > 0.8 || (linkTexts.length >= 3 && ratio > 0.6);
  }

  function groupBlocks(items, { maxBlocksPerRequest, maxCharsPerRequest }) {
    const groups = [];
    let current = [];
    let chars = 0;
    for (const item of items) {
      const full = current.length >= maxBlocksPerRequest;
      const overflow = current.length > 0 && chars + item.text.length > maxCharsPerRequest;
      if (full || overflow) {
        groups.push(current);
        current = [];
        chars = 0;
      }
      current.push(item);
      chars += item.text.length;
    }
    if (current.length > 0) groups.push(current);
    return groups;
  }

  // 다음에 보낼 묶음: 지금 화면에 보이는 것 가운데 맨 위, 없으면 화면에서 가장 가까운 것.
  // places: 묶음마다 [{ top, bottom }] (화면 맨 위가 0) 또는 null (페이지에서 사라진 문단), height: 화면 높이
  function nearestGroup(places, height) {
    const away = ({ top, bottom }) => (bottom < 0 ? -bottom : Math.max(0, top - height));
    let best = 0;
    places.forEach((place, index) => {
      if (!place) return;
      const now = places[best];
      if (!now || away(place) < away(now) || (away(place) === away(now) && place.top < now.top)) best = index;
    });
    return best;
  }

  // 모델이 고유명사 등을 그대로 돌려준 경우: 같은 줄을 두 번 보여 줄 필요가 없다.
  function isSameText(original, translation) {
    const fold = (text) => text.replace(/\s+/g, " ").trim().toLowerCase();
    return fold(original) === fold(translation);
  }

  // 번역문에 쓸 글자 색. parts = 블록 안 글자 조각들 { color, chars, inLink }.
  // 링크 밖 글자가 어느 정도(20% 이상) 있으면 그중 가장 많은 색 = 본문색.
  // 글자가 거의 전부 링크면(기사 제목 링크) 전체에서 가장 많은 색.
  function pickTextColor(parts) {
    const total = parts.reduce((sum, part) => sum + part.chars, 0);
    if (total === 0) return "";
    const plain = parts.filter((part) => !part.inLink);
    const plainChars = plain.reduce((sum, part) => sum + part.chars, 0);
    const pool = plainChars / total >= 0.2 ? plain : parts;

    const byColor = new Map();
    for (const part of pool) byColor.set(part.color, (byColor.get(part.color) || 0) + part.chars);
    return [...byColor.entries()].reduce((best, entry) => (entry[1] > best[1] ? entry : best), ["", 0])[0];
  }

  globalThis.__dualtrRules = {
    shouldTranslateText,
    needsLanguageDetection,
    isDetectedAsTarget,
    isNavLike,
    groupBlocks,
    nearestGroup,
    isSameText,
    pickTextColor,
  };
})();
