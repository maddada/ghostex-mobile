# Home Screen widgets — Implementation Spec (iOS)

One Ghostex widget in three sizes on the Home Screen; StandBy shows the small one. It shows the app's last view of the
sessions on the computers: no push reaches it, so it is as fresh as the app's last session refresh. Layout, sizes and
colours follow the approved widget design kept in the project records; the behaviour is the one this spec states.
Code: `src/notifications/widgetSnapshot.ts`,
`widgetWriter.ts`, `widgets.ts`; native `modules/ghostex-widgets` (app side, the shared board model and intents in
`ios/Shared`, the widget's SwiftUI in `ios/Extension`), compiled into the WidgetKit extension of
`plugins/withWidgets.js` together with the Live Activity.

## 1. Sizes and content

| Size                 | Shows                                                                                                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Small (also StandBy) | Head: mark and the counts per state; rows: up to four sessions, or three per page with a pager when there are more; an approval card with Deny/Approve where the request allows it |
| Medium               | Head and pager; three sessions per page, or the approval card alone                                                                                                              |
| Large                | Head and pager; the sessions as a list (8 per page, 5 with usage bars), or the approval card with as many sessions below as fit; usage bars where the app has usage (below)      |

- States and order as the Sessions list row says them (`boardStatusOf` in `contentState.ts`, from the row's own dot
  `rowActivityIndicator` and the question indicator): approval ("Needs you"), question ("has a question"), error
  ("failed"), finished and waiting (one dot and one place in the order, each with its own word and number), working, idle
  (grey, no dot); inside a place the longest wait or work first. The pager reaches every session that is not idle; idle
  ones fill the room that is left. Idle sessions are rows but not counted; a finished one counts for 2 minutes after its
  finish (`finishedCountsUntil`) and keeps its row until it is read. A coordinator's finished threads are neither rows nor
  counted (`isFinishedThread`).
- Agent marks and tints come from the same resolved identity as the session list and Live Activity, not from the
  displayed name. An explicit icon keeps its identity even when the agent has a custom name.
- An approval session shows the approval card only with its request from the app's own approval data: request id,
  the command text the app's card shows, and whether that card answers it with exact buttons. Without it, or while
  its computer's data is old, the session is an ordinary "Needs you" row without Approve or Deny; the widgets draw no
  footer for a request they cannot answer, only old data adds "Updated {time} · Approvals paused" ("· Approvals paused"
  only where the widget has answer buttons, iOS 17 and later; the Lock Screen and the expanded island also say
  "Approvals paused" for such a request). Approve and Deny are App Intents
  (`GhostexAnswerIntent`): locked, they send nothing and iOS asks to unlock; a command too long for the card is shown in
  parts, each with Deny, Approve and a button to the next part; the answer is for the whole command and names exactly the
  shown request and command. The transport (`GhostexAnswerTransport`) is the app
  module's `GhostexAnswerRelay`: it hands the answer to the app's JavaScript as an `onAnswer` event and waits up to
  20 s for its word (`settleAnswer`); an intent that starts the app first waits up to 5 s for the module to register
  it (iOS gives an App Intent about 30 s), else nothing is sent. The relay keeps an answer until the JavaScript listens;
  one it never got within the 20 s is dropped and "Not sent". The JavaScript side
  (`src/notifications/answerTransport.ts`) sends nothing from a locked phone or to an older gxserver. After a start by
  the tap it waits for the computer's version and session list, which it reads itself, and sends nothing any more 15 s
  after the hand-over; what the widgets and the Live Activity showed before stays until the app can draw the tapped
  approval, the list no longer has it, or 30 s are over (`mayWriteContent`). It does not use the session's chat, which
  may not run in the background: it asks the computer what it shows (`readSessionChat`,
  `src/notifications/answerDirect.ts`) and sends only if that is still the tapped request (`toolUseId` and command),
  once, at most 5 s after it put the question; older than that, it asks again. On the hook's approval card it
  names that card (`toolUseId`, tool and command) on Approve and on Deny; on Claude Code's screen card
  that stands in for it (below) it sends what that card sends for its Yes or No row (`terminalChoice` with the row's
  `choiceIndex` and the notice's `noticeDetectedAt`), which gxserver applies only while that prompt still shows and
  refuses otherwise, typing nothing. The tap counts as sent only on gxserver's successful reply to that call within
  12 s; a refusal or an answer that never went out is "Not sent", no reply in time is "No reply". After either word
  nothing goes out any more; an answer on its way when "No reply" shows can still arrive. An approval the computer took
  an answer to gets no buttons again, though Claude Code's stays stored there until the command is done. In the
  session's chat, its Catch up and the triage it stands dimmed, its buttons held, until it is gone, as after an answer in
  the chat (`holdAnsweredApproval` in `src/chat/rust/host.ts`); the app forgets that when it ends. Its Inbox row is
  busy for as long, on the card, in the list, whose menu then has no answers, and in the Inbox's Catch up, which has
  Later and the last Undo there instead (`answeredOutside` in `src/inbox/store.ts`). A thread's approval stands under its coordinator there: its row is held from when the app holds
  the thread's chat and that shows the answered approval, but not when the thread runs on another computer than the
  coordinator.
- An approval whose card in the app offers only Terminal view (the app's mark `answerInTerminal`, below) gets the
  "Terminal view" card in the approval card's place on the small, medium and large widget in full colour, on the
  unlocked Lock Screen and on the expanded island: its row, the two lines "No Approve or Deny for this request." /
  "Answer it in the session's terminal." where a command would stand (only the second one on the expanded island while
  the counts take a line of their own, and in the small widget where both would cut the button at its lower edge: at
  141 pt, and at 148 and 155 pt under a header of two lines), no command text, and one neutral "Terminal view" button
  (≥ 44 pt) that opens the session's link with `view=terminal`: the app attaches the session's terminal and keeps the
  Terminal View for it from then on (`src/app/deepLinkHandler.ts`). StandBy and the tinted Home Screen have no approved
  picture of this card, so there, as on a locked phone, such an approval stays a "Needs you" row; its computer's old data
  pauses it, as every card.
- The app's approval data (`src/notifications/approvalSource.ts`, run by `approvals.ts`): for every session whose
  row says "Needs you" the app holds that session's chat (`acquireRustChatHost`, the chat the session's Chat View and
  the triage use) and reads its approval card, at most 4 sessions at once, the one waiting longest first; it
  lets the chat go once the session no longer waits for an approval or its computer is gone. The request id is the
  approval's `toolUseId` (the tool call that asked); a card without one carries no request. Claude Code's own
  permission prompt on its screen (a notice of kind `permissionPrompt` with rows), which the chat shows instead of
  the hook's card, carries the hook approval's request only while the hook's approval with its `toolUseId` stands
  beside it, the command the screen card draws is the hook approval's command (line breaks and spaces aside, cut by
  gxserver on neither side), and its Yes row (exactly "Yes") and its No row (beginning with "No") are each exactly
  one row; every other permission notice read off the terminal carries no request, and its session stays a "Needs
  you" row. Approve and Deny are offered only where the computer checks the live question itself before the answer
  counts (`answerCardOf`): in a Native chat, for OMP, and for Claude Code in the terminal on its screen card. A Bash
  command of Claude Code has them before the screen was read, and the answer then waits for the screen card; any other
  tool of it only once its screen card asks the same text, which a file change (path against change) never does. Every
  other agent in the terminal, one the app does not know included, stays a "Needs you" row: gxserver compares only the
  approval it stored, which can stand on while the agent already asks something else. A request is answerable only
  while the card shows (not restoring an answer, not sending one), has command text (on Claude Code's screen card also
  the hook approval's tool), and the computer's gxserver is 12.6.0 or later (its `GET /api/health` version), the first
  that refuses an answer naming a card that is no longer shown, on Approve and on Deny; an older or
  unknown gxserver gets no buttons. The command is the hook approval's text, carried only
  for an answerable request. A session whose chat shows no hook card but a permission notice its card answers only in
  the terminal (Claude Code's or Antigravity's prompt read without rows or dialog, or OMP's tool approval, a notice
  `ompInputBlocked` titled "OMP is waiting for tool approval"), offering Terminal view (`switchToTerminal`), carries
  no request but the mark `answerInTerminal` (`answeredOnlyInTerminal`); read from the chat document as the app
  draws it, never from the terminal's drawing. A screen prompt without rows beside a visible hook card gets no mark and
  no buttons: the app's own card still answers it, but from outside the app no answer goes to Claude Code's hook card.
- Text level: event and session; the approval card adds the command text only from the app's own data. The leading
  name is the session's name as the Sessions list shows it while Settings › Notifications › Live Activity › "Show session names" is
  on (`liveActivitySessionNames`, on by default) and the session has one, else the agent's name; the mark tells the
  agent either way. The Live Activity's rows follow the same switch and rule (`leadingName` in
  `src/notifications/contentState.ts`).
- In Broadcast mode the names, projects and commands drawn are masked, while the snapshot keeps the real command
  beside its masked `display` because an answer names it, and an approval whose chat has no masked text for it yet is a
  "Needs you" row without Approve or Deny.
- A tapped answer is logged in the app's process before it goes out (`GhostexAnswerLog`), and while it is under way (at
  most 30 s) no second one goes out for the same approval, wherever it is tapped, also after a restart of the app. The app
  keeps the approval in its data meanwhile (`hold` in `approvalSource.ts`): until the answer failed, or, once the
  computer took it, until the next summary no longer has that approval. The Lock Screen and the expanded island show the
  answer's state as `docs/specs/sessions-drawer.md` says.
