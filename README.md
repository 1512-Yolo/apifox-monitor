# Apifox Monitor

[简体中文](project-docs/README.md)

Track API changes in selected Apifox folders on macOS. Apifox Monitor compares request and response definitions locally, keeps an encrypted change history, and can send field-level diffs to WeCom, Feishu, and DingTalk.

A field can change meaning without changing type. For example, if the description of `tasks[].expires_at` changes from “Unix time in seconds” to “Unix time in milliseconds”, the monitor shows both descriptions and the field path. It also detects added and removed fields, type changes, and changes to required flags and enum values.

## How it works

1. The Apifox CLI reads folder and endpoint lists from the project's main branch. The monitor selects the configured folders and their descendants, then fetches the matching HTTP endpoint definitions.
2. The first successful scan establishes a baseline. Later scans compare endpoints by ID, so endpoints that share a method and path stay distinct.
3. The monitor prints changes in the terminal and saves them to SQLite. If you enable webhooks, it also sends the changes to your selected group chats.

The monitor runs on your Mac and makes outbound requests. It needs no public callback URL and never calls the business endpoints described in your project. Terminal messages are currently in Chinese.

## Quick start

You'll need macOS, Node.js 22.18 or later, the Apifox CLI, and an Apifox Cloud account with read access to your project. The project was tested with Node.js 22.22.1 and Apifox CLI 2.2.12.

### 1. Install the CLI

Run these commands from the project root. If you use nvm, run `nvm use` first to select the version in `.nvmrc`.

```sh
npm install -g apifox-cli@2.2.12
apifox -v
```

Node.js runs the TypeScript source directly. You only need `npm ci` for development.

### 2. Configure your project

Create `config.json` in the project root using the template below. Keep existing settings if you already have this file.

```json
{
  "projectId": "",
  "accessToken": "",
  "folderIds": [],
  "intervalMinutes": 3,
  "wecomWebhookUrl": "",
  "feishuWebhookUrl": "",
  "feishuSecret": "",
  "dingtalkWebhookUrl": "",
  "dingtalkSecret": ""
}
```

Enter your [project ID](https://docs.apifox.com/6358540m0) and a personal [API access token](https://docs.apifox.com/api-access-token). Paste just the token value, without the `Bearer` prefix. Use a read-only account where possible.

**Keep `config.json` private.** It contains plaintext credentials. Git ignores it, but desktop sync and backup tools may still copy it. Restrict file access and list the available folder IDs.

```sh
chmod 600 config.json
./start.command --folders
```

### 3. Choose folders and start monitoring

Set `folderIds` to one or more IDs from the list, for example `[12345, 67890]`. Nested folders are included automatically. Set `intervalMinutes` to a positive whole number and restart the monitor after editing the configuration.

```sh
npm run once
npm start
```

The first command runs a single scan. The second checks immediately and repeats at the configured interval. Press **Ctrl+C** to stop. Run one monitor per subscription to avoid duplicate notifications.

## Commands

| Command | Effect |
| --- | --- |
| `./start.command --folders` | List folder IDs and paths without creating a baseline. |
| `npm run once` | Scan once and deliver pending notifications for enabled destinations. |
| `npm start` | Scan continuously, retrying failed checks on the next cycle. |
| `npm run history` | Show the 20 most recent scans with changes for the current subscription, offline. |
| `npm run db:clear` | Permanently clear snapshots, change history, and pending notifications for **all** local projects and subscriptions. |

Stop the monitor before clearing the database. The next scan creates a fresh baseline. Clearing data leaves your configuration, Keychain entry, and Apifox Cloud project intact.

## Optional webhook notifications

Leave all webhook URLs empty to keep reports on your Mac. To enable a platform, paste its complete HTTPS group robot URL into the corresponding setting. You can enable one destination per platform simultaneously.

| Platform | URL setting | Signing |
| --- | --- | --- |
| WeCom | `wecomWebhookUrl` | Keep the `key` query parameter in the URL. |
| Feishu | `feishuWebhookUrl` | Set `feishuSecret` if signature verification is enabled. |
| DingTalk | `dingtalkWebhookUrl` | Keep the `access_token` query parameter. Set `dingtalkSecret` if signing is enabled. |

If the robot requires a keyword, use `Apifox`. **Check group membership before enabling a destination.** Both one-time and continuous scans can send folder paths, endpoint names and IDs, field paths, and before-and-after values.

The monitor groups changes from each scan and splits long messages. Each destination receives up to 10 parts per cycle. Failed deliveries resume at the first unconfirmed part after the next successful scan, even after a restart. A lost acknowledgment can cause a duplicate. A new webhook URL does not receive the old destination's backlog.

## Storage and limitations

- The project ID, main branch, and selected folder ID set identify a subscription. Changing the selection starts a separate baseline. Returning to a previous selection resumes its history.
- SQLite stores the latest snapshot and change history at `~/Library/Application Support/apifox-monitor/monitor.db`. AES-256-GCM protects snapshot and diff contents. Timestamps and subscription hashes remain unencrypted. The encryption key lives in macOS Keychain under `apifox-monitor.local`. Losing it makes existing records unreadable.
- The monitor compares successful scans. It cannot reconstruct intermediate edits made between scans or while your Mac was asleep. Times indicate when changes were detected.
- Moving an endpoint into or out of a watched folder changes its membership. This alone does not establish whether the endpoint was created or deleted.
- The monitor follows numeric `#/definitions/<id>` references and reusable response components. For unresolved reference formats, it compares the reference value only.

## Development

```sh
npm ci
npm run typecheck
npm test
```

Tests use mock Apifox data, simulated webhook responses, and temporary databases. They require no production credentials.
