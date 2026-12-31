# <img src="assets/icon.png" width="36" height="36" alt=""> Agent Swarm

English · [简体中文](README.zh-CN.md)

Start where you discussed the plan. A coordinator in the target Orca workspace assigns work to teammates in separate terminals. They exchange evidence directly, and the conversation where you started gets the result.

**Independent community project.** Agent Swarm is unaffiliated with Orca or Stably. The [Markdown skill](skills/agent-swarm/SKILL.md) runs through Orca’s native CLI. The optional sidebar shows assignments, mail and the connections between sessions. Closing the sidebar leaves the terminals running.

![Agent Swarm cover](assets/cover.png)

## Before you start

- Use Orca **1.4.327 or later** on the local host. Run `orca --version` to check the CLI. Each participating terminal needs its own `ORCA_TERMINAL_HANDLE`. A Bot Home Chat uses its verified chat identity.
- On macOS with Orca 1.4.327 and Codex CLI, isolated tests verified target worktree placement and a return message to an ordinary source terminal. Bot Home identity checks rely on read-only host data and source inspection. End-to-end Bot delivery and wake-up remain unverified. Other clients, remote hosts and Windows need separate testing.
- The sidebar supports English and Simplified Chinese. The v0.4.0 skill is written in English and directs the coordinator and teammates to use your current language in all communication. Both the coordinator and teammates need read access to the skill file.

## Install the skill

With the sidebar installed, open **Help → Install the skill**. Check the shared folder `~/.agents/skills/agent-swarm` or the Claude Code folder `~/.claude/skills/agent-swarm`, verify the bundled version and click Install. Revisit this page after upgrading the plugin to check for updates. Only unchanged copies installed by this plugin can be updated here. Resolve conflicts with manual installs, other copies or symlinks using the original installation method.

Without the sidebar, use Node.js 22.20 or later to install the published skill across projects for your user account. Select your client if prompted.

```sh
npx skills add cnzgray/orca-agent-swarm@v0.4.0 --skill agent-swarm -g --copy
```

Alternatively, **Help → Install the skill** in the sidebar offers an AI prompt that asks your assistant to check the source and naming conflicts, then verify the installation without starting a swarm.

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

**Terminal names.** After verifying the workspace, Run and role, the target coordinator labels new Orca tabs, for example `#66 · Coordinator` and `#66 · api`. Later teammates use the same prefix. Without an issue number, the coordinator uses a short task name. In a split tab, the skill names only the new pane and only when the Orca desktop is running. Custom names and existing or recovered sessions stay unchanged. If naming is uncertain or fails, the skill skips it without relaunching. Titles never establish identity or grant permission.

### How work continues

The coordinator manages scope, dependencies, risk, acceptance evidence and delivery. Teammates own implementation, investigation, authorized commits, review, fixes, integration and testing. Reading their evidence does not replace independent review. They share interface decisions and evidence directly. Writers get separate scopes. The coordinator reuses existing teammates and adds teammates when independent review, QA or parallel work warrants it.

For example, after a frontend and backend change, a reviewer can send findings to the authors for fixes, recheck the result and hand it to QA for an integrated test. The coordinator advances applicable steps as reports arrive and refers decisions outside the agreed scope to you.

Suppose `api`, `desktop` and `mobile` finish work on the same issue. When you ask for a commit, a qualified existing teammate handles it. When you then ask product and design to rethink the interface, only the missing `product` and `design` roles join. The same Run retains its history and all three original teammates can take further assignments.

If context is missing, provide the **original Run ID** and target workspace. The coordinator ends its turn while waiting for reports and resumes on a wake-up. One coordinator can handle multiple Runs, even when several notifications arrive together. Closing a terminal can prevent further wake-ups.

## Install the optional sidebar