- The widgets read the answer's state from `widget-answers.json` in the App Group (`GhostexAnswerStore`, written only by
  the answer intent in the app's process): [{`machineId`, `sessionId`, `requestId`, `command` (the command's SHA-256,
  never its text), `approve`, `state` (`sending`, `sent`, `notSent`, `noReply`), `until`}]. The intent writes it before
  it sends and with the result, and asks WidgetKit for new timelines each time. iOS keeps the tapped widget as it is
  until the intent ends, so that one goes straight to the result; the others say "Sending…" as soon as iOS draws them,
  the command paler and both buttons resting. A failed answer says "Not sent: Approve" or "No reply: Approve" above the
  buttons, which are back; no card changes its height for it. The timeline has an entry at `until`, so "Sending…" turns
  to "No reply" also when iOS ended the app on the way; an approval the computer took that is still there then is a
  "Needs you" row.
- An entry shows only on the approval and the command it is for, and is dropped with a later answer once that approval
  is gone. A widget that shows the tapped card stays on it (`GhostexPagerStore.staying`) until the approval goes or ‹ or
  › is tapped. A file that cannot be read counts as no entries; when it cannot be written the answer goes out all the
  same.
- Old data: "Updated {time}" in the footer only once the data is older than its stale time (`staleAt`), and a
  computer whose data is old while another one is current is named there with its rows marked "last known"; the other
  one shows a session too, or only questions and errors are left (`staleMachines` in `contentState.ts`). Only that
  computer's approvals pause, and "· Approvals paused" stands there only while one of them waits; the others keep Deny
  and Approve. A tap is checked once more against the app's newest data and the clock: an answer never goes to a request
  whose data is older than 2 minutes. Once all data is old every approval pauses and the footer names no computer, with
  the oldest time ("Updated 10:24 · Approvals paused").
