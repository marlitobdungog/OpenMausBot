import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isIP } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const MAX_RPC_LINE = 1_048_576;
const MAX_PROMPT_CHARS = 30_000;
const BRIDGE_VERSION = "1.0.0";
const RUNTIME_PATH = "/v4/bruno/runtime/chat/completions";
const MODEL_CONFIG = {
  id: "model",
  name: "Model",
  category: "model",
  type: "select",
  currentValue: "bruno",
  options: [{ value: "bruno", name: "Bruno (AI-Agents)" }],
};

export class BridgeError extends Error {}
export class PromptCancelled extends Error {}

export class ApiError extends BridgeError {
  constructor(status, message = "AI-Agents request failed") {
    super(message);
    this.status = status;
  }
}

const hash = (value) => createHash("sha256").update(value).digest("hex");

function isLoopback(hostname) {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host === "::1") return true;
  return isIP(host) === 4 && Number(host.split(".")[0]) === 127;
}

export function createConfig(env = process.env) {
  const apiUrl = String(env.AI_AGENTS_BRUNO_API_URL ?? "").trim();
  const apiKey = String(env.AI_AGENTS_BRUNO_API_KEY ?? "").trim();
  if (!apiUrl) throw new BridgeError("AI_AGENTS_BRUNO_API_URL is required");
  if (!apiKey) throw new BridgeError("AI_AGENTS_BRUNO_API_KEY is required");

  let parsed;
  try {
    parsed = new URL(apiUrl);
  } catch {
    throw new BridgeError("AI_AGENTS_BRUNO_API_URL must be a valid HTTP(S) URL");
  }
  if (
    !["https:", "http:"].includes(parsed.protocol)
    || parsed.username
    || parsed.password
    || parsed.search
    || parsed.hash
  ) {
    throw new BridgeError("AI_AGENTS_BRUNO_API_URL must be an HTTP(S) URL without credentials or query parameters");
  }
  if (!parsed.pathname.endsWith(RUNTIME_PATH)) {
    throw new BridgeError(`AI_AGENTS_BRUNO_API_URL must end with ${RUNTIME_PATH}`);
  }
  if (parsed.protocol === "http:" && !isLoopback(parsed.hostname)) {
    throw new BridgeError("AI_AGENTS_BRUNO_API_URL must use HTTPS except for loopback development");
  }

  const timeoutSeconds = Number(env.AI_AGENTS_BRUNO_TIMEOUT_SECONDS ?? 240);
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 5 || timeoutSeconds > 900) {
    throw new BridgeError("AI_AGENTS_BRUNO_TIMEOUT_SECONDS must be an integer from 5 to 900");
  }
  const rawUserId = String(env.AI_AGENTS_BRUNO_USER_ID ?? "").trim();
  const userId = rawUserId ? Number(rawUserId) : undefined;
  if (userId !== undefined && (!Number.isSafeInteger(userId) || userId <= 0)) {
    throw new BridgeError("AI_AGENTS_BRUNO_USER_ID must be a positive integer");
  }
  const stateRoot = String(
    env.AI_AGENTS_BRUNO_STATE_DIR
      ?? join(env.XDG_STATE_HOME ?? join(env.HOME ?? homedir(), ".local", "state"), "ai-agents", "bruno-acp"),
  );
  return {
    apiUrl,
    apiKey,
    timeoutSeconds,
    timezone: String(env.AI_AGENTS_BRUNO_TIMEZONE ?? "Asia/Manila"),
    ...(userId === undefined ? {} : { userId }),
    stateDir: stateRoot,
  };
}

export class TurnJournal {
  constructor(directory) {
    this.directory = directory;
  }

  pathFor(sessionId) {
    return join(this.directory, `${hash(sessionId)}.json`);
  }

  async begin(sessionId, prompt) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") {
      const mode = (await stat(this.directory)).mode & 0o777;
      if (mode & 0o077) throw new BridgeError("AI_AGENTS_BRUNO_STATE_DIR must be private");
    }
    const file = this.pathFor(sessionId);
    const queryHash = hash(prompt);
    const turnId = randomUUID();
    let handle;
    try {
      handle = await open(file, "wx", 0o600);
      await handle.writeFile(JSON.stringify({ turnId, queryHash }), "utf8");
      await handle.sync();
      await handle.close();
      return turnId;
    } catch (error) {
      if (handle) await handle.close().catch(() => {});
      if (error?.code !== "EEXIST") throw error;
    }
    let existing;
    try {
      existing = JSON.parse(await readFile(file, "utf8"));
    } catch {
      throw new BridgeError("A Bruno retry record is invalid; do not repeat the action automatically");
    }
    if (existing?.queryHash !== queryHash || typeof existing?.turnId !== "string") {
      throw new BridgeError(
        "A previous Bruno turn has an uncertain outcome. Retry that same message before sending another.",
      );
    }
    return existing.turnId;
  }

  async finish(sessionId, turnId) {
    const file = this.pathFor(sessionId);
    try {
      const existing = JSON.parse(await readFile(file, "utf8"));
      if (existing?.turnId === turnId) await rm(file);
      return true;
    } catch (error) {
      return error?.code === "ENOENT";
    }
  }
}

