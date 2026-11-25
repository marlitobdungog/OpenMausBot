import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  BrunoAcpBridge,
  ApiError,
  BrunoRuntimeClient,
  TurnJournal,
  createConfig,
  PromptCancelled,
} from "./ai-agents-bruno-acp.mjs";

const config = (stateDir, overrides = {}) => ({
  apiUrl: "https://ai-agents.example.test/v4/bruno/runtime/chat/completions",
  apiKey: "test-secret",
  timeoutSeconds: 20,
  timezone: "Asia/Manila",
  stateDir,
  ...overrides,
});

class TestOutput {
  constructor() {
    this.writable = true;
    this.destroyed = false;
    this.chunks = [];
  }

  write(chunk) {
    this.chunks.push(String(chunk));
    return true;
  }

  messages() {
    return this.chunks.flatMap((chunk) => chunk.trim().split("\n").filter(Boolean).map(JSON.parse));
  }
}

class FakeClient {
  constructor(turns) {
    this.turns = [...turns];
    this.calls = [];
  }

  async runTurn(sessionId, turnId, prompt, active) {
    this.calls.push({ sessionId, turnId, prompt });
    const result = this.turns.shift();
    if (result instanceof Error) throw result;
    if (typeof result === "function") return result(sessionId, turnId, prompt, active);
    return result;
  }
}

async function setupBridge(turns) {
  const root = await mkdtemp(join(tmpdir(), "bruno-acp-test-"));
  const stateDir = join(root, "state");
  const output = new TestOutput();
  const client = new FakeClient(turns);
  const bridge = new BrunoAcpBridge({
    config: config(stateDir),
    output,
    client,
    journal: new TurnJournal(stateDir),
  });
  return { root, stateDir, output, client, bridge };
}

async function createSession(bridge, output) {
  await bridge.handleMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: 1 },
  });
  await bridge.handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" });
  await bridge.handleMessage({
    jsonrpc: "2.0",
    id: 2,
    method: "session/new",
    params: { cwd: "/ignored", mcpServers: [{ name: "not-forwarded" }] },
  });
  return output.messages().find((message) => message.id === 2).result.sessionId;
}

async function prompt(bridge, requestId, sessionId, text) {
  await bridge.handleMessage({
    jsonrpc: "2.0",
    id: requestId,
    method: "session/prompt",
    params: { sessionId, prompt: [{ type: "text", text }] },
  });
  await Promise.all(bridge.tasks);
}

test("config requires an API URL/key and blocks non-TLS remote URLs", () => {
  assert.throws(() => createConfig({}), /API_URL is required/);
  assert.throws(
    () => createConfig({ AI_AGENTS_BRUNO_API_URL: "https://ai.example/v4/bruno/runtime/chat/completions" }),
    /API_KEY is required/,
  );
  assert.throws(
    () => createConfig({
      AI_AGENTS_BRUNO_API_URL: "http://ai.example/v4/bruno/runtime/chat/completions",
      AI_AGENTS_BRUNO_API_KEY: "secret",
    }),
    /must use HTTPS/,
  );
});

test("CLI answers --version without requiring bridge credentials", () => {
  const script = fileURLToPath(new URL("./ai-agents-bruno-acp.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script, "--version"], {
    encoding: "utf8",
    timeout: 2000,
    env: { PATH: process.env.PATH },
  });

  assert.equal(result.status, 0);
  assert.equal(result.stdout, "ai-agents-bruno-acp 1.0.0\n");
});