- In the small widget "last known" is left out where it does not fit beside the state: beside "has a question" in every
  size, beside the others only in the smaller ones. The paler dot, the computer beside the name and the footer
  ("Laptop 10:24") still say it. In that footer a long computer's name ends with "…", so that the time and "· paused"
  always stand; of two names often only the first is left. Once all data is old, "Updated" is left out for the same
  reason where the whole line does not fit: with a 12-hour clock in the smaller sizes ("10:24 AM · paused"). VoiceOver
  reads the whole line. No row, however wide, moves the header or the footer.
- In the small widget a sleeping computer's name stands beside the session's. Where both do not fit, the session's gives
  way first, down to about 6 letters and "…" (50 pt), then the computer's too ("Widget… · MacBo…"); a session's name
  shorter than that stays whole. VoiceOver reads both whole.
- In the small widget a time from one hour on that does not fit beside the state shows its hours alone ("1h"), and nothing
  where these do not fit either: beside "has a question" in the smallest size, from ten hours on in the next one too. iOS
  counts the hours on as it does the whole time. VoiceOver reads the whole time, and "last known" where that is left out.
  Under an hour the time always stands, beside "has a question" in the two smallest sizes a little past the row's end.
- No data written yet, or a snapshot of a version the widget does not know: the Ghostex mark only, no numbers. A
  version 2 snapshot an older app left behind is drawn (no session ids: rows open the app, no approval card).
