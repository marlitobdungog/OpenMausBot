# Bruno from AI-Agents as an OpenMausBot ACP engine

This bridge lets OpenMausBot chat directly with Bruno while AI-Agents retains
Bruno's runtime, skills, memory, tools, and MCP connections. It runs as an ACP
stdio process inside the OpenMausBot container and calls the existing
AI-Agents runtime endpoint over HTTPS; no AI-Agents MCP endpoint or shared
Docker network is required.

## Install the bridge with the packaged deployment

The appctl package installs the bridge at
`/opt/openmausbot/bruno-acp/ai-agents-bruno-acp.mjs`. The packaged Compose file
bind-mounts it read-only into the container at
`/data/ai-agents-bruno-acp.mjs`. It uses Node's built-in modules and the
OpenMausBot container's existing Node runtime.

Install the package from this checkout:

```sh
appctl app install --manifest-file packaging/package.json --target remote --ip user@host
```

After installation, run `openmausbot up` on the host to apply the Compose mount.
This may recreate the container; the named `/data` volume is preserved.

## Configure the OpenMausBot engine

Add the instance to `~/.openmausbot/config.json` on the OpenMausBot server,
then restart the `omb` service. In this Docker package, `HOME=/data`, so the
file is `/data/.openmausbot/config.json` inside the container. The instance
then appears in Settings → AI → Providers; that page cannot create new
instances.

```json
{
  "instances": {
    "bruno": {
      "driver": "customAcp",
      "displayName": "Bruno (AI-Agents)",
      "environment": {
        "AI_AGENTS_BRUNO_API_URL": "https://<ai-agents-host>/v4/bruno/runtime/chat/completions",
        "AI_AGENTS_BRUNO_API_KEY": "<AI-Agents API_KEY>",
        "AI_AGENTS_BRUNO_TIMEZONE": "Asia/Manila"
      },
      "config": {
        "cli": "node /data/ai-agents-bruno-acp.mjs"
      }
    }
  }
}
```

Use an HTTPS URL reachable from inside the OpenMausBot container. The API key
must match AI-Agents' shared `API_KEY`; keep it in the server-side instance
environment, not in a prompt. Refresh models and choose **Bruno (AI-Agents)**.

Use a dedicated MausBot bot with its own memory and integrations disabled, and
keep its instructions free of private context. The generic Custom ACP prompt
includes the MausBot bot's system/persona text, so that text is forwarded as
part of the prompt. OpenMausBot may send MCP descriptors in `session/new`; the
bridge ignores and never forwards them, but the local bridge process can see
them. Bruno loads its own tools and MCP servers from AI-Agents.

## Conversation and approval behavior

The ACP session ID is Bruno's stable `chatId`. Each prompt gets a unique
`turnId`, which is kept in a private file under OpenMausBot's persistent
`/data` volume until the AI-Agents response is delivered. Replaying an
interrupted prompt uses the same turn ID; a different prompt is rejected until
the interrupted one is retried.

Bruno's normal write preview and text approval flow are preserved: reply `yes`
in the same conversation to approve. ACP cancellation is best effort. The
AI-Agents runtime may finish an in-flight model or tool call after its HTTP
client disconnects; the bridge warns about this and retains the turn ID for
safe recovery.

The bridge accepts text prompts only. It does not route OpenMausBot's MCP tools
to Bruno.

## Verification

Run the isolated bridge tests:

```sh
node --test deploy/bruno-acp/bridge.node-test.mjs
```

After configuring a disposable OpenMausBot bot, test a memory save, its
confirmation in the same chat, session resumption, and an interrupted-turn
retry. Do not verify writes against a production memory or connected account.
