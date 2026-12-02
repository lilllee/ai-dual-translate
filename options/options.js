// 설정 화면: 번역 서버(주소·키·추가 요청 값)를 등록한다. 모델 선택은 팝업에서 한다.
import { fetchModels, loadDefaults, loadSettings, saveSettings } from "../lib/settings.js";

const list = document.querySelector("#servers");
const template = document.querySelector("#server-template");
const saved = document.querySelector("#saved");

let settings = await loadSettings();
render();

document.querySelector("#add").addEventListener("click", () => {
  addCard({ id: `server-${Date.now()}`, name: "", baseUrl: "", apiKey: "", body: {}, models: [] });
});
document.querySelector("#reset").addEventListener("click", async () => {
  settings = structuredClone(await loadDefaults());
  render();
  say("기본값을 불러왔습니다. 저장을 눌러야 반영됩니다.");
});
document.querySelector("#save").addEventListener("click", save);

function render() {
  list.textContent = "";
  settings.servers.forEach(addCard);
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
    result.textContent = "확인 중…";
    try {
      const models = await fetchModels(read(card));
      result.classList.add("ok");
      result.textContent = `연결됨 — 모델 ${models.length}개`;
    } catch (err) {
      result.classList.add("bad");
      result.textContent = `연결 안 됨 (${err.message})`;
    }
  });
  list.append(card);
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
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("객체가 아님");
    } catch {
      bodyField.setAttribute("aria-invalid", "true");
      throw new Error("추가 요청 값이 올바른 JSON 객체가 아닙니다");
    }
  }
  return {
    id: card.dataset.id,
    name: field("name").value,
    baseUrl: field("baseUrl").value.trim(),
    apiKey: field("apiKey").value,
    body,
    models: field("models").value.split(","),
  };
}

async function save() {
  let servers;
  try {
    servers = [...list.children].map(read);
  } catch (err) {
    say(err.message, true);
    return;
  }
  if (servers.some((s) => !URL.canParse(s.baseUrl))) {
    say("주소가 비었거나 올바르지 않은 서버가 있습니다. (예: http://127.0.0.1:8317/v1)", true);
    return;
  }
  settings = await saveSettings({ ...settings, servers });
  render(); // 정리된 값(공백 제거 등)으로 다시 보여 준다
  say("저장했습니다.");
}

function say(message, bad = false) {
  saved.className = bad ? "status bad" : "status ok";
  saved.textContent = message;
}