- Colour never carries meaning alone: in a row every state dot comes with its word; the head shows dots with their numbers
  only where the words do not fit, and VoiceOver reads the words there. Dark, light and tinted palettes are the
  approved design's; StandBy and tinted mode remove the background (`containerBackground`).
- In the small widget the numbers take a line of their own, below the mark and the pager, where they do not fit beside
  the widest pager any of its pages has. The head is then 15 pt higher on every page: a command has a line less, on some
  sizes two, and a list page only the rows that stand there whole, the others on the next page.
- Tapping a row opens its session (a "has a question" row opens the question), and so does the name or the command on
  an approval card, down to the tap area of its buttons (in the large widget the first row below reaches up to it, too),
  so that a tap above or below "Deny" or "Approve" does not answer; the pager pages without opening the app
  (`GhostexWidgetPageIntent`, page kept in the App Group file `widget-pager.json`). On iOS 16, which has no
  interactive widgets, nothing tappable is drawn: no pager and no X/N label, only the first page shows (the header
  still counts every session; the widget has no "+N more", so the rest is not named), approvals are "Needs you"
  rows, and old data says "Updated {time}" without "· Approvals paused".

## 2. Usage bars (large)

- From the selected computer (the one the Sessions list shows): its saved, enabled Claude and Codex accounts as the
  usage pane lists them (`agentAccounts` with `operation: "list"`, `src/usage/client.ts`), one bar per usage window in
  the pane's order, the first six. Label "{Provider} {window}" ("Claude 5h"); where the computer has more than one
  account of a provider, "{account name} {window}". Percent as the pane rounds it, kept within 0 to 100; "Resets
  {time left}" ("Resets 2h 18m"), counted down like the rows' times ("11m") by iOS 18 itself and before it by an entry
  each minute, for 60 minutes after the last drawing (`GhostexWidgetTimes`); gone once the reset has passed.
- Read while the summary poll runs, when no read of the selected computer started in the last 2 minutes, also after
  switching to another computer and back; the computer answers from a reading of up to 2 minutes anyway. Never in the
  background. Each computer keeps its last reading, so switching back shows its bars again while they are fresh.
- No bars without usage: no account, no usage window, a window without a readable percent, a reading older than
  5 minutes, or a reading of another computer. No empty bars, no 0 %.

## 3. Data path

