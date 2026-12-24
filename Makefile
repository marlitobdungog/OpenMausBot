.PHONY: release package-release update-version run run-desktop installer

VERSION ?=
BRANCH ?= marlito
export VERSION BRANCH

release:
	./docker-push.sh
	appctl app release --path .

package-release:
	appctl app release --path .

run:
	docker compose -f compose.dev.yaml up -d --build

# Build a Mac DMG from this checkout. Does not install, update, or publish it.
installer:
	@bash scripts/build-local-mac-installer.sh

run-desktop:
	@set -eu; \
		pnpm dev:server & server_pid=$$!; \
		pnpm dev & vite_pid=$$!; \
		trap 'kill $$server_pid $$vite_pid 2>/dev/null || true' EXIT INT TERM; \
		for url in http://127.0.0.1:8799 http://127.0.0.1:5199; do \
			i=0; until curl -s -o /dev/null "$$url"; do \
				i=$$((i + 1)); test "$$i" -lt 120 || { echo "Timed out waiting for $$url" >&2; exit 1; }; \
				sleep 1; \
			done; \
		done; \
		pnpm dev:desktop

update-version:
	@set -eu; \
		test -n "$$VERSION" || { echo "Usage: make update-version VERSION=0.1.176" >&2; exit 2; }; \
		case "$$VERSION" in \
			v*) release_version="$${VERSION#v}" ;; \
			*) release_version="$$VERSION" ;; \
		esac; \
		printf '%s\n' "$$release_version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$$' || { echo "VERSION must be X.Y.Z or vX.Y.Z." >&2; exit 2; }; \
		tag="v$$release_version"; \
		test "$$(git branch --show-current)" = "$$BRANCH" || { echo "Switch to $$BRANCH before updating." >&2; exit 2; }; \
		test -z "$$(git status --porcelain)" || { echo "Commit or stash working-tree changes before updating." >&2; exit 2; }; \
		git fetch --no-tags upstream "refs/tags/$$tag:refs/tags/$$tag"; \
		git merge "$$tag"; \
		node scripts/update-packaging-version.mjs "$$tag"; \
		printf '%s\n' "$$tag" > VERSION; \
		git add -- VERSION packaging/release.json packaging/docker-compose.yml; \
		if ! git diff --cached --quiet -- VERSION packaging/release.json packaging/docker-compose.yml; then git commit -m "chore: update version to $$tag"; fi; \
		git push origin "$$BRANCH"
