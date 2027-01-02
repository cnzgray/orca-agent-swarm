# <img src="assets/icon.png" width="36" height="36" alt=""> Agent Swarm

English · [简体中文](README.zh-CN.md)

Start where you discussed the plan. By default, your original Orca terminal coordinates the swarm, even when teammates work in another repository. They exchange evidence directly and report back to the same conversation.

**Independent community project.** Agent Swarm is unaffiliated with Orca or Stably. The [Markdown skill](skills/agent-swarm/SKILL.md) runs through Orca’s native CLI. The optional sidebar shows assignments, mail and the connections between sessions. Closing the sidebar leaves the terminals running.

![Agent Swarm cover](assets/cover.png)

## Before you start

- Use Orca **1.4.327 or later** on the local host. Run `orca --version` to check the CLI. Each participating terminal needs its own `ORCA_TERMINAL_HANDLE`. A Bot Home Chat uses its verified chat identity.
- On macOS with Orca 1.4.328 and Codex CLI, isolated tests verified direct assignments from a folder to a Git worktree, follow-up work in the same Run and explicit delegation. Bot Home identity checks rely on read-only host data and source inspection. End-to-end Bot delivery and wake-up remain unverified. Other clients, remote hosts and Windows need separate testing.
- The sidebar supports English and Simplified Chinese. The skill is written in English and directs the coordinator and teammates to use your current language in all communication. Both the coordinator and teammates need read access to the skill file.

## Install the skill

**Upgrading to v0.10.0?** History snapshots now live in a real `history.jsonl` file in the plugin data directory (one JSON object per line, readable with `jq`/`rg`). Upgrading from v0.9.0 automatically migrates compressed snapshots to JSONL and removes the old key-value entries. The [skill](skills/agent-swarm/SKILL.md) content is unchanged, but its version marker follows the plugin, so the sidebar may offer an update; accept it when shown.

Open **Help → Install the skill** in the sidebar. Configuration folders and PATH entries are detection hints. The version shown is the skill version. Verify discovery in the client. Codex, Gemini CLI and OMP share the target `~/.agents/skills/agent-swarm`. Claude Code uses `~/.claude/skills/agent-swarm`. OMP normally prefers `~/.omp/agent/skills/agent-swarm` and can disable shared skills. Check `filePath` with `omp skill list --json` in the target project. The sidebar leaves OMP’s native copy alone.

Recheck after upgrading the plugin. Choose install, update, remove or **Update all** and review paths and versions before confirming. Each shared path is processed once. Removal affects every client using it. Check results per path for partial failures. Updates and removals require a matching fingerprint on a copy managed by this installation. Resolve naming conflicts, manual installs, links and modified files via the original installation method.

Without the sidebar, use Node.js 22.20 or later to install the published skill across projects for your user account. Select your client if prompted.

```sh
npx skills add cnzgray/orca-agent-swarm@v0.10.0 --skill agent-swarm -g --copy
```

Under **Help → Install the skill**, expand **Install with npx** to see the command or **Ask your AI assistant** to copy a prompt asking your assistant to check the source and naming conflicts, then verify the installation without starting a swarm.

## Continue or start in your session

Tell the session what to do next, where to work and how to verify success. For a first start, explicitly ask for a swarm. For a client with slash commands, send the following in your existing session. Codex users can replace `/agent-swarm` with `$agent-swarm`.

```text
/agent-swarm Implement the plan we just discussed in parallel
```

### Keep the same swarm

The skill first verifies the source session, coordinator, Run ID, execution workspace, roster and mail history. Follow-ups reuse that Run and its verified teammates. If the original session already delegated the swarm, it continues through the same verified coordinator. Missing receipts, failed lookups or ambiguous matches pause work until the original route is confirmed. A title or the most recent activity cannot establish ownership.

A first explicit request to start a swarm can create a Run once the skill confirms none exists. Later, a separate swarm request or an independent objective requiring isolation can justify another Run. Changing phases, adding reviewers or asking for a commit keeps the current Run. An existing Run stays bound to its original execution target.

### Where the work runs