export class BrunoRuntimeClient {
  constructor(config) {
    this.config = config;
  }

  async runTurn(sessionId, turnId, prompt, active) {
    if (active.cancelled) throw new PromptCancelled();
    const context = {
      chatId: sessionId,
      turnId,
      timezone: this.config.timezone,
      ...(this.config.userId === undefined ? {} : { userId: this.config.userId }),
    };
    const controller = new AbortController();
    active.controller = controller;
    const timeout = setTimeout(() => {
      active.timedOut = true;
      controller.abort();
    }, this.config.timeoutSeconds * 1000);
    timeout.unref?.();

    try {
      const response = await fetch(this.config.apiUrl, {
        method: "POST",
        redirect: "error",
        headers: {
          accept: "text/event-stream",
          "content-type": "application/json",
          "x-api-key": this.config.apiKey,
        },
        body: JSON.stringify({
          messages: [{ role: "user", content: prompt }],
          bruno_context: context,
          stream: true,
        }),
        signal: controller.signal,
      });
      if (!response.ok) throw new ApiError(response.status, `AI-Agents returned HTTP ${response.status}`);
      if (!response.body) throw new ApiError(502, "AI-Agents returned no response stream");
      const parsed = await parseEventStream(response.body, active);
      if (active.cancelled) throw new PromptCancelled();
      if (active.timedOut) throw new ApiError(504, "AI-Agents Bruno turn timed out");
      if (!parsed.text.trim()) throw new ApiError(502, "AI-Agents Bruno returned no response text");
      return parsed;
    } catch (error) {
      if (active.cancelled) throw new PromptCancelled();
      if (active.timedOut) throw new ApiError(504, "AI-Agents Bruno turn timed out");
      if (error instanceof BridgeError) throw error;
      throw new ApiError(502, "Could not complete the AI-Agents Bruno request");
    } finally {
      clearTimeout(timeout);
    }
  }
}

async function parseEventStream(body, active) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const textParts = [];
  const metadata = {};
  let buffer = "";
  let dataLines = [];
  let sawDone = false;
  try {
    while (!sawDone) {
      if (active.cancelled) throw new PromptCancelled();
      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        if (buffer) {
          const line = buffer.replace(/\r$/, "");
          if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
        }
        if (dataLines.length) sawDone = consumeSseEvent(dataLines, textParts, metadata);
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > MAX_RPC_LINE) throw new ApiError(502, "AI-Agents response line was too large");
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, "");
        buffer = buffer.slice(newline + 1);
        if (!line) {
          if (dataLines.length) {
            sawDone = consumeSseEvent(dataLines, textParts, metadata);
            dataLines = [];
            if (sawDone) break;
          }
        } else if (!line.startsWith(":") && line.startsWith("data:")) {
          dataLines.push(line.slice(5).replace(/^ /, ""));
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (!sawDone) throw new ApiError(502, "AI-Agents response stream ended unexpectedly");
  return { text: textParts.join("").trim(), metadata };
}

function consumeSseEvent(lines, textParts, metadata) {
  const data = lines.join("\n");
  if (data === "[DONE]") return true;
  let event;
  try {
    event = JSON.parse(data);
  } catch {
    throw new ApiError(502, "AI-Agents returned an invalid streaming response");
  }
  if (!event || typeof event !== "object" || Array.isArray(event)) {
    throw new ApiError(502, "AI-Agents returned an invalid streaming response");
  }
  if (event.error && typeof event.error === "object") {
    const status = Number(event.error.code);
    const message = typeof event.error.message === "string"
      ? event.error.message.slice(0, 300)
      : "AI-Agents Bruno turn failed";
    throw new ApiError(Number.isInteger(status) ? status : 502, message);
  }
  const content = event.choices?.[0]?.delta?.content;
  if (typeof content === "string") textParts.push(content);
  if (event.workflow && typeof event.workflow === "object") Object.assign(metadata, event.workflow);
  if (event.usage && typeof event.usage === "object") metadata.usage = event.usage;
  return false;
}

