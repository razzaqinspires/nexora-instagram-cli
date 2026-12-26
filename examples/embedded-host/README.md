# Embedded NEXORA Host Example

This is a minimal Node.js host application that installs NEXORA through a local Git submodule dependency and imports the in-process bridge. The host owns the only HTTP server.

## 1. Add NEXORA to another repository

Run these commands from the root of the host application:

```bash
git submodule add https://github.com/razzaqinspires/nexora-instagram-cli.git vendor/nexora-instagram-cli
git submodule update --init --recursive
npm pkg set "dependencies.nexora-instagram-cli=file:vendor/nexora-instagram-cli"
npm install
```

Commit the submodule pointer, `.gitmodules`, `package.json`, and `package-lock.json` to the host repository. Other developers clone it with:

```bash
git clone --recurse-submodules <HOST_REPOSITORY_URL>
cd <HOST_REPOSITORY_DIRECTORY>
npm ci
```

The submodule pins a specific NEXORA commit in the host repository. Update that pointer intentionally when upgrading NEXORA.

## 2. Copy the host server

Copy `server.mjs` from this example into the host application. Its import is:

```js
import { createNexoraBridge } from 'nexora-instagram-cli';
```

The server uses Node's built-in `http` module. It does not invoke `npm start` from NEXORA, spawn a second NEXORA server, or open the interactive Control Center.

## 3. Configure and start the host

Use the host's secret manager or process environment. Do not commit the real token:

```bash
export HOST_BIND=127.0.0.1
export HOST_PORT=8788
export HOST_API_TOKEN="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")"
export NEXORA_CONFIG_PATH=config/config.json

node server.mjs
```

`NEXORA_CONFIG_PATH` is relative to the root of the NEXORA checkout inside `vendor/nexora-instagram-cli`, not relative to the host repository. On the first safe command, NEXORA creates its own local config from the tracked template and never overwrites an existing config. Runtime config, queue, session, permission records, and downloads remain in the NEXORA checkout and are Git-ignored.

The server defaults to `127.0.0.1`. Do not expose it to the public internet without a trusted reverse proxy, TLS, authentication, authorization, rate limits, and network controls. The bearer token in this example is a minimal local demonstration, not a complete production API security system.

## 4. Read-only endpoints

`GET /health` is a public host health check. NEXORA routes require:

```http
Authorization: Bearer <HOST_API_TOKEN>
```

Available routes:

- `GET /api/nexora/queue/ready` — reads the queued jobs and schedule metadata.
- `GET /api/nexora/auth/status` — inspects local authentication state without attempting login.
- `GET /api/nexora/doctor` — runs the NEXORA diagnostics command.

The example intentionally exposes no upload, permission bypass, permission approval, or Autopilot LIVE endpoint. A production host must implement its own user authentication and per-action authorization before exposing those operations. NEXORA's explicit publishing confirmations and Permission Gate remain in force.

## 5. Test the installation and single-server integration

From the NEXORA repository root:

```bash
npm run test:embedded-host
```

The smoke test creates a temporary host project outside the repository, installs the local package dependency using `file:vendor/nexora-instagram-cli`, starts the host server, checks bearer authentication, calls read-only Bridge routes, and removes only its own temporary fixture files.

It does not log in to Instagram, download media, or publish content.

## Runtime dependencies

The JavaScript bridge runs in the host Node.js process. Some NEXORA media/auth operations may launch a short-lived Python worker because the current `instagrapi` adapter is Python-based; that worker is not a server. Install the pinned Python requirements and configure `NEXORA_PYTHON`, `yt-dlp`, `ffmpeg`, and `ffprobe` on the host when the selected NEXORA operations need them.
