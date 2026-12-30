# <img src="assets/icon.png" width="36" height="36" alt=""> Agent Swarm

English · [简体中文](README.zh-CN.md)

Keep the conversation where you made the plan. Your current Orca terminal session coordinates the work, and each teammate gets a separate terminal in the same workspace. Teammates can message each other directly and report back to you through the coordinator.

**Independent community project.** Agent Swarm is unaffiliated with Orca or Stably. The [Markdown skill](skills/agent-swarm/SKILL.md) runs through Orca’s native CLI. The optional sidebar shows assignments, mail and the connections between sessions. Closing the sidebar leaves the terminals running.

![Agent Swarm cover](assets/cover.png)

## Before you start

- Use Orca **1.4.327 or later** with a local, Orca-managed terminal. Run `orca --version` there and check that your client preserves `ORCA_TERMINAL_HANDLE`. Each terminal needs its own handle.
- The tested setup is macOS, Orca 1.4.327 and Codex CLI. For other clients, verify skill discovery, terminal launch and wake-up on incoming mail. This workflow covers local terminals only. Structured chat, remote hosts and Windows have not been tested.
- The sidebar supports English and Simplified Chinese. The skill instructions are in Chinese. Both the coordinator and teammates need read access to the skill file.

## Install the skill

The plugin and skill install and update separately. If you already have the sidebar, open **Help → Install the skill**. The sidebar checks the manifest and skill file in the running plugin’s directory. Use the command for that copy when available, or copy the installation prompt for your AI assistant. It asks the assistant to verify the source, avoid overwriting another skill, and check the installation without starting a swarm.

