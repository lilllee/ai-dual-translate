// 설정 화면: 번역할 언어를 고르고, 모델 서버(주소·키·추가 요청 값)를 등록한다. 모델 선택은 팝업에서 한다.
import { CONFIG } from "../lib/config.js";
import { fetchModels, loadDefaults, loadSettings, probeChat, saveSettings } from "../lib/settings.js";
import "../content/i18n.js"; // 화면 문구

const { t, localize } = globalThis.__dualtrI18n;

const list = document.querySelector("#servers");
const template = document.querySelector("#server-template");
const saved = document.querySelector("#saved");
const language = document.querySelector("#language");

localize(document);
localize(template.content);
// 처음 설치하면 background 가 ?welcome=1 을 붙여 이 화면을 연다.
document.querySelector("#welcome").hidden = !new URLSearchParams(location.search).has("welcome");

let settings = await loadSettings();
for (const { code, label } of CONFIG.languages) language.append(new Option(label, code));
render();
renderPresets();

document.querySelector("#reset").addEventListener("click", async () => {
  settings = structuredClone(await loadDefaults());
  render();
  say(t("defaultsLoaded"));
});
document.querySelector("#save").addEventListener("click", save);

function render() {
  language.value = settings.targetLanguage;
  list.textContent = "";
  settings.servers.forEach(addCard);
}

// "서버 추가": 흔히 쓰는 서버는 주소를 채워서 넣는다. 내 컴퓨터에서 지금 켜져 있는 서버에는 표시를 붙인다.
function renderPresets() {
  const box = document.querySelector("#presets");
  const button = (label) => {
    const node = document.createElement("button");
    node.type = "button";
    node.textContent = label;
    box.append(node);
    return node;
  };
  for (const preset of CONFIG.presets) {
    const node = button(preset.name);
    node.dataset.preset = preset.id;
    node.addEventListener("click", () => {
      const card = addCard({ ...preset, id: `${preset.id}-${Date.now()}`, apiKey: "", models: [] });
      card.scrollIntoView({ block: "nearest" });
      if (preset.needsKey) card.querySelector("[name=apiKey]").focus();
      else card.querySelector("[name=test]").click();
    });
    if (preset.needsKey) continue;
    fetchModels({ ...preset, apiKey: "", models: [] }, { timeoutMs: 1500 }).then(
      () => {
        node.dataset.running = "true";
        const mark = document.createElement("span");
        mark.className = "running";
        mark.textContent = t("presetRunning");
        node.append(" ", mark);
      },
      () => {}, // 켜져 있지 않다
    );
  }
  button(t("presetCustom")).addEventListener("click", () => {
    const card = addCard({ id: `server-${Date.now()}`, name: "", baseUrl: "", apiKey: "", body: {}, models: [] });
    card.querySelector("[name=name]").focus();
  });
}

function addCard(server) {
  const card = template.content.firstElementChild.cloneNode(true);
  card.dataset.id = server.id;
  const field = (name) => card.querySelector(`[name=${name}]`);
  field("name").value = server.name;
  field("baseUrl").value = server.baseUrl;
  field("apiKey").value = server.apiKey;
  field("models").value = server.models.join(", ");
  field("body").value = Object.keys(server.body).length ? JSON.stringify(server.body, null, 2) : "";

  field("remove").addEventListener("click", () => card.remove());
  field("test").addEventListener("click", async () => {
    const result = card.querySelector("[data-role=result]");
    result.className = "status";
    result.textContent = t("checking");
    let models;
    try {
      const current = read(card);
      models = await fetchModels(current);
      await probeChat(current); // 모델 목록은 주면서 요청은 막는 서버가 있다 (Ollama)
      result.classList.add("ok");
      result.textContent = t("testOk", { count: models.length });
    } catch (err) {
      result.classList.add("bad");
      // 목록은 받았는데 요청이 막힌 경우는 그 까닭을 그대로 보여 준다.
      result.textContent = models ? err.message : t("testFail", { reason: err.message });
    }
  });
  list.append(card);
  return card;
}

// 카드에 적힌 값을 서버 하나로 읽는다. 추가 요청 값이 JSON 객체가 아니면 던진다.
function read(card) {
  const field = (name) => card.querySelector(`[name=${name}]`);
  const bodyField = field("body");
  const text = bodyField.value.trim();
  let body = {};
  bodyField.removeAttribute("aria-invalid");
  if (text) {
    try {
      body = JSON.parse(text);
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
    } catch {
      bodyField.setAttribute("aria-invalid", "true");
      throw new Error(t("bodyInvalid"));
    }
  }
  return {
    id: card.dataset.id,
    name: field("name").value,
    baseUrl: field("baseUrl").value.trim(),
    apiKey: field("apiKey").value,
    body,
    models: field("models")
      .value.split(",")
      .map((model) => model.trim())
      .filter(Boolean), // 비워 두면 빈 목록 (빈 이름이 모델 하나로 세어지지 않게)
  };
}

function isUrl(text) {
  try {
    return !!new URL(text);
  } catch {
    return false;
  }
}

async function save() {
  let servers;
  try {
    servers = [...list.children].map(read);
  } catch (err) {
    say(err.message, true);
    return;
  }
  if (servers.some((s) => !isUrl(s.baseUrl))) {
    say(t("urlInvalid"), true);
    return;
  }
  settings = await saveSettings({ ...settings, servers, targetLanguage: language.value });
  render(); // 정리된 값(공백 제거 등)으로 다시 보여 준다
  say(t("saved"));
}

function say(message, bad = false) {
  saved.className = bad ? "status bad" : "status ok";
  saved.textContent = message;
}
