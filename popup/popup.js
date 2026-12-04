// 아이콘을 누르면 뜨는 화면: 이 탭의 번역을 켜고 끄고, 번역에 쓸 모델을 고른다.
import { fetchModels, loadSettings, saveSettings } from "../lib/settings.js";
import "../content/i18n.js"; // 화면 문구

const { t, localize } = globalThis.__dualtrI18n;
localize(document);

const toggleButton = document.querySelector("#toggle");
const note = document.querySelector("#note");
const redoButton = document.querySelector("#redo");
const serverList = document.querySelector("#servers");

let settings;
// 주소에 tabId 가 있으면 그 탭을 다룬다 (자동 검사에서 팝업을 일반 탭으로 열 때 쓴다).
const tabId =
  Number(new URLSearchParams(location.search).get("tabId")) ||
  (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;

document.querySelector("#settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
toggleButton.addEventListener("click", async () => {
  toggleButton.disabled = true;
  showState(await chrome.runtime.sendMessage({ type: "dualtr:toggleTab", tabId }));
});

// 번역이 마음에 들지 않을 때: 기억해 둔 번역을 버리고 이 탭을 다시 번역한다.
redoButton.addEventListener("click", async () => {
  redoButton.disabled = true;
  await chrome.runtime.sendMessage({ type: "dualtr:redo", tabId });
  redoButton.disabled = false;
  showState(await chrome.runtime.sendMessage({ type: "dualtr:popupState", tabId }));
});

// 지금 보는 글의 요약·분석·인사이트: 페이지 오른쪽에 읽기 패널이 열린다. 팝업은 닫는다.
for (const mode of ["summary", "analysis", "insight"]) {
  document.querySelector(`#${mode}`).addEventListener("click", async () => {
    const opened = await chrome.runtime.sendMessage({ type: "dualtr:openReader", tabId, mode });
    if (opened) window.close();
    else showState({ available: false, active: false, paused: false });
  });
}

showState(await chrome.runtime.sendMessage({ type: "dualtr:popupState", tabId }));
settings = await loadSettings();
settings.servers.forEach(renderServer);

function showState(state) {
  toggleButton.disabled = !state.available;
  toggleButton.classList.toggle("on", state.active);
  toggleButton.textContent = state.active ? t("toggleOff") : t("toggleOn");
  redoButton.hidden = !state.active;
  note.hidden = state.available && !state.paused;
  note.textContent = !state.available ? t("popupUnavailable") : t("popupPaused");
}

// 서버 하나: 이름 + 연결 상태 + 모델 목록. 적어 둔 모델을 먼저 보여 주고, 서버가 답하면 목록을 채운다.
function renderServer(server) {
  const box = document.createElement("section");
  box.className = "server";
  box.dataset.server = server.id;

  const header = document.createElement("header");
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = server.name;
  const status = document.createElement("span");
  status.className = "status";
  status.textContent = t("checking");
  header.append(name, status);

  const models = document.createElement("div");
  models.className = "models";
  box.append(header, models);
  serverList.append(box);

  // 서버에 닿지 않아도, 지금 고른 모델은 목록에 보여야 한다.
  const known = [...server.models];
  if (settings.selected.serverId === server.id && settings.selected.model && !known.includes(settings.selected.model)) {
    known.unshift(settings.selected.model);
  }
  renderModels(models, server, known);

  fetchModels(server).then(
    (listed) => {
      status.textContent = t("connected");
      status.classList.add("ok");
      renderModels(models, server, [...new Set([...known, ...listed])]);
    },
    () => {
      status.textContent = t("notConnected");
      status.classList.add("bad");
    },
  );
}

function renderModels(container, server, models) {
  container.textContent = "";
  if (models.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = t("modelsWhenUp");
    container.append(empty);
    return;
  }
  for (const model of models) {
    const label = document.createElement("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "model";
    radio.value = model;
    radio.dataset.server = server.id;
    radio.checked = settings.selected.serverId === server.id && settings.selected.model === model;
    radio.addEventListener("change", () => select(server.id, model));
    label.append(radio, model);
    container.append(label);
  }
}

async function select(serverId, model) {
  settings = await saveSettings({ ...settings, selected: { serverId, model } });
  // 서버 오류로 멈춰 있던 탭이면 새 모델로 이어서 번역한다.
  await chrome.runtime.sendMessage({ type: "dualtr:modelChanged", tabId });
  showState(await chrome.runtime.sendMessage({ type: "dualtr:popupState", tabId }));
}
