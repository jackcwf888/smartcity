# Paperclip Local API Model Adapter: GitHub and Deploy Notes

Date: 2026-06-08
VPS: jack@113.90.147.118:1322
Project path: /home/jack/paperclip-src
Deploy path: /home/jack/paperclip-deploy
Data path: /home/jack/paperclip-data
Public URL: https://ai.jackcwf.com

## Current Git State

Paperclip source is now associated with the user's GitHub repository while keeping the upstream remote.

```bash
cd /home/jack/paperclip-src
git remote -v
```

Expected remotes:

```text
origin   https://github.com/jackcwf888/smartcity.git
upstream https://github.com/paperclipai/paperclip.git
```

Current branch:

```text
custom/local-api-model
```

Committed change:

```text
fb9b24db Add local API model adapter
```

Remote branch pushed successfully:

```text
origin/custom/local-api-model
```

GitHub PR creation URL:

```text
https://github.com/jackcwf888/smartcity/pull/new/custom/local-api-model
```

## What Was Implemented

Added a new independent Paperclip adapter type:

```text
local_api_model
```

The adapter is intended for local or LAN OpenAI-compatible APIs. It does not replace or remove existing adapters such as Claude Code, ACPX, Codex, Hermes Agent (local), or OpenClaw Gateway.

Default local model API:

```text
Base URL: http://127.0.0.1:28909/v1
Model: gemma-4-12B-it-Q4_K_M.gguf
```

The API key is not hardcoded in source. Provide it through the UI `apiKey` field or environment variables such as `LOCAL_API_MODEL_API_KEY`, `OPENAI_API_KEY`, or `GEMMA_API_KEY`.

Important added files:

```text
server/src/adapters/local-api-model/index.ts
server/src/adapters/local-api-model/execute.ts
server/src/adapters/local-api-model/test.ts
ui/src/adapters/local-api-model/index.ts
cli/src/adapters/local-api-model/index.ts
scripts/smoke/local-api-model-gemma.sh
```

Important registration files changed:

```text
server/src/adapters/registry.ts
server/src/adapters/builtin-adapter-types.ts
packages/shared/src/constants.ts
ui/src/adapters/registry.ts
ui/src/adapters/adapter-display-registry.ts
ui/src/adapters/use-adapter-capabilities.ts
cli/src/adapters/registry.ts
```

Also included existing local deployment/build fixes that were already present in the working tree:

```text
Dockerfile
server/src/adapters/registry.ts
ui/src/adapters/use-adapter-capabilities.ts
```

## Tests Already Run

Smoke test against the VPS local Gemma4 OpenAI-compatible API passed:

```bash
cd /home/jack/paperclip-src
LOCAL_API_MODEL_API_KEY='<gemma-api-key>' scripts/smoke/local-api-model-gemma.sh
```

Observed result:

```text
[local-api-model-smoke] checking source registration
[local-api-model-smoke] API key supplied via environment
[local-api-model-smoke] GET http://127.0.0.1:28909/v1/models
[local-api-model-smoke] POST http://127.0.0.1:28909/v1/chat/completions
[local-api-model-smoke] assistant: 成功
[local-api-model-smoke] pass
```

Offline typechecks passed without downloading more dependencies:

```bash
cd /home/jack/paperclip-src
pnpm --offline --filter @paperclipai/server typecheck
pnpm --offline --filter @paperclipai/ui typecheck
pnpm --offline --filter paperclipai typecheck
```

## What Is Not Done Yet

The new Docker image has not been built successfully yet.

Previous attempted image name:

```text
paperclip-local:local-api-model-20260606082851
```

That build was interrupted during the Debian `apt-get install` layer due slow package downloads. It did not replace the production Paperclip container.

Current production container should still be using:

```text
paperclip-local:v2026.529.0
```

Verify before resuming:

```bash
docker ps --format '{{.Names}}|{{.Image}}|{{.Status}}|{{.Ports}}' | rg paperclip
curl -fsS -I --max-time 5 http://127.0.0.1:3100/
```

## Resume Steps

1. Confirm the working tree is clean and on the right branch.

```bash
cd /home/jack/paperclip-src
git status
git branch --show-current
git log --oneline -1
```

Expected:

```text
On branch custom/local-api-model
nothing to commit, working tree clean
fb9b24db Add local API model adapter
```

2. Re-run the smoke test before building.

```bash
cd /home/jack/paperclip-src
LOCAL_API_MODEL_API_KEY='<gemma-api-key>' scripts/smoke/local-api-model-gemma.sh
```

3. Build a new image.

```bash
cd /home/jack/paperclip-src
export IMAGE_NAME="paperclip-local:local-api-model-$(date +%Y%m%d%H%M%S)"
export DOCKER_BUILDKIT=1
export BUILDKIT_PROGRESS=plain
docker build --progress=plain \
  --build-arg USER_UID=$(id -u) \
  --build-arg USER_GID=$(id -g) \
  -t "$IMAGE_NAME" .
```

If Debian package downloads are slow again, wait or consider configuring a faster Docker build apt mirror. Do not switch the production container until the image build succeeds.

4. Deploy only after the image exists.

```bash
docker image inspect "$IMAGE_NAME" >/dev/null
cd /home/jack/paperclip-deploy
cp .env ".env.bak.$(date +%Y%m%d%H%M%S)"
sed -i "s#^IMAGE_NAME=.*#IMAGE_NAME=$IMAGE_NAME#" .env
docker compose --env-file .env -f docker-compose.yml up -d
```

This should keep the same persistent data mount:

```text
/home/jack/paperclip-data:/paperclip
```

Do not change `PAPERCLIP_DATA_DIR`, `PAPERCLIP_HOME`, or `PAPERCLIP_INSTANCE_ID` unless intentionally migrating data.

5. Health checks after deploy.

```bash
curl -fsS -I --max-time 10 http://127.0.0.1:3100/
docker compose --env-file /home/jack/paperclip-deploy/.env -f /home/jack/paperclip-deploy/docker-compose.yml logs --tail 120 paperclip
```

6. UI verification.

Open:

```text
https://ai.jackcwf.com
```

In an agent's Configuration, verify Adapter type includes:

```text
Local API Model
```

Use configuration:

```text
Base URL: http://127.0.0.1:28909/v1
Model: gemma-4-12B-it-Q4_K_M.gguf
API key: <gemma-api-key>
```

Then create a minimal issue:

```text
请用一句中文介绍你自己。
```

## GitHub Notes

The branch has already been pushed:

```bash
cd /home/jack/paperclip-src
git push -u origin custom/local-api-model
```

If pushing again over HTTPS from the VPS, disable broken VS Code askpass/proxy helpers if needed:

```bash
unset GIT_ASKPASS SSH_ASKPASS VSCODE_GIT_ASKPASS_NODE VSCODE_GIT_ASKPASS_MAIN VSCODE_GIT_IPC_HANDLE
git -c credential.helper= -c core.askPass= -c http.proxy= -c https.proxy= push
```

For GitHub PAT, the successful token needed permissions that allowed pushing workflow files, because the Paperclip history contains `.github/workflows/docker.yml`.
