// 번역 프롬프트.

export const SEPARATOR_LINE = "%%";
export const SEPARATOR = `\n\n${SEPARATOR_LINE}\n\n`;

const SYSTEM_TEMPLATE = `You translate web page text into {{to}} for a reader who is a native {{to}} speaker.

Rules:
1. Reply with the translation only. No notes, no explanations, no surrounding quotes.
2. The input may hold several paragraphs, separated by a line that contains only ${SEPARATOR_LINE}. Translate each paragraph on its own. Reply with exactly the same number of paragraphs, in the same order, separated by a line that contains only ${SEPARATOR_LINE}.
3. Never merge, split, skip or add paragraphs, even when a paragraph is short or looks incomplete.
4. Write natural, fluent {{to}}. Do not translate word by word.
5. Leave code, URLs, numbers and names of people, products and companies as they are when translating them would be wrong.
6. If a paragraph is already written in {{to}}, repeat it unchanged.
7. Some words are wrapped in numbered tags such as <t1>...</t1>. They mark links and emphasis. Keep every tag in your translation, with the same number, wrapped around the words that correspond to the original ones. Never drop, add, rename or translate a tag.`;

const USER_TEMPLATE = `Translate into {{to}}:\n\n{{text}}`;

export function buildMessages(texts, targetLanguageName) {
  // split/join을 써서 원문 안의 "$&" 같은 치환 패턴이 해석되지 않게 한다.
  const fill = (template, values) =>
    Object.entries(values).reduce((out, [key, value]) => out.split(`{{${key}}}`).join(value), template);
  return [
    { role: "system", content: fill(SYSTEM_TEMPLATE, { to: targetLanguageName }) },
    { role: "user", content: fill(USER_TEMPLATE, { to: targetLanguageName, text: texts.join(SEPARATOR) }) },
  ];
}
