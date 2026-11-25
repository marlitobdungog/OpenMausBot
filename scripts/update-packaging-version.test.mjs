import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { updatePackagingVersion } from "./update-packaging-version.mjs";

const roots = new Set();

function fixture(version = "v0.1.175") {
  const root = mkdtempSync(join(tmpdir(), "omb-packaging-version-"));
  roots.add(root);
  mkdirSync(join(root, "packaging"));
  writeFileSync(join(root, "packaging/release.json"), `${JSON.stringify({
    version,
    images: { API: `asia-southeast1-docker.pkg.dev/myassistant-440206/docker-repo/openmausbot-omb:${version}` },
  }, null, 2)}\n`);
  writeFileSync(join(root, "packaging/docker-compose.yml"), "services:\n  omb:\n    image: ${API:?OpenMausBot image is missing from release.json}\n");
  return root;
}

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots.clear();
});

describe("updatePackagingVersion", () => {
  it("updates the release version and the matching image tags", () => {
    const root = fixture();

    updatePackagingVersion(root, "v0.1.180");

    const release = JSON.parse(readFileSync(join(root, "packaging/release.json"), "utf8"));
    expect(release).toEqual({
      version: "v0.1.180",
      images: { API: "asia-southeast1-docker.pkg.dev/myassistant-440206/docker-repo/openmausbot-omb:v0.1.180" },
    });
    expect(readFileSync(join(root, "packaging/docker-compose.yml"), "utf8"))
      .toContain("image: ${API:?OpenMausBot image is missing from release.json}");
  });

  it("leaves files unchanged when the existing image tag does not match", () => {
    const root = fixture();
    const releasePath = join(root, "packaging/release.json");
    const composePath = join(root, "packaging/docker-compose.yml");
    const release = JSON.parse(readFileSync(releasePath, "utf8"));
    release.images.API = "asia-southeast1-docker.pkg.dev/myassistant-440206/docker-repo/openmausbot-omb:v0.1.174";
    writeFileSync(releasePath, `${JSON.stringify(release, null, 2)}\n`);
    const beforeRelease = readFileSync(releasePath, "utf8");
    const beforeCompose = readFileSync(composePath, "utf8");

    expect(() => updatePackagingVersion(root, "v0.1.180"))
      .toThrow("packaging/release.json API image tag must match its version.");
    expect(readFileSync(releasePath, "utf8")).toBe(beforeRelease);
    expect(readFileSync(composePath, "utf8")).toBe(beforeCompose);
  });
});