test("standalone ACP process handles initialize and session creation over stdio", () => {
  const script = fileURLToPath(new URL("./ai-agents-bruno-acp.mjs", import.meta.url));
  const input = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1 } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "session/new", params: { mcpServers: [] } },
  ].map((message) => JSON.stringify(message)).join("\n") + "\n";
  const result = spawnSync(process.execPath, [script], {
    input,
    encoding: "utf8",
    timeout: 5000,
    env: {
      ...process.env,
      HOME: tmpdir(),
      AI_AGENTS_BRUNO_API_URL: "https://ai-agents.example.test/v4/bruno/runtime/chat/completions",
      AI_AGENTS_BRUNO_API_KEY: "test-secret",
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const responses = result.stdout.trim().split("\n").map(JSON.parse);
  assert.equal(responses[0].result.agentInfo.name, "AI-Agents Bruno");
  assert.equal(responses[1].result.configOptions[0].options[0].value, "bruno");
});

test("ACP session maps to a stable Bruno chat and confirmation is a normal follow-up", async () => {
  const fixture = await setupBridge([
    { text: "Ready to save this memory? Basketball. Please confirm.", metadata: {} },
    { text: "Saved that memory.", metadata: {} },
  ]);
  try {
    const sessionId = await createSession(fixture.bridge, fixture.output);
    await prompt(fixture.bridge, 3, sessionId, "Remember that I love basketball.");
    await prompt(fixture.bridge, 4, sessionId, "yes");

    assert.equal(fixture.client.calls[0].sessionId, sessionId);
    assert.equal(fixture.client.calls[1].sessionId, sessionId);
    assert.notEqual(fixture.client.calls[0].turnId, fixture.client.calls[1].turnId);
    assert.deepEqual(fixture.client.calls.map((call) => call.prompt), [
      "Remember that I love basketball.",
      "yes",
    ]);
    const messages = fixture.output.messages();
    const sessionResponse = messages.find((message) => message.id === 2);
    assert.deepEqual(sessionResponse.result.configOptions[0].options, [
      { value: "bruno", name: "Bruno (AI-Agents)" },
    ]);
    const updates = messages.filter((message) => message.method === "session/update");
    assert.ok(updates.some((message) => message.params.update.sessionUpdate === "tool_call"));
    assert.deepEqual(
      updates
        .filter((message) => message.params.update.sessionUpdate === "agent_message_chunk")
        .map((message) => message.params.update.content.text),
      ["Ready to save this memory? Basketball. Please confirm.", "Saved that memory."],
    );
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("interrupted prompts keep an idempotency record without storing prompt text", async () => {
  const fixture = await setupBridge([new ApiError(503), { text: "Recovered.", metadata: {} }]);
  try {
    const sessionId = await createSession(fixture.bridge, fixture.output);
    await prompt(fixture.bridge, 3, sessionId, "Check my tasks.");
    const turnId = fixture.client.calls[0].turnId;
    const files = await readdir(fixture.stateDir);
    assert.equal(files.length, 1);
    const record = await readFile(join(fixture.stateDir, files[0]), "utf8");
    assert.ok(!record.includes("Check my tasks."));

    await prompt(fixture.bridge, 4, sessionId, "Check my tasks.");
    assert.equal(fixture.client.calls[1].turnId, turnId);
    assert.deepEqual(await readdir(fixture.stateDir), []);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("session load reuses the remote chat ID and non-text prompts are refused", async () => {
  const fixture = await setupBridge([{ text: "Hello.", metadata: {} }]);
  try {
    const sessionId = await createSession(fixture.bridge, fixture.output);
    await fixture.bridge.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "session/load",
      params: { sessionId },
    });
    await fixture.bridge.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "session/prompt",
      params: { sessionId, prompt: [{ type: "image", data: "not-forwarded" }] },
    });
    assert.equal(fixture.output.messages().find((message) => message.id === 4).error.code, -32602);
    await prompt(fixture.bridge, 5, sessionId, "Hello");
    assert.equal(fixture.client.calls[0].sessionId, sessionId);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("cancellation keeps the retry ID and warns that server-side work may continue", async () => {
  let started;
  const startedPromise = new Promise((resolve) => { started = resolve; });
  const fixture = await setupBridge([
    async (_sessionId, _turnId, _prompt, active) => {
      active.controller = new AbortController();
      started();
      await new Promise((resolve) => active.controller.signal.addEventListener("abort", resolve, { once: true }));
      throw new PromptCancelled();
    },
    { text: "Recovered.", metadata: {} },
  ]);
  try {
    const sessionId = await createSession(fixture.bridge, fixture.output);
    await fixture.bridge.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "session/prompt",
      params: { sessionId, prompt: [{ type: "text", text: "Save this note." }] },
    });
    await startedPromise;
    await fixture.bridge.handleMessage({
      jsonrpc: "2.0",
      method: "session/cancel",
      params: { sessionId },
    });
    await Promise.all(fixture.bridge.tasks);

    const messages = fixture.output.messages();
    assert.equal(messages.find((message) => message.id === 3).result.stopReason, "cancelled");
    assert.ok(messages.some((message) => (
      message.params?.update?.content?.text?.includes("may still have completed")
    )));
    const turnId = fixture.client.calls[0].turnId;
    await prompt(fixture.bridge, 4, sessionId, "Save this note.");
    assert.equal(fixture.client.calls[1].turnId, turnId);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("runtime client uses the AI-Agents endpoint and X-API-Key without putting the key in the body", async () => {
  const received = {};
  const server = createServer(async (request, response) => {
    received.path = request.url;
    received.key = request.headers["x-api-key"];
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    received.body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    response.writeHead(200, {
      "content-type": "text/event-stream",
      connection: "close",
    });
    response.write(": accepted\n\n");
    response.write('data: {"choices":[{"delta":{"content":"Bruno "},"finish_reason":null}]}\n\n');
    response.write('data: {"choices":[{"delta":{"content":"replied"},"finish_reason":null}]}\n\n');
    response.write('data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":7,"completion_tokens":3},"workflow":{"status":"complete"}}\n\n');
    response.end("data: [DONE]\n\n");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    const client = new BrunoRuntimeClient(config(join(tmpdir(), "unused-node-acp-state"), {
      apiUrl: `http://127.0.0.1:${address.port}/v4/bruno/runtime/chat/completions`,
      userId: 42,
    }));
    const result = await client.runTurn("session-id", "turn-id", "Remember basketball.", {
      cancelled: false,
      timedOut: false,
      controller: null,
    });
    assert.equal(result.text, "Bruno replied");
    assert.equal(result.metadata.status, "complete");
    assert.equal(received.key, "test-secret");
    assert.equal(received.path, "/v4/bruno/runtime/chat/completions");
    assert.equal(received.body.bruno_context.chatId, "session-id");
    assert.equal(received.body.bruno_context.turnId, "turn-id");
    assert.equal(received.body.bruno_context.userId, 42);
    assert.ok(!JSON.stringify(received.body).includes("test-secret"));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("state directory permissions are restrictive", async () => {
  const root = await mkdtemp(join(tmpdir(), "bruno-acp-mode-"));
  const stateDir = join(root, "state");
  const journal = new TurnJournal(stateDir);
  try {
    await journal.begin("session-id", "one prompt");
    if (process.platform !== "win32") {
      assert.equal((await stat(stateDir)).mode & 0o777, 0o700);
      const record = (await readdir(stateDir))[0];
      assert.equal((await stat(join(stateDir, record))).mode & 0o777, 0o600);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
