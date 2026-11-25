.PHONY: release package-release update-version run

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
