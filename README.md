# <img src="assets/icon.png" width="36" height="36" alt=""> Agent Swarm

English · [简体中文](README.zh-CN.md)

Start where you discussed the plan. A coordinator in the target Orca workspace assigns work to teammates in separate terminals. They exchange evidence directly, and the conversation where you started gets the result.

**Independent community project.** Agent Swarm is unaffiliated with Orca or Stably. The [Markdown skill](skills/agent-swarm/SKILL.md) runs through Orca’s native CLI. The optional sidebar shows assignments, mail and the connections between sessions. Closing the sidebar leaves the terminals running.

![Agent Swarm cover](assets/cover.png)

## Before you start

- Use Orca **1.4.327 or later** on the local host. Run `orca --version` to check the CLI. Each participating terminal needs its own `ORCA_TERMINAL_HANDLE`. A Bot Home Chat uses its verified chat identity.
- On macOS with Orca 1.4.327 and Codex CLI, isolated tests verified target worktree placement and a return message to an ordinary source terminal. Bot Home identity checks rely on read-only host data and source inspection. End-to-end Bot delivery and wake-up remain unverified. Other clients, remote hosts and Windows need separate testing.
- The sidebar supports English and Simplified Chinese. The v0.2.0 skill is written in English and directs the coordinator and teammates to use your current language in all communication. Both the coordinator and teammates need read access to the skill file.

## Install the skill

The plugin and skill install and update separately. If you already have the sidebar, open **Help → Install the skill**. The sidebar checks the manifest and skill file in the running plugin’s directory. Use the command for that copy when available, or copy the installation prompt for your AI assistant. It asks the assistant to verify the source, avoid overwriting another skill, and check the installation without starting a swarm.