- **Direct coordination (default).** Your verified terminal stays in its original workspace and owns the Run. This includes an OMP terminal in a folder workspace. Name the Orca workspace where the work should happen. The coordinator launches only the teammates needed there, registers them and receives their reports directly. They inherit the coordinator’s agent type unless you specify an installed alternative. If the type is unclear, the coordinator asks you to choose.
- **Separate branch.** Explicitly request a new branch to isolate the work. The coordinator verifies the new worktree’s parent (the target repository’s main worktree) and Git base (`main`) before launching teammates. Your original terminal still coordinates. Changing directories alone cannot move an Orca session between workspaces.
- **Delegate the whole swarm.** To transfer coordination, say “Have a separate coordinator in the target workspace manage the entire swarm and report back here.” Only then can a new target coordinator be launched if needed and authorized. Your original session supervises. Both sides verify the target workspace, Run ID, coordinator handle and return route before assignments begin.
- **Bot Home Chat.** Orca may support a host-provided chat identity. If the session cannot verify Run ownership, a coordinator address for registration and a working return route, the skill stops before making changes. Restore the route, continue from a verified Orca terminal or explicitly authorize whole-swarm delegation with a verified return route. A Bot reply may require checking the original chat manually.

For example, “Start a swarm in the mobile repository on a new branch and assign a read-only reviewer” keeps coordination here. For direct work, the coordinator verifies its terminal in the source workspace and each teammate in the execution workspace, including agent identity, connectivity and Run registration. If a check fails, verify both endpoints and the original Run before retrying. A connected shell may still be waiting for sign-in.

**Cross-workspace sidebar support.** The skill records the execution workspace when registering each new teammate across workspaces. The plugin checks the registration against the live terminal and uses the execution workspace for write conflicts. If evidence is missing or inconsistent, ask the coordinator to check native Run mail and terminal bindings. Leave existing registrations intact.

The **v0.5.0 plugin** may show cross-workspace teammates as unknown, blocking sidebar delivery and session navigation. Automatic reminders may pause and cross-Run write warnings may miss overlaps. If the coordinator is missing from the live terminal list, even an online label may be misleading. Verify terminal placement and writes in the execution workspace before editing. Updating the skill alone leaves the installed plugin unchanged.

**Terminal names.** After verifying the workspace, Run and role, the coordinator labels new Orca tabs, for example `#66 · Coordinator` and `#66 · api`. Later teammates use the same prefix. Without an issue number, the coordinator uses a short task name. In a split tab, the skill names only the new pane and only when the Orca desktop is running. Custom names and existing or recovered sessions stay unchanged. If naming is uncertain or fails, the skill skips it without relaunching. Titles never establish identity or grant permission.

### How work continues

The coordinator manages scope, dependencies, risk, acceptance evidence and delivery. Teammates own implementation, investigation, authorized commits, review, fixes, integration and testing. Reading their evidence does not replace independent review. They share interface decisions and evidence directly. The coordinator should assign separate scopes for parallel writes. The coordinator reuses existing teammates and adds teammates when independent review, QA or parallel work warrants it.

For example, after a frontend and backend change, a reviewer can send findings to the authors for fixes, recheck the result and hand it to QA for an integrated test. The coordinator advances applicable steps as reports arrive and refers decisions outside the agreed scope to you.

Suppose `api`, `desktop` and `mobile` finish work on the same issue. When you ask for a commit, a qualified existing teammate handles it. When you then ask product and design to rethink the interface, only the missing `product` and `design` roles join. The same Run retains its history and all three original teammates can take further assignments.

If context is missing, provide the **original Run ID** and target workspace. The coordinator ends its turn while waiting for reports and resumes on a wake-up. One coordinator can handle multiple Runs, even when several notifications arrive together. Closing a terminal can prevent further wake-ups.

## Install the optional sidebar