For a local checkout, confirm it contains `skills/agent-swarm/SKILL.md` and matches the plugin version you intend to use. Check for an existing skill with the same name. From the checkout root, run the [Vercel Labs skills CLI](https://github.com/vercel-labs/skills#quick-start) with Node.js 22.20 or later.

```sh
npx skills add . --skill agent-swarm -g --copy
```

The dot selects this directory. The sidebar supplies the installed package’s absolute skill path instead. Run its command in a trusted directory on the plugin host. The `--copy` flag keeps the skill usable if an update removes the old package. The `-g` flag makes the skill available across projects for your user account. Select the client when prompted or append `--agent codex` to [target Codex explicitly](https://github.com/vercel-labs/skills/blob/main/docs/commands.md). The installer may detect a client automatically.

For manual setup, copy the entire `skills/agent-swarm/` directory into your client’s skills directory. For clients that read `~/.agents/skills`, the resulting file is `~/.agents/skills/agent-swarm/SKILL.md`. You can also give the session the file’s absolute path and ask it to read the instructions directly.

## Start in your existing session

Discuss a goal and assign separate files to each writer. If your client supports slash commands, send the following in that same terminal. Codex users can substitute `$agent-swarm` for `/agent-swarm`.

```text
/agent-swarm Implement the plan we just discussed in parallel
```

The coordinator opens one Orca Run for the goal. Teammates inherit its agent type unless you specify another installed agent in your request. If the coordinator cannot identify a unique match, it asks you to choose. Everyone shares the working tree, so concurrent edits to the same files can conflict.

To resume, give the coordinator the **original Run ID**. One session can coordinate multiple Runs. Wake-ups can arrive together, so the skill tracks each Run and message separately. Closing a teammate’s terminal may prevent further wake-ups.

## Install the optional sidebar

**Review the source and permissions first.** The plugin runs a `trusted-worker` with your local account’s permissions. It calls the Orca CLI to list Runs, read mail, inspect agents and terminals, send messages, switch sessions and open a browser pane. The worker can access files and network resources available to your account. Only install code you trust. The command in Help contains a local path. Redact it before sharing.

From a reviewed copy of the plugin root, run these commands. If Orca requests approval, verify the source, version, permissions and fingerprint before using the approval command it displays.

```sh
orca plugin validate . --json
orca plugin check . --json
orca plugin install . --json
```

**After publication only.** The planned release repository is `cnzgray/orca-agent-swarm`. Once the maintainer publishes the matching tag, you can install version 0.1.0 with `orca plugin install cnzgray/orca-agent-swarm@v0.1.0 --json`. For the matching skill, use `npx skills add cnzgray/orca-agent-swarm@v0.1.0 --skill agent-swarm -g --copy` after publication. Until then, use the local instructions above.

Run `orca plugin list --json` and find the intended entry in `result.plugins`. Check its version and source, especially if several copies are installed. Replace `PLUGIN_KEY` below with its full `pluginKey`. A folder install typically uses `local.agent-swarm`. The planned Git release is expected to use `cnzgray.agent-swarm`. Check the installed key before using it.

```sh
orca plugin open PLUGIN_KEY --panel swarm --json
```

### Match the skill to the installed version

For a folder, Git or catalog install, prefer the skill bundled with the running plugin. If the sidebar cannot verify the package, check the plugin key, source and version in `orca plugin list --json`. Use a verified local copy of that version. A catalog mirror can have different commit IDs from the author’s repository. If the source is ambiguous, ask the maintainer before installing.

To update the plugin, use `orca plugin update PLUGIN_KEY --json`, then check the new version and update the skill separately. Keep any previous standalone board data you need. The plugin neither imports nor deletes that history.

## Using the sidebar

**Find a session.** Select a swarm and a member to see their assignment and status. Choose **Go to session** to switch terminals. A selected member can be idle or waiting for approval. Handle approval requests in the original session.

![Swarm list and member details](assets/sidebar.png)

**Follow the conversation.** Choose **Open right** for the graph and mail side by side. Arrows follow sender and recipient addresses in the latest 200 messages, including registrations. **Keep the split URL private.** Its fragment contains a bearer token for this Run. Anyone with the token and local access can read mail, send messages and focus sessions. The server listens on `127.0.0.1` and closes after five minutes without authorized requests. Reopen the pane from the sidebar if it disconnects.

![Message graph and mail in the right pane](assets/map.png)

**Send a message.** Choose **Set recipient** or pick a recipient in the form. Each message goes to one address. Typing an @name in the body does not send another copy. Queued and read receipts do not establish task completion. Wait for a report with evidence.

![Recipient selection and delivery receipt](assets/mail.png)

## Data and history

- The worker passes outgoing message bodies and split URLs as CLI arguments. Local process inspection or diagnostics may expose them. Hide the address bar in screenshots and redact logs before sharing.
- Orca stores Run mail. The sidebar reads marked, non-legacy Runs whose objectives start with `[orca-swarm] ` including the trailing space. This prefix and the registration subject `orca-swarm:member` are internal protocol fields preserved for existing swarms. Invoke the skill as `agent-swarm`. A Run view can include mail from all its mailboxes. Direct delivery gives no privacy guarantee within the Run. Keep secrets out of briefs and messages.
- Panel messages use `plugin:PLUGIN_KEY` as their sender. A sender label alone cannot authenticate a person or authorize a new action. Only the current key is labeled as the panel. Other keys, including older sender addresses, remain visible as raw addresses.
- The mail view shows the latest 40 messages. To rebuild the roster, the worker reads up to 200, 800, 3,200 or 12,800 messages as needed. The first valid registration binds a name to a terminal within a Run. If the roster is incomplete, contact only the verified coordinator until the history can be checked.
- For earlier mail, replace R with the bare Run ID and increase the limit as needed. Reading the inbox leaves unread status intact. Orca determines how much history remains available.

```sh
orca orchestration run-show --environment local --id R --full --json
orca orchestration inbox --environment local --run R --full --limit 200 --json
```

## Troubleshooting and development

If a Run is missing, check the objective prefix and the active installation. If delivery fails, verify the terminal is still connected before retrying. When reporting a problem, include the Orca and plugin versions, installation method, steps and a redacted error. Remove tokens, paths, session identifiers and mail contents.

For local checks run `npm test` and `orca plugin check . --json`. With Playwright and Chromium available, run `node test/ui.mjs`. Set `CHROMIUM` for the executable and `SHOTS` for optional screenshots. The browser tests simulate the host bridge. Verify desktop permissions, navigation and split layout separately.

See the [native mail protocol](docs/native-cli.md) and [community release checklist](docs/marketplace.md) in Chinese.

## License

[MIT](LICENSE)
