#!/bin/sh
set -eu

REGISTRY="asia-southeast1-docker.pkg.dev"
PROJECT="myassistant-440206"
REPOSITORY="docker-repo"
APP_NAME="openmausbot"
SERVICE="omb"
VERSION="$(cat VERSION)"
IMAGE="${REGISTRY}/${PROJECT}/${REPOSITORY}/${APP_NAME}-${SERVICE}:${VERSION}"
DOCKER_CONTEXT="${DOCKER_CONTEXT:-zorin}"
ENGINES="${ENGINES-@github/copilot}"

if ! gcloud auth print-identity-token >/dev/null 2>&1; then
  gcloud auth login
fi

if existing="$(gcloud artifacts docker images describe "$IMAGE" --format='value(image_summary.digest)' 2>&1)"; then
  echo "Image tag already exists; keeping it immutable and skipping push: $IMAGE"
  exit 0
elif ! printf '%s\n' "$existing" | grep -q 'Image not found'; then
  printf '%s\n' "$existing" >&2
  exit 1
fi

docker --context "$DOCKER_CONTEXT" info >/dev/null
gcloud auth configure-docker "$REGISTRY"
docker --context "$DOCKER_CONTEXT" buildx build \
  --platform linux/amd64 \
  --build-arg "ENGINES=${ENGINES}" \
  --tag "$IMAGE" \
  --push \
  .
