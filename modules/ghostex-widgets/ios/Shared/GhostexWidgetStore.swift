import Foundation

/// Where the widgets' files live: the App Group container the app and the widget extension share. The snapshot is one
/// JSON file there, compiled into the app (`GhostexWidgetsModule`, which writes it) and into the widget extension (which
/// reads it); beside it the pager's places (`GhostexPagerStore`) and the tapped answers (`GhostexAnswerStore`).
///
/// The group id comes from each bundle's Info.plist (`GhostexAppGroup`, the build setting `GHOSTEX_APP_GROUP` that
/// `plugins/withWidgets.js` sets from app.json's entitlement), so a build signed by another team can use its own
/// group by overriding that one setting.
enum GhostexWidgetStore {
  /// The widgets' kind, also the kind the app reloads.
  static let kind = "GhostexStatus"
  static let fileName = "widget-snapshot.json"

  static func snapshotURL() -> URL? { url(fileName) }

  static func url(_ fileName: String) -> URL? {
    guard
      let group = Bundle.main.object(forInfoDictionaryKey: "GhostexAppGroup") as? String, !group.isEmpty,
      let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return nil }
    return container.appendingPathComponent(fileName, isDirectory: false)
  }
}
