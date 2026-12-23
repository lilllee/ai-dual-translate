import { test } from "node:test";
import assert from "node:assert/strict";
import { translateTexts } from "../lib/ai-client.js";

const CONFIG = {
  service: {
    apiUrl: "http://vllm.test/v1/chat/completions",
    apiKey: "dummy",
    model: "qwen-test",
    bodyConfigs: { temperature: 0, max_tokens: 4096, chat_template_kwargs: { enable_thinking: false } },
    requestTimeoutMs: 5000,
    retry: 1,
    retryDelayMs: 0,
  },
  targetLanguage: { code: "ko", name: "Korean" },
};

// vLLM의 비스트리밍 응답 형태 그대로.
function jsonReply(content, extraMessage = {}) {
  return () =>
    new Response(
      JSON.stringify({
        id: "chatcmpl-1",
        object: "chat.completion",
        model: "qwen-test",
        choices: [{ index: 0, message: { role: "assistant", content, ...extraMessage }, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
}

// vLLM의 스트리밍(SSE) 응답 형태 그대로. rawChunks는 네트워크 조각 경계를 흉내 낸다.
function sseReply(rawChunks) {
  return () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      start(controller) {
        for (const chunk of rawChunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } });
  };
}

const sseLine = (delta, finish = null) =>
  `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;

function fakeFetch(...responders) {
  const calls = [];
  const fetch = async (url, init) => {
    const responder = responders[Math.min(calls.length, responders.length - 1)];
    calls.push({ url, init, body: JSON.parse(init.body) });
    return responder(url, init);
  };
  return { fetch, calls };
}

const userText = (call) => call.body.messages.find((m) => m.role === "user").content;

test("문단 하나를 번역해 그대로 돌려준다", async () => {
  const { fetch, calls } = fakeFetch(jsonReply("안녕하세요."));
  const result = await translateTexts(["Hello."], CONFIG, { fetch });
  assert.deepEqual(result, ["안녕하세요."]);
  assert.equal(calls.length, 1);
});

test("요청은 설정한 주소·모델로 가고 thinking을 끈다", async () => {
  const { fetch, calls } = fakeFetch(jsonReply("안녕하세요."));
  await translateTexts(["Hello."], CONFIG, { fetch });
  const [call] = calls;
  assert.equal(call.url, "http://vllm.test/v1/chat/completions");
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers.Authorization, "Bearer dummy");
  assert.equal(call.body.model, "qwen-test");
  assert.equal(call.body.temperature, 0);
  assert.equal(call.body.max_tokens, 4096);
  assert.deepEqual(call.body.chat_template_kwargs, { enable_thinking: false });
  assert.equal(call.body.stream, true);
});

test("서버별 추가 설정이 없으면 vLLM 전용 항목·temperature 를 보내지 않는다", async () => {
  const { fetch, calls } = fakeFetch(jsonReply("안녕하세요."));
  const config = { ...CONFIG, service: { ...CONFIG.service, model: "gpt-x", bodyConfigs: {} } };
  await translateTexts(["Hello."], config, { fetch });
  assert.deepEqual(Object.keys(calls[0].body).sort(), ["messages", "model", "stream"]);
});

test("API 키가 비어 있으면 Authorization 헤더를 보내지 않는다", async () => {
  const { fetch, calls } = fakeFetch(jsonReply("안녕하세요."));
  await translateTexts(["Hello."], { ...CONFIG, service: { ...CONFIG.service, apiKey: "" } }, { fetch });
  assert.equal("Authorization" in calls[0].init.headers, false);
});

test("프롬프트에 목표 언어와 원문이 들어간다", async () => {
  const { fetch, calls } = fakeFetch(jsonReply("안녕하세요."));
  await translateTexts(["Hello there, friend."], CONFIG, { fetch });
  const system = calls[0].body.messages.find((m) => m.role === "system").content;
  assert.match(system, /Korean/);
  assert.match(userText(calls[0]), /Hello there, friend\./);
});

test("여러 문단은 %% 로 이어 한 번에 보내고 응답을 %% 로 나눈다", async () => {
  const { fetch, calls } = fakeFetch(jsonReply("첫째 문단.\n\n%%\n\n둘째 문단.\n\n%%\n\n셋째 문단."));
  const result = await translateTexts(["First.", "Second.", "Third."], CONFIG, { fetch });
  assert.deepEqual(result, ["첫째 문단.", "둘째 문단.", "셋째 문단."]);
  assert.equal(calls.length, 1);
  assert.ok(userText(calls[0]).includes("First.\n\n%%\n\nSecond.\n\n%%\n\nThird."));
});

test("응답 끝에 구분자가 하나 더 붙어도 문단 수가 맞으면 받아들인다", async () => {
  const { fetch } = fakeFetch(jsonReply("첫째.\n%%\n둘째.\n%%\n"));
  assert.deepEqual(await translateTexts(["First.", "Second."], CONFIG, { fetch }), ["첫째.", "둘째."]);
});

test("구분자를 앞 문단의 끝에 붙여 답해도, 나눈 수가 맞으면 받아들인다", async () => {
  const { fetch, calls } = fakeFetch(jsonReply("첫째%%\n\n둘째%% \n%%\n셋째."));
  assert.deepEqual(await translateTexts(["1.", "2.", "3."], CONFIG, { fetch }), ["첫째", "둘째", "셋째."]);
  assert.equal(calls.length, 1);
  // 본문에 든 것에서는 나누지 않는다
  const inText = fakeFetch(jsonReply("값은 100%%\n이다.\n%%\n둘째."));
  assert.deepEqual(await translateTexts(["1.", "2."], CONFIG, { fetch: inText.fetch }), ["값은 100%%\n이다.", "둘째."]);
});

test("응답 문단 수가 다르면 문단을 하나씩 따로 다시 요청한다", async () => {
  const { fetch, calls } = fakeFetch(
    jsonReply("첫째와 둘째가 합쳐진 문단."),
    jsonReply("첫째."),
    jsonReply("둘째."),
  );
  const result = await translateTexts(["First.", "Second."], CONFIG, { fetch });
  assert.deepEqual(result, ["첫째.", "둘째."]);
  assert.equal(calls.length, 3);
  assert.ok(userText(calls[1]).includes("First.") && !userText(calls[1]).includes("Second."));
  assert.ok(userText(calls[2]).includes("Second.") && !userText(calls[2]).includes("First."));
});

test("응답 앞뒤 공백과 코드 펜스, 선행 ## 를 걷어낸다", async () => {
  const { fetch } = fakeFetch(jsonReply("\n\n```\n## 안녕하세요.\n```\n"));
  assert.deepEqual(await translateTexts(["Hello."], CONFIG, { fetch }), ["안녕하세요."]);
});

test("reasoning 필드는 번역문에 섞이지 않는다", async () => {
  const { fetch } = fakeFetch(jsonReply("안녕하세요.", { reasoning: "The user wants a Korean translation..." }));
  assert.deepEqual(await translateTexts(["Hello."], CONFIG, { fetch }), ["안녕하세요."]);
});

test("스트리밍 응답은 조각이 줄 중간에서 끊겨도 이어 붙인다", async () => {
  const stream =
    sseLine({ role: "assistant", content: "" }) +
    sseLine({ reasoning: "thinking..." }) +
    sseLine({ content: "좋은" }) +
    sseLine({ content: " 아침입니다." }, "stop") +
    "data: [DONE]\n\n";
  const cut = stream.indexOf("좋은") + 1; // 한글 글자 사이, JSON 중간
  const { fetch } = fakeFetch(sseReply([stream.slice(0, cut), stream.slice(cut)]));
  assert.deepEqual(await translateTexts(["Good morning."], CONFIG, { fetch }), ["좋은 아침입니다."]);
});

test("빈 목록이면 요청 없이 빈 결과", async () => {
  const { fetch, calls } = fakeFetch(jsonReply("x"));
  assert.deepEqual(await translateTexts([], CONFIG, { fetch }), []);
  assert.equal(calls.length, 0);
});

test("HTML이 돌아오면 NOT_API 오류 (포트를 잘못 지정한 경우)", async () => {
  const html = () =>
    new Response("<!doctype html><html><body>Spark Dashboard</body></html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    });
  const { fetch, calls } = fakeFetch(html);
  await assert.rejects(translateTexts(["Hello."], CONFIG, { fetch }), (err) => err.code === "NOT_API");
  assert.equal(calls.length, 1);
});

test("서버에 닿지 않으면 재시도 후 NETWORK_ERROR", async () => {
  const down = () => {
    throw new TypeError("Failed to fetch");
  };
  const { fetch, calls } = fakeFetch(down);
  await assert.rejects(translateTexts(["Hello."], CONFIG, { fetch }), (err) => err.code === "NETWORK_ERROR");
  assert.equal(calls.length, 2); // 최초 1회 + retry 1회
});

test("한 번 끊겼다가 재시도에 성공하면 정상 결과", async () => {
  const down = () => {
    throw new TypeError("Failed to fetch");
  };
  const { fetch, calls } = fakeFetch(down, jsonReply("안녕하세요."));
  assert.deepEqual(await translateTexts(["Hello."], CONFIG, { fetch }), ["안녕하세요."]);
  assert.equal(calls.length, 2);
});

test("4xx 응답은 재시도하지 않고 HTTP_ERROR", async () => {
  const bad = () =>
    new Response(JSON.stringify({ error: { message: "max_tokens is too large" } }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  const { fetch, calls } = fakeFetch(bad);
  await assert.rejects(
    translateTexts(["Hello."], CONFIG, { fetch }),
    (err) => err.code === "HTTP_ERROR" && /400/.test(err.message) && /max_tokens is too large/.test(err.message),
  );
  assert.equal(calls.length, 1);
});

test("시간 제한을 넘기면 TIMEOUT", async () => {
  const hang = (url, init) =>
    new Promise((resolve, reject) => {
      // AbortSignal.timeout 의 타이머는 프로세스를 붙잡지 않는다. 기다리는 것이 그것뿐이면 Node 22 는
      // 신호가 오기 전에 테스트를 끝내 버린다 → 신호가 올 때까지 프로세스를 붙잡아 둔다.
      const keepAlive = setTimeout(resolve, 1000);
      init.signal.addEventListener("abort", () => {
        clearTimeout(keepAlive);
        reject(init.signal.reason);
      });
    });
  const { fetch } = fakeFetch(hang);
  const config = { ...CONFIG, service: { ...CONFIG.service, requestTimeoutMs: 20, retry: 0 } };
  await assert.rejects(translateTexts(["Hello."], config, { fetch }), (err) => err.code === "TIMEOUT");
});

test("번역문이 비어 있으면 BAD_RESPONSE", async () => {
  const { fetch } = fakeFetch(jsonReply("   "));
  await assert.rejects(translateTexts(["Hello."], CONFIG, { fetch }), (err) => err.code === "BAD_RESPONSE");
});

// ---------- 오류 문구: 무엇을 하면 되는지 알려 준다 ----------

const errorReply = (status, body = "") => () => new Response(body, { status, headers: { "content-type": "application/json" } });
const failure = async (responder) => {
  const { fetch } = fakeFetch(responder);
  try {
    await translateTexts(["Hello."], { ...CONFIG, service: { ...CONFIG.service, retry: 0 } }, { fetch });
  } catch (err) {
    return err;
  }
  throw new Error("오류가 나야 한다");
};

test("서버에 닿지 않으면 어느 주소인지 알려 준다", async () => {
  const err = await failure(() => {
    throw new TypeError("Failed to fetch");
  });
  assert.equal(err.code, "NETWORK_ERROR");
  assert.match(err.message, /http:\/\/vllm\.test\/v1\/chat\/completions/);
});

test("401 은 API 키 문제라고 알려 준다", async () => {
  const err = await failure(errorReply(401, JSON.stringify({ error: { message: "Incorrect API key provided" } })));
  assert.equal(err.code, "UNAUTHORIZED");
  assert.match(err.message, /API key/i);
  assert.match(err.message, /Incorrect API key provided/);
});

test("404 는 모델 이름을 확인하라고 알려 준다", async () => {
  const err = await failure(errorReply(404, JSON.stringify({ error: { message: 'model "qwen-test" not found' } })));
  assert.equal(err.code, "NOT_FOUND");
  assert.match(err.message, /\(qwen-test\)/);
});

test("내용 없는 403 은 서버가 확장의 요청을 막은 것이다 (Ollama 의 출처 검사)", async () => {
  const err = await failure(errorReply(403));
  assert.equal(err.code, "ORIGIN_BLOCKED");
  assert.match(err.message, /OLLAMA_ORIGINS/);
});

test("이유가 적힌 403 은 그 이유를 그대로 보여 준다", async () => {
  const err = await failure(errorReply(403, JSON.stringify({ error: { message: "Country not supported" } })));
  assert.equal(err.code, "HTTP_ERROR");
  assert.match(err.message, /Country not supported/);
  assert.doesNotMatch(err.message, /OLLAMA_ORIGINS/);
});

// ---------- 429 (요청 수 제한): 서버가 알려 준 대기 시간을 지킨다 ----------

const rateLimited = (headers = {}) => () =>
  new Response(JSON.stringify({ error: { message: "Too Many Requests" } }), {
    status: 429,
    headers: { "content-type": "application/json", ...headers },
  });

// retry: 1 을 유지한 채로 재시도까지 잰다 (재시도하지 않아야 함을 확인하려면 calls.length 로 본다).
const rateLimitedFailure = async (responder, serviceOver = {}) => {
  const { fetch, calls } = fakeFetch(responder);
  const started = Date.now();
  try {
    await translateTexts(["Hello."], { ...CONFIG, service: { ...CONFIG.service, ...serviceOver } }, { fetch });
  } catch (err) {
    return { err, calls, waited: Date.now() - started };
  }
  throw new Error("오류가 나야 한다");
};

test("429 + Retry-After: 0.05 → 50ms 뒤에 다시 보내 두 번째 응답의 번역을 돌려준다", async () => {
  const { fetch, calls } = fakeFetch(rateLimited({ "retry-after": "0.05" }), jsonReply("안녕하세요."));
  const started = Date.now();
  const result = await translateTexts(["Hello."], CONFIG, { fetch });
  assert.deepEqual(result, ["안녕하세요."]);
  assert.equal(calls.length, 2); // 최초 1회 + retry 1회
  assert.ok(Date.now() - started >= 45, `서버가 알려 준 50ms 를 기다리지 않았다 (${Date.now() - started}ms)`);
});

test("429 + retry-after-ms: 30 → 30ms 뒤에 다시 보낸다", async () => {
  const { fetch, calls } = fakeFetch(rateLimited({ "retry-after-ms": "30" }), jsonReply("안녕하세요."));
  const started = Date.now();
  const result = await translateTexts(["Hello."], CONFIG, { fetch });
  assert.deepEqual(result, ["안녕하세요."]);
  assert.equal(calls.length, 2);
  assert.ok(Date.now() - started >= 25, `서버가 알려 준 30ms 를 기다리지 않았다 (${Date.now() - started}ms)`);
});

test("429 + Retry-After: 60 → 한도(10초)를 넘기면 다시 보내지 않고 바로 RATE_LIMITED", async () => {
  const { err, calls, waited } = await rateLimitedFailure(rateLimited({ "retry-after": "60" }));
  assert.equal(calls.length, 1); // 재시도 없음
  assert.ok(waited < 5000, `기다리지 않고 바로 던져야 한다 (${waited}ms)`);
  assert.equal(err.code, "RATE_LIMITED");
  assert.equal(err.retryAfterMs, 60000);
  assert.match(err.message, /60/);
});

test("429 + 헤더 없음 → retryDelayMs 뒤에 한 번 다시 보내고, 계속 429 면 RATE_LIMITED (문구에 429)", async () => {
  const { err, calls, waited } = await rateLimitedFailure(rateLimited(), { retryDelayMs: 20 });
  assert.equal(calls.length, 2); // 기존 5xx 재시도와 같은 횟수
  assert.ok(waited >= 15, `retryDelayMs(20ms) 를 기다리지 않았다 (${waited}ms)`);
  assert.equal(err.code, "RATE_LIMITED");
  assert.equal("retryAfterMs" in err, false); // 서버가 알려 주지 않았으면 붙이지 않는다
  assert.match(err.message, /429/);
});

test("429 + Retry-After: HTTP-date, maxRetryAfterMs 0 → 바로 RATE_LIMITED, retryAfterMs 는 0~1500", async () => {
  // HTTP-date 는 초 단위라 "지금부터 1초 뒤"에 가장 가까운 초를 쓴다 → 늘 0~1500ms 사이에 든다.
  const oneSecondLater = new Date(Math.ceil((Date.now() + 500) / 1000) * 1000).toUTCString();
  const { err, calls } = await rateLimitedFailure(rateLimited({ "retry-after": oneSecondLater }), { maxRetryAfterMs: 0 });
  assert.equal(calls.length, 1);
  assert.equal(err.code, "RATE_LIMITED");
  assert.ok(err.retryAfterMs > 0 && err.retryAfterMs <= 1500, `retryAfterMs 가 범위 밖이다 (${err.retryAfterMs})`);
});

test("5xx 는 이전처럼 retryDelayMs 뒤에 다시 시도한다 (429 변경으로 흔들리면 안 된다)", async () => {
  const { fetch, calls } = fakeFetch(errorReply(503, "upstream down"), jsonReply("안녕하세요."));
  assert.deepEqual(await translateTexts(["Hello."], CONFIG, { fetch }), ["안녕하세요."]);
  assert.equal(calls.length, 2);
});
