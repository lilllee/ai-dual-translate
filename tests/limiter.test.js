import { test } from "node:test";
import assert from "node:assert/strict";
import { createLimiter } from "../lib/limiter.js";

// 서버마다 동시 요청 수를 지키는 줄 (lib/limiter.js)

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// 손으로 끝내는 일감. started 에 시작한 차례가 쌓인다.
function jobs(limiter, options = {}) {
  const started = [];
  const finish = {};
  const add = (name, more = {}) =>
    limiter.run("server", { limit: 2, ...options, ...more }, () => {
      started.push(name);
      return new Promise((resolve, reject) => (finish[name] = { ok: () => resolve(name), fail: () => reject(new Error(name)) }));
    });
  return { started, finish, add };
}

test("여러 탭의 요청을 합쳐도 서버마다 정한 수를 넘지 않는다", async () => {
  const { started, finish, add } = jobs(createLimiter());
  const all = ["a", "b", "c", "d"].map((name) => add(name));
  await settle();
  assert.deepEqual(started, ["a", "b"]);
  finish.b.ok();
  await settle();
  assert.deepEqual(started, ["a", "b", "c"]);
  finish.a.fail(); // 실패해도 자리는 난다
  await assert.rejects(all[0], /a/);
  await settle();
  assert.deepEqual(started, ["a", "b", "c", "d"]);
  finish.c.ok();
  finish.d.ok();
  assert.deepEqual(await Promise.all(all.slice(1)), ["b", "c", "d"]);
});

test("다른 서버의 요청은 기다리지 않는다", async () => {
  const limiter = createLimiter();
  const { started, add } = jobs(limiter, { limit: 1 });
  add("a");
  add("b");
  await limiter.run("other", { limit: 1 }, () => started.push("other"));
  assert.deepEqual(started, ["a", "other"]);
});

test("자리가 나면 지금 보고 있는 탭의 것부터 보낸다 (기다리는 사이에 탭을 바꿔도)", async () => {
  const { started, finish, add } = jobs(createLimiter(), { limit: 1 });
  let front = 1;
  add("먼저 보낸 것");
  for (const [name, tab] of [["탭1", 1], ["탭2", 2], ["탭2의 둘째", 2]]) add(name, { isFront: () => tab === front });
  front = 2;
  await settle();
  for (const name of ["먼저 보낸 것", "탭2", "탭2의 둘째"]) {
    finish[name].ok();
    await settle();
  }
  assert.deepEqual(started, ["먼저 보낸 것", "탭2", "탭2의 둘째", "탭1"]);
});

test("끈 탭의 기다리던 요청은 버리고, 남은 것은 이어 간다", async () => {
  const limiter = createLimiter();
  const { started, finish, add } = jobs(limiter, { limit: 1 });
  add("a", { owner: 1 });
  const dropped = add("b", { owner: 1 });
  add("c", { owner: 2 });
  await settle();
  limiter.drop(1);
  await assert.rejects(dropped, { code: "CANCELLED" });
  finish.a.ok();
  await settle();
  assert.deepEqual(started, ["a", "c"]);
});
