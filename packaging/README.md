# appctl packaging

This package installs the OpenMausBot server with a plain-HTTP Caddy socket
proxy. Put Traefik or Tailscale in front to handle external routing and TLS.
The proxy listens on `OMB_HTTP_PORT` (default `8081`) and is bound to
`127.0.0.1` by default.

If the proxy runs in another container, configure `OMB_BIND_ADDRESS` so it can
reach the host port, and set `OMB_TRUSTED_PROXY_CIDRS` to the proxy addresses
Caddy sees. When that proxy terminates TLS, also set `OMB_PUBLIC_URL` to its
HTTPS address and `OMB_HTTPS_HOST` to the hostname. A non-loopback bind
requires an explicit trusted-proxy range.

Build the installer package with:

```sh
appctl package build --path .
```

To build and push the project image to Google Artifact Registry, then publish
the appctl release that points to it:

```sh
make release
```

The image is built from the repository-root `Dockerfile` and tagged using
`VERSION`, so the pushed image contains this checkout's application code.
`docker-push.sh` builds and pushes directly through BuildKit using Docker
context `zorin` by default; the build context is sent from this checkout to
that Docker host. Set
`DOCKER_CONTEXT` to select another Docker context. It uses `gcloud` and the
`asia-southeast1-docker.pkg.dev` repository and keeps image tags immutable,
skipping the push when a tag already exists. Set `ENGINES` when running
`make release` to change the baked-in CLI packages; the default is GitHub
Copilot. Publishing also requires the
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` variables required by
appctl. On the host, Compose pulls the prebuilt image listed in
`release.json`; it does not build an image locally. The host's Docker daemon
must have reader access to the private Artifact Registry repository before
`openmausbot pull` can fetch the image.

Install on a remote host with:

```sh
appctl app install --manifest-file packaging/package.json --target remote --ip user@host
```

After updating the package, run `openmausbot pull` and `openmausbot up` on the
host to pull and apply the new image.

The application data stays in Docker's named `openmausbot_data` volume across
container updates. Do not remove it with `docker compose down -v` unless you
intend to delete the data.
