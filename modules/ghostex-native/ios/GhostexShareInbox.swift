//
//  GhostexShareInbox.swift
//  GhostexNative
//
//  Share into Ghostex on the iPhone, the app's side: takes what the share extension left in the App Group
//  (`SharedInbox/<id>/` with its `items.json`, modules/ghostex-share-extension/ios/GhostexShareViewController.swift),
//  moves its files into the app's cache and answers the items for the chat picker (`takeSharedItems`).
//
//  CDXC:SessionChat 2026-12-03 SEE-ALSO: the user's pick (a chat picker) is on src/share/shareInbox.ts.
//

import Foundation

enum GhostexShareInbox {
    private static let inboxFolder = "SharedInbox"
    private static let manifestName = "items.json"
    private static let cacheFolder = "shared-in"

    /// Every waiting share's items, oldest share first; each share's folder is gone afterwards.
    static func take() -> [[String: String]] {
        let files = FileManager.default
        guard let group = Bundle.main.object(forInfoDictionaryKey: "GhostexAppGroup") as? String, !group.isEmpty,
              let container = files.containerURL(forSecurityApplicationGroupIdentifier: group),
              let caches = files.urls(for: .cachesDirectory, in: .userDomainMask).first else {
            return []
        }
        let inbox = container.appendingPathComponent(inboxFolder, isDirectory: true)
        let shares = ((try? files.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil)) ?? [])
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
        var items: [[String: String]] = []
        for share in shares {
            let manifest = share.appendingPathComponent(manifestName)
            // A share the extension is still writing has no list yet: it waits for the next read.
            guard let data = try? Data(contentsOf: manifest) else { continue }
            let listed = (try? JSONSerialization.jsonObject(with: data)) as? [[String: String]] ?? []
            let target = caches.appendingPathComponent(cacheFolder, isDirectory: true)
                .appendingPathComponent(share.lastPathComponent, isDirectory: true)
            try? files.createDirectory(at: target, withIntermediateDirectories: true)
            for item in listed {
                if item["kind"] == "text", let text = item["text"] {
                    items.append(["kind": "text", "text": text])
                    continue
                }
                guard item["kind"] == "file", let file = item["file"], !file.contains("/") else { continue }
                let source = share.appendingPathComponent(file)
                let destination = target.appendingPathComponent(file)
                try? files.removeItem(at: destination)
                guard (try? files.moveItem(at: source, to: destination)) != nil else { continue }
                items.append([
                    "kind": "file",
                    "uri": destination.absoluteString,
                    "name": item["name"] ?? file,
                    "mimeType": item["mimeType"] ?? "application/octet-stream",
                ])
            }
            try? files.removeItem(at: share)
        }
        return items
    }
}