function extractPrompt(blocks) {
  if (!Array.isArray(blocks)) throw new BridgeError("prompt must be an array of ACP content blocks");
  const text = [];
  for (const block of blocks) {
    if (!block || typeof block !== "object" || block.type !== "text" || typeof block.text !== "string") {
      throw new BridgeError("Bruno ACP currently accepts text prompts only");
    }
    if (block.text) text.push(block.text);
  }
  return text.join("\n\n");
}

function validSessionId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && !value.includes("\0");
}

export class BrunoAcpBridge {
  constructor({ config, input = process.stdin, output = process.stdout, client, journal }) {
    this.config = config;
    this.input = input;
    this.output = output;
    this.client = client ?? new BrunoRuntimeClient(config);
    this.journal = journal ?? new TurnJournal(config.stateDir);
    this.sessions = new Map();
    this.tasks = new Set();
    this.readline = null;
  }

  write(message) {
    if (this.output.destroyed || !this.output.writable) return false;
    this.output.write(`${JSON.stringify(message)}\n`);
    return true;
  }

  respond(id, result) {
    if (id === undefined || id === null) return false;
    return this.write({ jsonrpc: "2.0", id, result });
  }

  error(id, code, message) {
    if (id === undefined || id === null) return false;
    return this.write({ jsonrpc: "2.0", id, error: { code, message } });
  }

