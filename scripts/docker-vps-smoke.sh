#!/bin/sh
set -eu
image=${1:?Pass a local server image tag}
container=$(docker run --pull=never --network none --cap-drop ALL --security-opt no-new-privileges \
  -e OMB_EXTRA_PATH=/tmp/fixture -d "$image")
trap 'docker rm -fv "$container" >/dev/null' EXIT
inside() { docker exec -i "$container" "$@"; }
inside sh -ec 'test "$(id -un)" = maus && ! command -v dockerd && test ! -e /var/run/docker.sock && docker --version && ssh -V'
inside node --input-type=module <<'NODE'
import { mkdirSync, writeFileSync } from "node:fs";
mkdirSync(process.env.OMB_DATA_DIR, { recursive: true });
mkdirSync("/tmp/fixture");
writeFileSync("/tmp/fixture/ssh", `#!/bin/sh
case "$*" in
  *"check -- fixture-vps") exit 0 ;;
  *"fixture-vps docker system dial-stdio"*)
    echo "$*" >> /tmp/transport
    while read -r line; do
      case "$line" in
        HEAD*) printf 'HTTP/1.1 200 OK\\r\\nAPI-Version: 1.52\\r\\nContent-Length: 0\\r\\n\\r\\n' ;;
        GET*containers/json*) printf 'HTTP/1.1 200 OK\\r\\nContent-Type: application/json\\r\\nContent-Length: 2\\r\\nConnection: close\\r\\n\\r\\n[]'; exit 0 ;;
      esac
    done ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
writeFileSync(process.env.OMB_DATA_DIR + "/config.json", JSON.stringify({ vps: { sshAlias: "fixture-vps" } }));
NODE
docker restart "$container" >/dev/null
inside node --input-type=module <<'NODE'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const get = async path => {
  const response = await fetch("http://127.0.0.1:8799/api/" + path, { signal: AbortSignal.timeout(25000) });
  assert.equal(response.status, 200);
  return response.json();
};
for (let attempt = 0; ; attempt++) {
  try { await get("health"); break; }
  catch (error) {
    if (attempt >= 45) throw error;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}
const inventory = await get("computers/vps");
console.log(inventory);
assert.equal(inventory.available, true);
assert.deepEqual(inventory.instances, []);
assert.match(readFileSync("/tmp/transport", "utf8"), /fixture-vps docker system dial-stdio/);
NODE
