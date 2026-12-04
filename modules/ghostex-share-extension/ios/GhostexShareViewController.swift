//
//  GhostexShareViewController.swift
//  GhostexShareExtension
//
//  Share into Ghostex on the iPhone: Ghostex in the share sheet. The extension keeps what was shared in the App Group
//  the app shares with it (`SharedInbox/<id>/`: the files, and `items.json` listing them with any text and links), then
//  opens the app with `ghostex://share`, where the chat picker shows the share (src/share/shareTarget.ts). The app
//  takes the folder (GhostexShareInbox.swift in the app's native module), so a share whose opening did not reach the
//  app still shows the next time the app comes to the front.
//
//  CDXC:SessionChat 2026-12-03 SEE-ALSO: the user's pick (a chat picker) is on src/share/shareInbox.ts.
//  Built into the GhostexShareExtension target by plugins/withShareExtension.js.
//

import UIKit
import UniformTypeIdentifiers

final class GhostexShareViewController: UIViewController {
    /// Where the extension leaves a share; the app reads the same folder (GhostexShareInbox.swift).
    static let inboxFolder = "SharedInbox"
    static let manifestName = "items.json"

    private var started = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !started else { return }
        started = true
        Task { @MainActor in
            await self.keepShare()
        }
    }

    @MainActor
    private func keepShare() async {
        guard let inbox = Self.inboxRoot() else {
            finish(error: "Ghostex cannot reach its shared folder.")
            return
        }
        let id = "\(Int(Date().timeIntervalSince1970 * 1000))-\(UUID().uuidString.prefix(8))"
        let folder = inbox.appendingPathComponent(id, isDirectory: true)
        var items: [[String: String]] = []
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
            for provider in providers {
                if let item = await Self.read(provider, into: folder) { items.append(item) }
            }
            if items.isEmpty {
                try? FileManager.default.removeItem(at: folder)
                finish(error: "Ghostex cannot take this. Share text, a link, a picture or a file.")
                return
            }
            let data = try JSONSerialization.data(withJSONObject: items)
            // Written last: the app takes a folder only once its list is there.
            try data.write(to: folder.appendingPathComponent(Self.manifestName), options: .atomic)
        } catch {
            try? FileManager.default.removeItem(at: folder)
            finish(error: error.localizedDescription)
            return
        }
        openApp()
        extensionContext?.completeRequest(returningItems: nil)
    }

    /// The App Group's inbox folder; the group's name comes from the build (GHOSTEX_APP_GROUP).
    static func inboxRoot() -> URL? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "GhostexAppGroup") as? String, !group.isEmpty,
              let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else {
            return nil
        }
        return container.appendingPathComponent(inboxFolder, isDirectory: true)
    }

    /// One shared thing as an item of `items.json`: a link or text as text, anything else as a file copied in.
    private static func read(_ provider: NSItemProvider, into folder: URL) async -> [String: String]? {
        if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
           !provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier),
           let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL {
            return ["kind": "text", "text": url.absoluteString]
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
           !provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier),
           let text = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String,
           !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return ["kind": "text", "text": text]
        }
        // The most specific type the provider has: a picture's own format before a generic image or data.
        guard let type = provider.registeredTypeIdentifiers.compactMap({ UTType($0) }).first(where: {
            $0.conforms(to: .data) || $0.conforms(to: .image) || $0.conforms(to: .movie) || $0.conforms(to: .content)
        }) else { return nil }
        return await withCheckedContinuation { (done: CheckedContinuation<[String: String]?, Never>) in
            _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { source, _ in
                // The file is gone when this returns, so it is copied here.
                guard let source else { return done.resume(returning: nil) }
                let suggested = provider.suggestedName.map { name in
                    name.contains(".") ? name : (type.preferredFilenameExtension.map { "\(name).\($0)" } ?? name)
                }
                let name = uniqueName(safeName(suggested ?? source.lastPathComponent), in: folder)
                let target = folder.appendingPathComponent(name)
                do {
                    try FileManager.default.copyItem(at: source, to: target)
                } catch {
                    return done.resume(returning: nil)
                }
                let mimeType = UTType(filenameExtension: target.pathExtension)?.preferredMIMEType
                    ?? type.preferredMIMEType ?? "application/octet-stream"
                done.resume(returning: ["kind": "file", "file": name, "name": name, "mimeType": mimeType])
            }
        }
    }

    /// A file name with no folder in it.
    private static func safeName(_ name: String) -> String {
        let last = (name as NSString).lastPathComponent.trimmingCharacters(in: .whitespacesAndNewlines)
        return last.isEmpty || last == "." || last == ".." ? "file" : last
    }

    /// `name`, or "name-2.ext" and on when the folder already has one of that name.
    private static func uniqueName(_ name: String, in folder: URL) -> String {
        let stem = (name as NSString).deletingPathExtension
        let ext = (name as NSString).pathExtension
        var candidate = name
        var count = 1
        while FileManager.default.fileExists(atPath: folder.appendingPathComponent(candidate).path) {
            count += 1
            candidate = ext.isEmpty ? "\(stem)-\(count)" : "\(stem)-\(count).\(ext)"
        }
        return candidate
    }

    /// Opens Ghostex on its chat picker. An extension has no `UIApplication.shared`; the application is found up the
    /// responder chain, as share extensions that open their app do. Xcode builds an extension with the
    /// extension-only API check (APPLICATION_EXTENSION_API_ONLY), which refuses `UIApplication.open` at compile time,
    /// so the call goes through the Objective-C runtime. When it does nothing, the share still waits in the App Group
    /// and shows the next time Ghostex comes to the front.
    private func openApp() {
        guard let url = URL(string: "ghostex://share") else { return }
        let selector = NSSelectorFromString("openURL:options:completionHandler:")
        var responder: UIResponder? = self
        while let current = responder {
            if current is UIApplication,
               let method = class_getInstanceMethod(type(of: current), selector) {
                typealias Open = @convention(c) (AnyObject, Selector, NSURL, NSDictionary, UnsafeRawPointer?) -> Void
                let open = unsafeBitCast(method_getImplementation(method), to: Open.self)
                open(current, selector, url as NSURL, NSDictionary(), nil)
                return
            }
            responder = current.next
        }
    }

    private func finish(error message: String) {
        let alert = UIAlertController(title: "Ghostex", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self] _ in
            self?.extensionContext?.cancelRequest(withError: NSError(
                domain: "GhostexShareExtension", code: 1, userInfo: [NSLocalizedDescriptionKey: message]
            ))
        })
        present(alert, animated: true)
    }
}
