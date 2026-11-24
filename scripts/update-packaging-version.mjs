import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function updatePackagingVersion(root, nextVersion) {
  if (!/^v\d+\.\d+\.\d+$/.test(nextVersion)) throw new Error("Version must be vX.Y.Z.");

  const releasePath = resolve(root, "packaging/release.json");
  const composePath = resolve(root, "packaging/docker-compose.yml");
  const release = JSON.parse(readFileSync(releasePath, "utf8"));
  const currentVersion = release.version;
  const apiImage = release.images?.API;

  if (typeof currentVersion !== "string" || !/^v\d+\.\d+\.\d+$/.test(currentVersion)) {
    throw new Error("packaging/release.json must contain a valid version.");
  }
  if (typeof apiImage !== "string" || !apiImage.endsWith(`:${currentVersion}`)) {
    throw new Error("packaging/release.json API image tag must match its version.");
  }

  const compose = readFileSync(composePath, "utf8");
  const currentComposeImage = `image: openmausbot-marlito:${currentVersion}`;
  if (compose.split(currentComposeImage).length - 1 !== 1) {
    throw new Error("packaging/docker-compose.yml must contain exactly one image tag matching the release version.");
  }

  release.version = nextVersion;
  release.images.API = `${apiImage.slice(0, -currentVersion.length)}${nextVersion}`;
  writeFileSync(releasePath, `${JSON.stringify(release, null, 2)}\n`);
  writeFileSync(composePath, compose.replace(currentComposeImage, `image: openmausbot-marlito:${nextVersion}`));
}

const scriptPath = resolve(fileURLToPath(import.meta.url));
if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  const [version, ...extra] = process.argv.slice(2);
  if (!version || extra.length || !/^v\d+\.\d+\.\d+$/.test(version)) {
    console.error("Usage: node scripts/update-packaging-version.mjs vX.Y.Z");
    process.exitCode = 2;
  } else {
    const root = resolve(dirname(scriptPath), "..");
    try {
      updatePackagingVersion(root, version);
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    }
  }
}