**Review the source and permissions first.** [Agent Swarm v0.10.0](https://github.com/cnzgray/orca-agent-swarm/tree/v0.10.0) runs a `trusted-worker` with access to your account’s files and network resources. It uses `workspace:read` to list projects and follow workspace changes. It uses the Orca CLI to read Runs, mail and terminal status, send messages, focus sessions and open a full tab.

```sh
orca plugin install cnzgray/orca-agent-swarm@v0.10.0 --json
```

If Orca requests approval, verify the source, version, permissions and fingerprint before using the approval command it displays. Run `orca plugin list --json`, check the source and version in `result.plugins` and replace `PLUGIN_KEY` below with the matching entry’s full `pluginKey`.

```sh
orca plugin open PLUGIN_KEY --panel swarm --json
```

**Updates and version matching.** Run `orca plugin update PLUGIN_KEY --json` to update the plugin. Tag installs follow the newest version tag. Commit pins stay in place. Review new permissions such as `storage:own` for local preferences and `notifications:show` for alerts. Verify the installed version and update the skill separately in Help or via the original installation method. The plugin neither imports nor deletes history from the old standalone board.

## Using the sidebar

**Filter by project.** The scope menu lists Orca projects even when they have no swarms. **All projects** and **Unknown project** remain available. A shared swarm matches any project listed below its title.

**Correct a project's assignment.** Update the companion skill to record project IDs at Run creation. Older swarms use verified registrations, workspaces and historical receipts, not title guesses. Assign a project from the list or restore automatic detection. Manual assignments take precedence in this installation only. They never change native mail, execution workspaces or routing permissions.

**Bot Home.** The default **Linked projects** scope includes every worktree of the linked project's member repositories, excluding repositories used only for shared skills. Choose **Current workspace** for Home alone (the default for unlinked bots), or **All projects** for the global list. Orca 1.4.329 does not expose this association through the plugin API. When a folder has focus, the worker queries the active profile's `profile-state.db` read-only for the Home-to-project and repository mapping. Unavailable or incompatible profiles use ordinary folder filtering.

**Choose a scope.** Grant `workspace:read` to see all worktrees in **Current project** by default. The list follows Orca workspace changes. **Current workspace** matches just that workspace. Folders stand alone. A coordinator or teammate in either project makes a shared swarm visible there. Local association digests retain matches after disconnection. **All projects** includes older swarms without known associations and is used when focus is unavailable. Scope applies to archives and sidebar alerts, not the global status bar, notifications or background checks.

**Find a swarm.** Filter by title or any part of a Run ID. Swarms with identical titles show distinct ID suffixes. Sort by recent activity, newest first, name or **Most participants**. When sorting by participant count, Runs with unknown counts come last. Clearing a search keeps the sort order. Returning from a Run restores your place in the list.

**Read the timestamps.** Both lists show local times for creation (calendar) and last update (clock), even when they match. Hover over either time for seconds and the time zone. **Newest first** sorts by the Run’s original creation time. **Recent activity** sorts by the latest valid timestamp across Run creation, Run updates and all messages the sidebar can read. With no messages or later Run updates, the update time matches creation. If no valid timestamp is available, the update time is unknown. Unknown times sort last.

**Archive or restore a swarm.** In the sidebar, select **Archive** on the right of a row to hide that swarm from the default **Current** list. Choose **Archived** below the search box to open its details or select **Restore** on the right to return it to **Current**. Switching lists preserves your search and sort order. Archiving is manual and only changes this plugin’s list. It leaves the Run, native mail and terminals intact; if Orca later retires the native Run under its retention policy, the plugin’s local history snapshot remains readable. The skill can still reuse the same Run without restoring it first.

**Handle alerts.** Click Swarm in the Orca status bar and expand **All pending** on the home screen. This includes archived swarms. Disconnections, blockers, decisions, approval requests and waiting terminals count toward the total. Unknown states appear separately. A waiting terminal may give no reason. Open a question to inspect and reply, or go to the session to investigate. Handle permissions only in the native session. The running worker scans every 30 seconds and on list refresh. The first scan is silent. New items generate a grouped notification. Check the sidebar directly if deduplication records cannot be stored reliably.

**Background checks (off by default).** To remind the coordinator when work stalls, open the target swarm in the sidebar, expand **Overview → Background checks**, verify the coordinator and select **Allow automatic coordinator reminders**. Each Run has its own setting. A full tab cannot change it. **Reminders write native mail and may wake an agent and consume credits.** Closing the sidebar leaves checks running while the plugin worker is active. Clear the same checkbox to stop them.

The worker shares the 30-second scan. It looks for open tasks after all turns end, a turn ending without a final report, unresolved blockers, an offline owner or all tasks reported done without a later delivery marker. At least three quiet minutes must pass before a reminder can be sent. Each Run groups findings into at most one message per 15 minutes. The same unresolved item gets no periodic repeats. Automatic mail pauses for the whole Run if any active assignment needs approval or your decision, or a teammate is waiting or has unknown status. Reminders contain only preset text and assignment numbers, without original message bodies.

Archiving pauses checks. Incomplete history or uncertainty about whether the coordinator can be woken prevents sending. If the binding changes, verify the new coordinator, then turn checks off and back on. If a change is unconfirmed, check the current setting again. If settings are unavailable, choose **Try turning checks off** and verify the result. Search the Board for `[stall] Agent Swarm Monitor` to review reminders. If a delivery marker is missing, confirm what was actually delivered before repeating any work.

**Explore the four views.** Select a swarm in the sidebar. Choose **Open full tab** to open an ordinary editor tab in the main window with the same four views. On first open, the plugin writes a `.agent-swarm/<Run ID>.swarm` placeholder in the verified coordinator workspace (the folder keeps its own `.gitignore` and the file stores only the Run ID), then Orca opens it in this plugin’s custom editor. The tab can be dragged, split or closed like any other, and reopened from the sidebar. The Run title, participant count, messages loaded and start time stay visible as you switch views.

**Who counts as a participant?** The list and detail views count the entire Run, including the coordinator, members with no mail, historical registrations and addresses outside the roster. Mail sent from this installation or a valid coordinator relay includes **You** once. Incomplete history leaves the total unknown. Only verified online recipients on the current roster can receive mail.

- **Overview** shows the goal, tasks and owners. The segmented bar counts the latest round of each task, independently of terminal status. Withdrawn, transferred and superseded tasks appear under **Past tasks** and do not count. Expand **How progress is counted** for details. Done includes self-reports. When all counted tasks are done and nothing needs attention, the latest available report with evidence may appear above the bar. It describes one task and cannot establish delivery of the whole swarm.
  - Explicit group names organize current tasks. If only some have a group, the rest appear under **Other**. With no groups, current tasks form a flat list. Rows show the short title, a brief excerpt or the task number and available stage.
  - Expand a row for the assignment number, brief excerpt, responsibilities, dependencies and read/write scopes. The first assignment number identifies the task. Reports reference the current round. Expand **History & evidence** for reviews, fixes, retests, independent acceptance and coordinator delivery.
  - Incomplete history hides the completion rate. With complete history and no tasks, **No tasks recorded** appears. **View board** is available in the empty state only when there is mail. Expand **Run ID** to check the Run.
- **Write scopes** appear on tasks. For overlapping active writes in the same workspace, look up the other task and owner, plus the Run ID for another swarm. Read-only work reserves no writes. Warnings do not lock files. Ask the coordinator to resolve conflicts, unknown scopes or incomplete cross-Run checks before writing. **Needs attention** in Overview collects this swarm’s blockers, decisions, approvals and waiting sessions.
- **Board** shows the latest 40 messages in chronological order. Choose **Load earlier** to expand the search window and check truncation notices. Categories include assignments, collaboration, questions, decisions, completion, blockers, reviews and fixes. Search loaded subjects, displayed bodies, relays, routes and numbers. Open **Filters** to combine sender or recipient, task, category and **Peers only**. Choose **Clear** to reset the filters. You can filter by historical participants and anonymous endpoints. Select a shortened terminal ID to reveal and copy the full address. Filters leave the graph and recipient unchanged. Choose **View context** to check the original, then reply to select the verified online sender or pick one recipient manually. Review and send explicitly. An @name in the body does not forward mail. Replies and view changes preserve the draft within a Run. When no verified recipient is online, sending controls collapse and any draft stays visible as read-only. Changing Runs clears the draft. Queued or read mail does not establish completion.
- **Members** shows sent (↑) and received (↓) counts across the Run’s native mail. Relays add no extra messages. Incomplete history leaves counts unknown. Historical participants and unverified addresses are read-only. Expand a verified member’s row for assignments, terminal status, agent type when available, session details and actions. Choose **Go to session** to handle approvals in the original terminal. Check the teammate’s report before marking work complete. Expand **Role history** to see changes. After a replacement takes over, the old address is retired and its history remains.
- **Supervisor** (`S`) identifies a unique source terminal from the coordinator’s readiness message and its matching reply in complete history. This read-only role does not add a recipient. Unverified addresses retain a question mark.
- **Graph** centers on the coordinator. It shows direction, recipient highlights and activity for the latest 200 messages including registrations. Drag nodes to save a layout per Run. Click a connection to see mail between the pair. Loading earlier mail on the Board leaves the replay window unchanged.

**Adjust the view.** Open **Advanced → View options** at the top right of the graph. Check the 200-message window there or choose **Reset layout**. Select **Hide reported done** or **Hide idle/offline** to filter teammates. A dot beside **Advanced** and **View options** indicates an active filter.

**Read historical connections.** Replay remains available after the coordinator terminal is unbound. With complete history and a single terminal sending valid registrations, the graph groups that terminal and the Run mailbox under the coordinator and retains registered aliases. Unregistered endpoints and those unresolved because of conflicting or truncated records get separate anonymous labels. Clicking a connection only opens mail history. Inferred identities confer no authority to contact the former coordinator or inferred members, assign work or approve actions. The graph never infers user relays.

**Replay.** Select **Replay** at the top right of the graph to start at the first event. The same button lets you pause, resume or play again after playback stops on the last event. Progress shows the current position and total event count.

- **Find an event.** Open **Advanced**, enter a whole number from 1 to the total in **Event number**, then press Enter or choose **Jump**. Numbers follow the current replay window. Relays count separately, so positions can differ from native mail numbers. Jumping or choosing **Previous** or **Next** pauses playback. A single event can play and replay with jumping and stepping disabled.
- **Change speed.** Under **Advanced**, choose 0.5, 1, 2, 4, 5, 10 or 20×. The default is 5×. Changes apply immediately and keep paused playback paused.
- **Return to current activity.** Choose **Advanced → Go live** to follow incoming mail or **To latest** when the coordinator is unbound. Incoming mail preserves your position until that event leaves the window. Switching Runs also stops replay. With **No events**, replay and GIF export are disabled. View options remain available.

**Export a GIF.** Choose the replay position and visible nodes, then open **Advanced → GIF** to check the message count and first and last message numbers. Only one of **GIF** and **View options** can be open at a time. The export covers up to the last 20 messages through this frame with both endpoints visible. Generation is disabled when only relays remain or no messages qualify. The file is generated locally and omits bodies and relays. Review visible names, message numbers and directions before sharing.

Generating pauses playback. Collapsing the GIF controls keeps generation running. Once ready, choose save. The sidebar and full tab both open the host save dialog. Retry generation if it fails. If saving fails or you cancel the dialog, save again without regenerating. Changes to the layout or exported sequence require a new GIF.

**Coordinator terminal unbound.** The swarm and its history remain visible. With no verified recipient online, the header shows **Unbound · Read only**. Detachment alone counts as neither pending nor unknown and does not automatically bind another session.

**Offline members.** Closed or disconnected terminals show **Offline**. Failed or incomplete lookups and unverified identities show **Unknown**. Neither allows messaging or focusing that member. History, archiving and restoring remain available. When the coordinator is unavailable, existing full tabs remain readable and other verified members are still reachable, but you cannot open a new full tab. The plugin rechecks the target before sending, focusing or opening a full tab. If a recipient disappears or the session changes, refresh and select again. Your draft stays with you and is never redirected automatically. Online does not guarantee the agent is ready.

**You · Relayed by coordinator** marks a short summary of an instruction you gave the coordinator for this swarm. The Board and Graph show **You → Coordinator** separately from the actual **Coordinator → Teammate** assignment. The summary appears once even if several teammates receive work. It adds no mail or extra wake-up. Anyone who can read the Run’s mail can see the summary. It cannot verify your identity or grant permission.

The coordinator puts the summary in the first necessary handoff, including an initial assignment. Without a handoff there is no relay. The Board shows it before the original message. Graph replay covers the latest 200. The coordinator skips sensitive content, questions that only seek information, notifications, launch prompts, panel messages, its own decisions and requests with unclear origins or Run targets. It never searches chat history to reconstruct requests.

**Full-tab files.** The placeholder under `.agent-swarm/` holds only the Run ID — no message bodies, tokens or layout. Its `.gitignore` keeps Git from tracking the folder. The tab talks to the worker through Orca’s plugin bridge and opens no local port. Closing the tab keeps the placeholder; delete `.agent-swarm/` manually when no longer needed, without affecting Runs, mail or background checks.

<details>
<summary>Agent Swarm v0.3.0 screenshots</summary>

![Swarm list, task overview and member status](assets/sidebar.png)

![Directed message replay in the relationship graph](assets/map.png)

![Board with a selected recipient and queued message receipt](assets/mail.png)

</details>

## Data and history

- The worker passes outgoing message bodies and workspace paths as CLI arguments. Local process inspection or diagnostics may expose them. Redact logs before sharing.
- Archiving uses `storage:own` to keep preferences in the plugin’s private local storage across restarts. Each archived Run uses one key containing its ID with the value `true`. Restoring the Run removes that key. Orca 1.4.327 allows 1,024 keys per plugin. Per-Run layouts (names and coordinates) and alert deduplication digests also use private storage.
- Orca’s hourly maintenance retires settled Runs 24 hours after their last activity, deleting the native Run, mail and tasks. The plugin automatically appends each swarm Run’s metadata and mail to a real `history.jsonl` file in the plugin data directory (on macOS `~/Library/Application Support/Orca/plugins-data/cnzgray.agent-swarm/history.jsonl`; one `{"kind":"run",...}` or `{"kind":"message",...}` JSON object per line, readable with `jq`/`rg`). History survives native cleanup in read-only form and captures up to the native 12,800-message read limit. Files over 32 MB are compacted by rewriting only the newest Runs and evicting the oldest. The local file includes Run titles, terminal addresses and mail bodies/subjects, is never uploaded, and still supports the plugin’s Archive and Restore controls. Live native Runs remain preferred; local history is read-only and cannot send mail, focus terminals, open a full tab or enable background checks. Upgrading from v0.9.0 automatically migrates compressed snapshots to JSONL and removes the old keys; uninstalling the plugin removes the whole plugin data directory.
- Orca stores Run mail. The sidebar reads marked, non-legacy Runs whose objectives start with `[orca-swarm] ` including the trailing space. This prefix and the registration subject `orca-swarm:member` are internal protocol fields preserved for existing swarms. Invoke the skill as `agent-swarm`. A Run view can include mail from all its mailboxes. Direct delivery gives no privacy guarantee within the Run. Keep secrets out of briefs and messages.
- Panel messages use `plugin:PLUGIN_KEY` as their sender. A sender label alone cannot authenticate a person or authorize a new action. Only manually sent mail from the current plugin installation shows **You** as the sender. Messages from other installations and older sender addresses show the original address.
- To rebuild the roster, the worker reads up to 200, 800, 3,200 or 12,800 messages as needed. The first valid registration binds a name to a terminal within a Run. If the roster is incomplete, contact only the verified coordinator until the history can be checked.
- For earlier mail, replace R with the bare Run ID and increase the limit as needed. Reading the inbox leaves unread status intact. Orca determines how much history remains available.

```sh
orca orchestration run-show --environment local --id R --full --json
orca orchestration inbox --environment local --run R --full --limit 200 --json
```

## Troubleshooting and development

If a Run is missing, check the objective prefix and the active installation. If delivery fails, verify the terminal is still connected before retrying. When reporting a problem, include the Orca and plugin versions, installation method, steps and a redacted error. Remove tokens, paths, session identifiers and mail contents.

For local checks run `npm test` and `orca plugin check . --json`. With Playwright and Chromium available, run `node test/ui.mjs`. Set `CHROMIUM` for the executable and `SHOTS` for optional screenshots. The browser tests simulate the host bridge. Verify desktop permissions, navigation and full-tab layout separately.

See the [native mail protocol](docs/native-cli.md#assignment-protocol) and the [community release checklist](docs/marketplace.md) (Chinese).

## Acknowledgments

Thank you to Alma Swarm (蜂巢) for inspiring how Agent Swarm coordinates assignments, supports direct communication between teammates and organizes its interface into Overview, Board, Members and Graph.

## License

[MIT](LICENSE)
