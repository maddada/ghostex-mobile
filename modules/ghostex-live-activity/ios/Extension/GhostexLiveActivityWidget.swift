import ActivityKit
import SwiftUI
import WidgetKit

/// The widget extension `plugins/withWidgets.js` adds to the app: the presentations of the one Ghostex Live
/// Activity and the Home Screen widgets (`modules/ghostex-widgets/ios/Extension`). The app starts and updates the
/// activity (`GhostexLiveActivityModule.swift`) and writes the widgets' snapshot; the extension only renders what it
/// is given and never reaches the network. Approve/Deny and the pagers are App Intents (`GhostexBoardIntents.swift`,
/// the Live Activity's pager in `GhostexActivityAttributes.swift`).
@main
struct GhostexLiveActivityBundle: WidgetBundle {
  var body: some Widget {
    GhostexLiveActivityWidget()
    GhostexStatusWidget()
  }
}

struct GhostexLiveActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: GhostexActivityAttributes.self) { context in
      LockScreenPresentation(content: context.state, isStale: context.isStale, activityID: context.activityID)
        .activityBackgroundTint(BoardPalette.lockScreen.background)
        .activitySystemActionForegroundColor(BoardPalette.lockScreen.text)
    } dynamicIsland: { context in
      ActivityIsland(content: context.state, isStale: context.isStale, activityID: context.activityID).dynamicIsland
    }
  }
}
