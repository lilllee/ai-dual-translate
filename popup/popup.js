// 아이콘을 누르면 뜨는 화면: 이 탭의 번역을 켜고 끄고, 번역 모델과 분석 모델을 고른다.
import { fetchModels, loadSettings, saveSettings, siteOf } from "../lib/settings.js";
import { currentPdfUrl, openPdfReader } from "../lib/pdf-tab.js";
import { openSideReader } from "../lib/side-tab.js";
import "../content/i18n.js"; // 화면 문구

const { t, localize } = globalThis.__dualtrI18n;
localize(document);

const toggleButton = document.querySelector("#toggle");
const note = document.querySelector("#note");
const redoButton = document.querySelector("#redo");
const serverList = document.querySelector("#servers");
const roleButtons = [...document.querySelectorAll("#roles button")];

// 모델 선택은 둘이다: 번역(문단 번역)과 분석(요약·분석·인사이트·이어 묻기·노트의 키워드).
// 눌린 쪽의 선택을 아래 목록이 보여 주고 바꾼다. key 는 설정에서 그 선택이 든 자리.
const ROLES = {
  translate: { key: "selected", hint: () => t("roleTranslateHint") },
  read: { key: "selectedRead", hint: () => t("roleReadHint") },
};
let role = "translate"; // 열면 늘 번역 쪽이다: 전처럼 목록에서 바로 누르면 번역 모델이 바뀐다
const chosen = (which = role) => settings[ROLES[which].key];
const isChosen = (serverId, model) => chosen().serverId === serverId && chosen().model === model;

