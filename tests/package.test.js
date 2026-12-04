import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// 남에게 나눠 줄 때 빠지면 안 되는 것들.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = (path) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
const manifest = json("manifest.json");
const pkg = json("package.json");

test("버전은 manifest.json 과 package.json 두 곳이 같다", () => {
  assert.equal(manifest.version, pkg.version);
});

test("라이선스 파일이 있고 package.json 에도 적혀 있다", () => {
  assert.ok(existsSync(join(ROOT, "LICENSE")));
  assert.equal(pkg.license, "MIT");
});

test("최소 브라우저 버전을 밝힌다 (AbortSignal.any 가 116 부터)", () => {
  assert.equal(manifest.minimum_chrome_version, "116");
});

test("그보다 새 브라우저에서만 되는 기능은 쓰지 않는다", () => {
  const files = ["background.js", "lib/ai-client.js", "lib/settings.js", "options/options.js", "popup/popup.js", "content/content.js", "content/panel.js", "content/notes.js", "lib/vault.js"];
  // 괄호 안은 그 기능이 들어온 크롬 버전
  const tooNew = /URL\.canParse|URL\.parse\(|Promise\.withResolvers|Array\.fromAsync|Object\.groupBy|Map\.groupBy/; // 120, 126, 119, 121, 117, 117
  for (const file of files) assert.doesNotMatch(readFileSync(join(ROOT, file), "utf8"), tooNew, file);
});

test("manifest 가 가리키는 파일이 모두 있다", () => {
  const files = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    manifest.options_ui.page,
    ...Object.values(manifest.icons),
    ...manifest.content_scripts.flatMap((entry) => [...entry.js, ...(entry.css ?? [])]),
  ];
  for (const file of files) assert.ok(existsSync(join(ROOT, file)), file);
});