  emit(sessionId, update) {
    return this.write({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update } });
  }

  emitTool(sessionId, toolCallId, status) {
    const update = status === "in_progress"
      ? { sessionUpdate: "tool_call", toolCallId, title: "Bruno", kind: "other", status }
      : { sessionUpdate: "tool_call_update", toolCallId, status };
    return this.emit(sessionId, update);
  }

  emitText(sessionId, text) {
    return this.emit(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text },
    });
  }

  async run() {
    const readline = createInterface({ input: this.input, crlfDelay: Infinity });
    this.readline = readline;
    readline.on("line", (line) => {
      if (Buffer.byteLength(line) > MAX_RPC_LINE) {
        this.error(null, -32700, "Request line too large");
        return;
      }
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        this.error(null, -32700, "Parse error");
        return;
      }
      void this.handleMessage(message).catch(() => {
        this.error(message?.id, -32603, "AI-Agents Bruno bridge failed");
      });
    });
    await new Promise((resolve) => readline.once("close", resolve));
    for (const session of this.sessions.values()) {
      if (session.active) {
        session.active.cancelled = true;
        session.active.controller?.abort();
      }
    }
    await Promise.allSettled(this.tasks);
    return 0;
  }

  async handleMessage(message) {
    if (!message || typeof message !== "object" || Array.isArray(message) || message.jsonrpc !== "2.0") {
      this.error(message?.id, -32600, "Invalid Request");
      return;
    }
    const method = message.method;
    const params = message.params && typeof message.params === "object" && !Array.isArray(message.params)
      ? message.params
      : {};
    const id = message.id;
    const isRequest = Object.hasOwn(message, "id");
    if (typeof method !== "string") {
      if (isRequest) this.error(id, -32600, "Invalid Request");
      return;
    }
    switch (method) {
      case "initialize":
        this.respond(id, {
          protocolVersion: 1,
          agentInfo: { name: "AI-Agents Bruno", version: "1" },
          agentCapabilities: {
            loadSession: true,
            sessionCapabilities: { close: {} },
          },
          authMethods: [],
        });
        return;
      case "notifications/initialized":
        return;
      case "session/new": {
        const sessionId = randomUUID();
        this.sessions.set(sessionId, { active: null });
        this.respond(id, { sessionId, configOptions: [structuredClone(MODEL_CONFIG)] });
        return;
      }
      case "session/load": {
        const sessionId = params.sessionId;
        if (!validSessionId(sessionId)) {
          if (isRequest) this.error(id, -32602, "Invalid sessionId");
          return;
        }
        this.sessions.set(sessionId, this.sessions.get(sessionId) ?? { active: null });
        this.respond(id, { sessionId, configOptions: [structuredClone(MODEL_CONFIG)] });
        return;
      }
      case "session/set_config_option": {
        const session = this.sessions.get(params.sessionId);
        if (!session) {
          if (isRequest) this.error(id, -32602, "Unknown sessionId");
          return;
        }
        if (params.configId !== "model" || params.value !== "bruno") {
          if (isRequest) this.error(id, -32602, "Bruno only supports its configured default model");
          return;
        }
        this.respond(id, { configOptions: [structuredClone(MODEL_CONFIG)] });
        return;
      }
      case "session/prompt":
        this.startPrompt(id, params);
        return;
      case "session/cancel": {
        const active = this.sessions.get(params.sessionId)?.active;
        if (active) {
          active.cancelled = true;
          active.controller?.abort();
        }
        if (isRequest) this.respond(id, {});
        return;
      }
      case "session/close": {
        const session = this.sessions.get(params.sessionId);
        if (session?.active) {
          session.active.cancelled = true;
          session.active.controller?.abort();
        }
        this.sessions.delete(params.sessionId);
        this.respond(id, {});
        return;
      }
      case "exit":
        for (const session of this.sessions.values()) {
          if (session.active) {
            session.active.cancelled = true;
            session.active.controller?.abort();
          }
        }
        this.readline?.close();
        return;
      default:
        if (isRequest) this.error(id, -32601, "Method not found");
    }
  }

  startPrompt(id, params) {
    const sessionId = params.sessionId;
    const session = this.sessions.get(sessionId);
    if (!validSessionId(sessionId) || !session) {
      this.error(id, -32602, "Unknown sessionId");
      return;
    }
    if (id === undefined || id === null) {
      this.error(id, -32600, "session/prompt requires a request id");
      return;
    }
    let prompt;
    try {
      prompt = extractPrompt(params.prompt);
    } catch (error) {
      this.error(id, -32602, error.message);
      return;
    }
    if (!prompt || prompt.length > MAX_PROMPT_CHARS) {
      this.error(id, -32602, `Prompt must contain 1 to ${MAX_PROMPT_CHARS} characters`);
      return;
    }
    if (session.active) {
      this.error(id, -32002, "This Bruno session already has an active prompt");
      return;
    }
    const active = {
      requestId: id,
      sessionId,
      cancelled: false,
      timedOut: false,
      controller: null,
    };
    session.active = active;
    const task = this.runPrompt(active, prompt).finally(() => {
      if (session.active === active) session.active = null;
      this.tasks.delete(task);
    });
    this.tasks.add(task);
  }

  async runPrompt(active, prompt) {
    let turnId;
    let toolCallId;
    try {
      if (active.cancelled) {
        this.respond(active.requestId, { stopReason: "cancelled" });
        return;
      }
      turnId = await this.journal.begin(active.sessionId, prompt);
      if (active.cancelled) {
        await this.journal.finish(active.sessionId, turnId);
        this.respond(active.requestId, { stopReason: "cancelled" });
        return;
      }
      toolCallId = `bruno-${turnId}`;
      this.emitTool(active.sessionId, toolCallId, "in_progress");
      const { text, metadata } = await this.client.runTurn(active.sessionId, turnId, prompt, active);
      if (active.cancelled) {
        this.emitTool(active.sessionId, toolCallId, "failed");
        this.emitText(
          active.sessionId,
          "Stop was requested, but the AI-Agents server may still have completed this turn. " +
            "Verify any external action before retrying.",
        );
        this.respond(active.requestId, { stopReason: "cancelled" });
        return;
      }
      const activitySent = this.emitTool(active.sessionId, toolCallId, "completed");
      const textSent = this.emitText(active.sessionId, text);
      const result = { stopReason: "end_turn" };
      const usage = metadata.usage;
      if (Number.isInteger(usage?.prompt_tokens) && Number.isInteger(usage?.completion_tokens)) {
        result._meta = { inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens };
      }
      const responseSent = this.respond(active.requestId, result);
      if (activitySent && textSent && responseSent) await this.journal.finish(active.sessionId, turnId);
    } catch (error) {
      if (toolCallId) this.emitTool(active.sessionId, toolCallId, "failed");
      if (active.cancelled || error instanceof PromptCancelled) {
        this.emitText(
          active.sessionId,
          "Stop was requested, but the AI-Agents server may still have completed this turn. " +
            "Verify any external action before retrying.",
        );
        this.respond(active.requestId, { stopReason: "cancelled" });
        return;
      }
      if (error instanceof ApiError && [400, 401, 403, 404, 422].includes(error.status) && turnId) {
        await this.journal.finish(active.sessionId, turnId);
      }
      this.error(
        active.requestId,
        -32000,
        error instanceof BridgeError ? error.message : "AI-Agents Bruno bridge failed",
      );
    }
  }
}

export async function main(args = process.argv.slice(2)) {
  if (args.includes("--version")) {
    process.stdout.write(`ai-agents-bruno-acp ${BRIDGE_VERSION}\n`);
    return 0;
  }
  let config;
  try {
    config = createConfig();
  } catch (error) {
    process.stderr.write(`ai-agents-bruno-acp: ${error.message}\n`);
    return 2;
  }
  return new BrunoAcpBridge({ config }).run();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