- After every session refresh the app builds the snapshot (`buildSnapshot`, `widget-snapshot` format version 3:
  `schemaVersion`, `writtenAt`, `staleAt` (`writtenAt` + `STALE_AFTER_MS`), `counts` per state (idle, zeros and
  finished ones past their 2 minutes left out), `sessions` (every session with a row, no cut, each with `machineId`,
  `sessionId`, leading `agentName`, resolved artwork `agentIcon`
  and packed RGB `agentTint`, `project`, `computer` while more than one computer shows sessions, `status`, `sinceAt`
  (absent when the computer sends no time for the session's state), `expiresAt` on a finished session that `counts` holds
  (from then on the widget takes it out of them by itself),
  `lastKnown` on a computer whose data is old while another is current, `approval` {`requestId`, `command`?, `display`?,
  `answerable`} only from the app's own approval data, or instead `answerInTerminal` (true) on an approval whose card
  in the app offers only Terminal view; a build that does not know the key draws the row as before), optional
  `staleComputers` [{`name`, `readAt`}], optional
  `usage.bars` (at most 6)) over every enabled computer's summary (`boardRowFor` in `contentState.ts`), and writes it
  as `widget-snapshot.json` into the App Group container (atomic), then asks WidgetKit to reload the widget
  (`reloadTimelines(ofKind: "GhostexStatus")`), once per write. A change of the app's approval data writes again.
- A version 2 snapshot an older app left behind is drawn until the app's next session refresh replaces it; any other
  version shows the empty state. No name-based identity is reconstructed from an old snapshot.
- Data time (`writtenAt`): when the oldest summary used was read, without the computers in `staleComputers`; the refresh
  time when every other computer answered.
- A refresh that changes nothing shown, compared with the data and stale times to the minute, writes nothing; while
  the poll runs an unchanged state is written once a minute, so the shown time stays current. Switching "Show session
  names" writes at once, and nothing is written before the stored settings were read.
- Nothing is written before the first summary was read. Removing the last computer deletes the file.
- "Show session names" switched off never leaves names in the widgets: with summaries read, the snapshot is written
  again without them; with none (the computers cannot be reached, every computer is disabled, the app just started),
  a snapshot that may carry names is deleted and the widgets reloaded, and the next summary writes it again. The app
  cannot read the file back, so it keeps a record of whether the file may carry names (`widgets.snapshotMayHoldNames.v1`
  in the app's storage): set before a snapshot with names shown is written, cleared only after one without names was
  written or the file was deleted, and read before anything is written. A snapshot written without names is not
  deleted for this, so with the switch off the widgets keep their last state while no summary is there, as before.
  A record that could not be read is "unknown", which is not the same as stored: it counts as "may carry names"
  when the switch is off (the file is deleted or rewritten, and the record then stored as clear), and with the
  switch on the record is stored first, as when it was clear; if it cannot be stored, no names are written. So a
  file with names always has the record set in storage, and a later launch that reads it finds it.
- Not written while the app is in the background except in a run iOS grants for a push with content-available.
  The registered task refreshes the session list once, then `updateWidgets()` installs the existing writer if a
  background launch mounted no screen and applies that list. The task awaits the write and reload within its 25 s
  budget. If the refresh fails or reads no computer, the snapshot stays as it is; a successfully read empty list
  still updates it. No second summary read or background usage read is added.
- A session of a computer that does not send the time its state needs (`workingStartedAt`, `attention.enteredAt`)
  keeps its row without a time, after the timed rows of its state; no time is invented. An idle session without
  `lastInteractionAt` is left out. A session whose ids fall outside the pattern is counted but gets no row (its row
  could not open it); when only such sessions are counted, the widget shows its counts, never "No agent is working or
  waiting.". On a computer that does not send `attention.kind`, every agent in attention counts as waiting.

## 4. App Group and signing

- `com.apple.security.application-groups` in app.json's `ios.entitlements` (`group.<bundle id>`); the plugin gives the
  extension the same group (`GhostexLiveActivityExtension.entitlements`) and both Info.plists the key
  `GhostexAppGroup = $(GHOSTEX_APP_GROUP)`, the build setting it sets from app.json. A build signed by another team
  overrides `GHOSTEX_APP_GROUP` (and its app entitlements) with a group of its own; the code reads only the key.
- The extension keeps one bundle id (`<app bundle id>.liveactivity`) for the Live Activity and the widgets.