For a local checkout, confirm it contains `skills/agent-swarm/SKILL.md` and matches the plugin version you intend to use. Check for an existing skill with the same name. From the checkout root, run the [Vercel Labs skills CLI](https://github.com/vercel-labs/skills#quick-start) with Node.js 22.20 or later.

```sh
npx skills add . --skill agent-swarm -g --copy
```

The dot selects this directory. The sidebar supplies the installed package’s absolute skill path instead. Run its command in a trusted directory on the plugin host. The `--copy` flag keeps the skill usable if an update removes the old package. The `-g` flag makes the skill available across projects for your user account. Select the client when prompted or append `--agent codex` to [target Codex explicitly](https://github.com/vercel-labs/skills/blob/main/docs/commands.md). The installer may detect a client automatically.

For manual setup, copy the entire `skills/agent-swarm/` directory into your client’s skills directory. For clients that read `~/.agents/skills`, the resulting file is `~/.agents/skills/agent-swarm/SKILL.md`. You can also give the session the file’s absolute path and ask it to read the instructions directly.

## Continue or start in your session

Tell the session what to do next, where to work and how to verify success. For a first start, explicitly ask for a swarm. For a client with slash commands, send the following in your existing session. Codex users can replace `/agent-swarm` with `$agent-swarm`.

```text
/agent-swarm Implement the plan we just discussed in parallel
```

### Keep the same swarm

The skill first recovers this session’s Run ID, target workspace, coordinator, roster and history. For a supervising terminal or Bot Home Chat, it also verifies the original route to the target coordinator. A missing receipt, a failed lookup or multiple plausible Runs calls for clarification. The skill never chooses by title or recency alone.

An explicit first start can create a Run when none exists. After that, only a request for a separate swarm or an independent objective that requires isolation warrants another Run. Development, commits, review, testing, integration, refactoring, UI work and role changes all continue the existing Run. A Run stays in its original workspace.

### Where the work runs

- **Current project.** Keep the verified coordinator. For a first start in the current project, your terminal can coordinate directly. Teammates share that workspace, each in a separate terminal. They inherit the coordinator’s agent type unless you specify an installed alternative. If the type is unclear, the coordinator asks you to choose.
- **Another project.** Name an existing Orca workspace to reuse it. Your original terminal or verified Bot Home Chat supervises. Resume the mapped coordinator in the target workspace. When a separate swarm is authorized and needs a coordinator, Orca launches one there. The coordinator reports the Run ID, terminal handle and workspace ID to the source. Work waits for a verified return path. A Bot reply may need manual attention in the original chat.
- **New branch.** Request a separate branch explicitly. Orca creates a worktree with the target repository’s main worktree as its parent and `main` as the Git base. The coordinator checks both before starting agents. Changing directories alone cannot move an Orca session between workspaces.

The skill checks each terminal’s connection, agent identity, workspace and Run registration before routing work. If a check fails, it pauses delivery. Inspect the original session and target terminal before retrying. A connected shell may still be waiting for sign-in.

### How work continues

The coordinator manages scope, dependencies, risk, acceptance evidence and delivery. Teammates own implementation, investigation, authorized commits, review, fixes, integration and testing. Reading their evidence does not replace independent review. They share interface decisions and evidence directly. Writers get separate scopes. The coordinator reuses existing teammates and adds teammates when independent review, QA or parallel work warrants it.

For example, after a frontend and backend change, a reviewer can send findings to the authors for fixes, recheck the result and hand it to QA for an integrated test. The coordinator advances applicable steps as reports arrive and refers decisions outside the agreed scope to you.

Suppose `api`, `desktop` and `mobile` finish work on the same issue. When you ask for a commit, a qualified existing teammate handles it. When you then ask product and design to rethink the interface, only the missing `product` and `design` roles join. The same Run retains its history and all three original teammates can take further assignments.

If context is missing, provide the **original Run ID** and target workspace. The coordinator ends its turn while waiting for reports and resumes on a wake-up. One coordinator can handle multiple Runs, even when several notifications arrive together. Closing a terminal can prevent further wake-ups.

## Install the optional sidebar

**Review the source and permissions first.** The plugin runs a `trusted-worker` with your local account’s permissions. It calls the Orca CLI to list Runs, read mail, inspect agents and terminals, send messages, switch sessions and open a browser pane. The worker can access files and network resources available to your account. Only install code you trust. The command in Help contains a local path. Redact it before sharing.

From a reviewed copy of the plugin root, run these commands. If Orca requests approval, verify the source, version, permissions and fingerprint before using the approval command it displays.

```sh
orca plugin validate . --json
orca plugin check . --json
orca plugin install . --json
```

Run these commands to install [Agent Swarm v0.2.0](https://github.com/cnzgray/orca-agent-swarm/tree/v0.2.0). The first installs the plugin and the second installs the matching skill.

```sh
orca plugin install cnzgray/orca-agent-swarm@v0.2.0 --json
npx skills add cnzgray/orca-agent-swarm@v0.2.0 --skill agent-swarm -g --copy
```

Run `orca plugin list --json` and find the intended entry in `result.plugins`. Check its version and source, especially if several copies are installed. Replace `PLUGIN_KEY` below with its full `pluginKey`. A folder install typically uses `local.agent-swarm`. For the Git installation, look for `cnzgray.agent-swarm`. Check the installed key before using it.

```sh
orca plugin open PLUGIN_KEY --panel swarm --json
```

### Match the skill to the installed version

For a folder, Git or catalog install, prefer the skill bundled with the running plugin. If the sidebar cannot verify the package, check the plugin key, source and version in `orca plugin list --json`. Use a verified local copy of that version. A catalog mirror can have different commit IDs from the author’s repository. If the source is ambiguous, ask the maintainer before installing.

Use `orca plugin update PLUGIN_KEY --json` to update the plugin. Git installs from version tags follow the newest version tag. Installs pinned to a commit stay there. Upgrading to v0.2.0 may require approval for `storage:own` to save archive preferences. Verify the installed version and update the skill separately. Keep any previous standalone board data you need. The plugin neither imports nor deletes that history.

## Using the sidebar

**Find a swarm.** Filter by title or any part of a Run ID. Swarms with identical titles show distinct ID suffixes. Sort by recent activity, newest first, name or member count. When sorting by member count, Runs with unknown counts come last. Clearing a search keeps the sort order. Returning from a Run restores your place in the list.

**Read the timestamps.** Both lists show local times for creation (calendar) and last update (clock), even when they match. Hover over either time for seconds and the time zone. **Newest first** sorts by the Run’s original creation time. **Recent activity** sorts by the latest valid timestamp across Run creation, Run updates and all messages the sidebar can read. With no messages or later Run updates, the update time matches creation. If no valid timestamp is available, the update time is unknown. Unknown times sort last.

**Archive or restore a swarm.** In the sidebar, select **Archive** on the right of a row to hide that swarm from the default **Current** list. Choose **Archived** below the search box to open its details or select **Restore** on the right to return it to **Current**. Switching lists preserves your search and sort order. Archiving is manual and only changes this plugin’s list. It leaves the Run, native mail and terminals intact. The skill can still reuse the same Run without restoring it first.

**Explore the four views.** Select a swarm in the sidebar. Choose **Open right** to use the same views in a wider pane. The Run title, member count, message count and start time stay visible as you switch views.

- **Overview** shows assignments and the latest reports from registered teammates. Each segment represents one teammate, excluding the coordinator. A `[done]` or `[blocked]` report to the coordinator updates that teammate’s status. A new `handoff` or `dispatch` from the coordinator updates the assignment and resets its status to pending. Earlier reports remain in the mail history. Incomplete history makes progress unavailable.
- **Board** shows the latest 40 messages in chronological order. Choose one recipient in the composer at the bottom. An @name in the body does not forward the message. Switching views within the same Run keeps your draft. Queued or read mail does not establish completion.
- **Members** lists each assignment, terminal status, agent type and sent count when available. Expand a row for sent and received counts, session details and actions. Choose **Go to session** to handle approvals in the original terminal. Check the teammate’s report before marking work complete.
- **Graph** places the coordinator in the center. Arrows connect senders to recipients in the latest 200 messages, including registrations. Replay follows the recorded sender and recipient in sequence. You can stop it at any time.

**Keep the split URL private.** Its fragment contains a bearer token for this Run. Anyone with the token and local access can read mail, send messages and focus sessions. The server listens on `127.0.0.1` and closes after five minutes without authorized requests. Reopen the pane from the sidebar if it disconnects.

<details>
<summary>Agent Swarm v0.2.0 screenshots</summary>

![Swarm list, task overview and member status](assets/sidebar.png)

![Directed message replay in the relationship graph](assets/map.png)

![Board with a selected recipient and queued message receipt](assets/mail.png)

</details>

## Data and history

- The worker passes outgoing message bodies and split URLs as CLI arguments. Local process inspection or diagnostics may expose them. Hide the address bar in screenshots and redact logs before sharing.
- Archiving uses `storage:own` to keep preferences in the plugin’s private local storage across restarts. Each archived Run uses one key containing its ID with the value `true`. Restoring the Run removes that key. Orca 1.4.327 allows 1,024 keys per plugin.
- Orca stores Run mail. The sidebar reads marked, non-legacy Runs whose objectives start with `[orca-swarm] ` including the trailing space. This prefix and the registration subject `orca-swarm:member` are internal protocol fields preserved for existing swarms. Invoke the skill as `agent-swarm`. A Run view can include mail from all its mailboxes. Direct delivery gives no privacy guarantee within the Run. Keep secrets out of briefs and messages.
- Panel messages use `plugin:PLUGIN_KEY` as their sender. A sender label alone cannot authenticate a person or authorize a new action. Only the current key is labeled as the panel. Other keys, including older sender addresses, remain visible as raw addresses.
- To rebuild the roster, the worker reads up to 200, 800, 3,200 or 12,800 messages as needed. The first valid registration binds a name to a terminal within a Run. If the roster is incomplete, contact only the verified coordinator until the history can be checked.
- For earlier mail, replace R with the bare Run ID and increase the limit as needed. Reading the inbox leaves unread status intact. Orca determines how much history remains available.

```sh
orca orchestration run-show --environment local --id R --full --json
orca orchestration inbox --environment local --run R --full --limit 200 --json
```

## Troubleshooting and development

If a Run is missing, check the objective prefix and the active installation. If delivery fails, verify the terminal is still connected before retrying. When reporting a problem, include the Orca and plugin versions, installation method, steps and a redacted error. Remove tokens, paths, session identifiers and mail contents.

For local checks run `npm test` and `orca plugin check . --json`. With Playwright and Chromium available, run `node test/ui.mjs`. Set `CHROMIUM` for the executable and `SHOTS` for optional screenshots. The browser tests simulate the host bridge. Verify desktop permissions, navigation and split layout separately.

See the [native mail protocol](docs/native-cli.md) and [community release checklist](docs/marketplace.md) in Chinese.

## Acknowledgments

Thank you to Alma Swarm (蜂巢) for inspiring how Agent Swarm coordinates assignments, supports direct communication between teammates and organizes its interface into Overview, Board, Members and Graph.

## License

[MIT](LICENSE)