**Review the source and permissions first.** [Agent Swarm v0.4.0](https://github.com/cnzgray/orca-agent-swarm/tree/v0.4.0) runs a `trusted-worker` with access to your account’s files and network resources. It uses the Orca CLI to read Runs, mail and terminal status, send messages, focus sessions and open a browser pane.

```sh
orca plugin install cnzgray/orca-agent-swarm@v0.4.0 --json
```

If Orca requests approval, verify the source, version, permissions and fingerprint before using the approval command it displays. Run `orca plugin list --json`, check the source and version in `result.plugins` and replace `PLUGIN_KEY` below with the matching entry’s full `pluginKey`.

```sh
orca plugin open PLUGIN_KEY --panel swarm --json
```

**Updates and version matching.** Run `orca plugin update PLUGIN_KEY --json` to update the plugin. Tag installs follow the newest version tag. Commit pins stay in place. Review new permissions such as `storage:own` for archive preferences. Verify the installed version and update the skill separately in Help or via the original installation method. The plugin neither imports nor deletes history from the old standalone board.

## Using the sidebar

**Find a swarm.** Filter by title or any part of a Run ID. Swarms with identical titles show distinct ID suffixes. Sort by recent activity, newest first, name or member count. When sorting by member count, Runs with unknown counts come last. Clearing a search keeps the sort order. Returning from a Run restores your place in the list.

**Read the timestamps.** Both lists show local times for creation (calendar) and last update (clock), even when they match. Hover over either time for seconds and the time zone. **Newest first** sorts by the Run’s original creation time. **Recent activity** sorts by the latest valid timestamp across Run creation, Run updates and all messages the sidebar can read. With no messages or later Run updates, the update time matches creation. If no valid timestamp is available, the update time is unknown. Unknown times sort last.

**Archive or restore a swarm.** In the sidebar, select **Archive** on the right of a row to hide that swarm from the default **Current** list. Choose **Archived** below the search box to open its details or select **Restore** on the right to return it to **Current**. Switching lists preserves your search and sort order. Archiving is manual and only changes this plugin’s list. It leaves the Run, native mail and terminals intact. The skill can still reuse the same Run without restoring it first.

**Explore the four views.** Select a swarm in the sidebar. Choose **Open right** to use the same views in a wider pane. The Run title, member count, message count and start time stay visible as you switch views.

- **Overview** tracks tasks, newest assignment first. Each coordinator `handoff` or `dispatch` to a teammate starts a task, including registration. Completed tasks still count when the same teammate takes on new work. Replaced unfinished tasks remain in the history but no longer count toward progress. Incomplete history makes progress unavailable.
- **Needs attention** in Overview collects blockers, decisions, approvals and waiting sessions. Choose **Go to session** to inspect the context and respond. Waiting does not imply a permission request, and mail does not grant approval. New reports use `[task:N]` to reference the assignment’s mail sequence. Older reports without a number apply to that teammate’s latest assignment.
- **Board** starts with the latest 40 messages in chronological order. Choose **Load earlier** to read further back. Filter by sender or recipient and tag, or search loaded subjects, displayed bodies, relays and message numbers. Filters do not change the graph or your recipient. Choose one recipient in the composer. An @name in the body does not forward the message. Switching views within the same Run keeps your draft. Queued or read mail does not establish completion.
- **Members** lists each assignment, terminal status, agent type and sent count when available. Expand a row for sent and received counts, session details and actions. Choose **Go to session** to handle approvals in the original terminal. Check the teammate’s report before marking work complete.
- **Graph** places the coordinator in the center. Arrows connect senders to recipients in the latest 200 messages, including registrations. Replay follows the recorded sender and recipient in sequence. You can stop it at any time.

**Offline members.** Closed or disconnected terminals show **Offline**. Failed or incomplete lookups and unverified identities show **Unknown**. Neither allows messaging or focusing that member. History, archiving and restoring remain available. When the coordinator is unavailable, existing splits remain readable and other verified members are still reachable, but you cannot open a new split. The plugin rechecks the target before sending, focusing or opening a split. If a recipient disappears or the session changes, refresh and select again. Your draft stays with you and is never redirected automatically. Online does not guarantee the agent is ready.

**You · Relayed by coordinator** marks a short summary of an instruction you gave the coordinator for this swarm. The Board and Graph show **You → Coordinator** separately from the actual **Coordinator → Teammate** assignment. The summary appears once even if several teammates receive work. It adds no mail or extra wake-up. Anyone who can read the Run’s mail can see the summary. It cannot verify your identity or grant permission.

The coordinator puts the summary in the first necessary handoff, including an initial assignment. Without a handoff there is no relay. The Board shows it before the original message. Graph replay covers the latest 200. The coordinator skips sensitive content, questions that only seek information, notifications, launch prompts, panel messages, its own decisions and requests with unclear origins or Run targets. It never searches chat history to reconstruct requests.

**Keep the split URL private.** Its fragment contains a bearer token for this Run. Anyone with the token and local access can read mail, send messages and focus sessions. The server listens on `127.0.0.1` and closes after five minutes without authorized requests. Reopen the pane from the sidebar if it disconnects.

<details>
<summary>Agent Swarm v0.3.0 screenshots</summary>

![Swarm list, task overview and member status](assets/sidebar.png)

![Directed message replay in the relationship graph](assets/map.png)

![Board with a selected recipient and queued message receipt](assets/mail.png)

</details>

## Data and history

- The worker passes outgoing message bodies and split URLs as CLI arguments. Local process inspection or diagnostics may expose them. Hide the address bar in screenshots and redact logs before sharing.
- Archiving uses `storage:own` to keep preferences in the plugin’s private local storage across restarts. Each archived Run uses one key containing its ID with the value `true`. Restoring the Run removes that key. Orca 1.4.327 allows 1,024 keys per plugin.
- Orca stores Run mail. The sidebar reads marked, non-legacy Runs whose objectives start with `[orca-swarm] ` including the trailing space. This prefix and the registration subject `orca-swarm:member` are internal protocol fields preserved for existing swarms. Invoke the skill as `agent-swarm`. A Run view can include mail from all its mailboxes. Direct delivery gives no privacy guarantee within the Run. Keep secrets out of briefs and messages.
- Panel messages use `plugin:PLUGIN_KEY` as their sender. A sender label alone cannot authenticate a person or authorize a new action. Only messages from the current plugin installation show **You** as the sender. Messages from other installations and older sender addresses show the original address.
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