let settings;
// 주소에 tabId 가 있으면 그 탭을 다룬다 (자동 검사에서 팝업을 일반 탭으로 열 때 쓴다).
const tabId =
  Number(new URLSearchParams(location.search).get("tabId")) ||
  (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
const tab = tabId ? await chrome.tabs.get(tabId) : null;
const pdf = await currentPdfUrl(tab);
if (pdf) {
  toggleButton.hidden = true;
  document.querySelector("#summary").textContent = t("pdfSummary");
  document.querySelector("#analysis").textContent = t("pdfAnalysis");
  document.querySelector("#insight").textContent = t("pdfInsight");
}

document.querySelector("#settings").addEventListener("click", () => chrome.runtime.openOptionsPage());

// 줄 끝에 그 일의 단축키를 보여 준다. 브라우저의 확장 단축키 화면에서 바꾸거나 지울 수 있으므로 적어 두지 않고 지금 값을 묻는다.
// 단추의 글자(textContent)는 건드리지 않고 data-shortcut 으로 넘겨 CSS 가 그린다.
const SHORTCUT_BUTTONS = { "toggle-translation": "#toggle", "summarize-page": "#summary", "analyze-page": "#analysis", "insight-page": "#insight" };
chrome.commands.getAll().then((commands) => {
  for (const { name, shortcut } of commands) {
    if (shortcut && SHORTCUT_BUTTONS[name]) document.querySelector(SHORTCUT_BUTTONS[name]).dataset.shortcut = shortcut;
  }
});
// 이 탭의 상태를 바꾸거나 묻는 요청은 한 줄로 세운다. 모델을 고르자마자 번역을 켜면 두 요청이 겹치는데,
// 켜기 전의 상태를 담은 답이 켠 뒤에 도착하면 단추가 '켜기'로 되돌아간다 (번역은 켜져 있는데).
let queue = Promise.resolve();
const inOrder = (task) => (queue = queue.then(task, task));
const ask = (type) => chrome.runtime.sendMessage({ type, tabId });

toggleButton.addEventListener("click", () => {
  toggleButton.disabled = true;
  void inOrder(async () => showState(await ask("dualtr:toggleTab")));
});

// 번역이 마음에 들지 않을 때: 기억해 둔 번역을 버리고 이 탭을 다시 번역한다.
redoButton.addEventListener("click", () => {
  redoButton.disabled = true;
  void inOrder(async () => {
    await ask("dualtr:redo");
    redoButton.disabled = false;
    showState(await ask("dualtr:popupState"));
  });
});

// 지금 보는 글의 요약·분석·인사이트: 페이지 오른쪽에 읽기 패널이 열린다. 팝업은 닫는다.
for (const mode of ["summary", "analysis", "insight", "notes"]) {
  document.querySelector(`#${mode}`).addEventListener("click", async () => {
    // 사이드 패널은 단추를 누른 이 화면에서 열어야 한다: background 에 넘기면 사용자가 누른 것으로 쳐 주지 않는다.
    const side = !pdf && (settings ?? (await loadSettings())).panelPlace === "side";
    const opened = pdf
      ? await openPdfReader(tabId, mode, pdf)
      : (side && (await openSideReader(tabId, mode))) || (await chrome.runtime.sendMessage({ type: "dualtr:openReader", tabId, mode }));
    if (opened) window.close();
    else {
      note.hidden = false;
      note.textContent = !tab?.url && !(await chrome.extension.isAllowedFileSchemeAccess())
        ? t("pdfFileAccessHint") : t("readerUnavailable");
    }
  });
}

showState(await ask("dualtr:popupState"));
settings = await loadSettings();
showRoles();

// 이 사이트는 항상 번역: 고르면 지금 탭도 바로 켠다. 빼도 지금 탭의 번역은 그대로 둔다 (끄는 단추가 따로 있다).
const site = pdf ? null : siteOf(tab?.url);
if (site) {
  const always = document.querySelector("#always");
  const box = always.querySelector("input");
  always.querySelector("span").textContent = t("alwaysSite", { site });
  box.checked = settings.autoSites.includes(site);
  always.hidden = false;
  box.addEventListener("change", () =>
    inOrder(async () => {
      const others = settings.autoSites.filter((entry) => entry !== site);
      settings = await saveSettings({ ...settings, autoSites: box.checked ? [...others, site] : others });
      const state = await ask("dualtr:popupState");
      showState(box.checked && !state.active ? await ask("dualtr:toggleTab") : state);
    }),
  );
}
for (const button of roleButtons) {
  button.addEventListener("click", () => {
    role = button.dataset.role;
    showRoles();
  });
}
settings.servers.forEach(renderServer);

// 두 줄(어느 쪽이 눌렸는지, 쪽마다 고른 모델)과 목록의 선택 표시를 지금 설정에 맞춘다. 서버에 다시 묻지 않는다.
function showRoles() {
  for (const button of roleButtons) {
    const which = button.dataset.role;
    const { serverId, model } = chosen(which);
    const hint = ROLES[which].hint();
    const server = settings.servers.find((entry) => entry.id === serverId);
    button.setAttribute("aria-pressed", String(which === role));
    button.querySelector(".role-model").textContent = model || "—";
    button.title = model ? `${hint}\n${server?.name ?? serverId} · ${model}` : hint;
  }
  for (const radio of serverList.querySelectorAll("input[name=model]")) radio.checked = isChosen(radio.dataset.server, radio.value);
}

function showState(state) {
  toggleButton.disabled = !!pdf || !state.available;
  toggleButton.classList.toggle("on", state.active);
  toggleButton.textContent = state.active ? t("toggleOff") : t("toggleOn");
  redoButton.hidden = !!pdf || !state.active;
  note.hidden = !!pdf || (state.available && !state.paused);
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

  // 서버에 닿지 않아도, 지금 고른 모델(번역 쪽이든 분석 쪽이든)은 목록에 보여야 한다.
  const known = [...server.models];
  for (const which of Object.keys(ROLES)) {
    const { serverId, model } = chosen(which);
    if (serverId === server.id && model && !known.includes(model)) known.unshift(model);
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
    radio.checked = isChosen(server.id, model); // 그리는 순간에 눌려 있는 쪽의 선택 (목록은 서버가 답한 뒤에 다시 그려진다)
    radio.addEventListener("change", () => select(server.id, model));
    label.append(radio, model);
    container.append(label);
  }
}

// 눌려 있는 쪽의 선택만 바꾼다.
async function select(serverId, model) {
  const changed = role;
  settings = await saveSettings({ ...settings, [ROLES[changed].key]: { serverId, model } });
  showRoles();
  if (changed !== "translate") return; // 분석 모델을 바꿔도 번역은 그대로다 (멈춘 탭도 이어지지 않는다)
  // 서버 오류로 멈춰 있던 탭이면 새 번역 모델로 이어서 번역한다.
  await inOrder(async () => {
    await ask("dualtr:modelChanged");
    showState(await ask("dualtr:popupState"));
  });
}
