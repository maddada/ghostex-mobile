//
//  GhostexPhoneFiles.swift
//  GhostexNative
//
//  Handing a file of the app's temporary storage to the phone: Save to Photos for a picture from a chat (the image
//  viewer's Save), and Quick Look for a PDF from the computer (Open in the file viewer, a PDF link in a chat).
//
//  CDXC:SessionChat 2026-12-03 DECISION:
//  User picked "Two more buttons" for "Save or share a picture from a chat" (Q5926): Save to Photos and Share in the
//  image viewer's top bar. Saving asks only for add-only access to Photos (NSPhotoLibraryAddUsageDescription), so the
//  app never reads the library to save into it.
//  CDXC:RemoteMachines 2026-12-03 DECISION:
//  User picked "Phone's own app" for PDFs (Q5929): a PDF is handed to the phone, Quick Look on the iPhone, and is no
//  longer drawn in Ghostex's Web preview.
//

import Photos
import QuickLook
import UIKit

enum GhostexPhoneFiles {
    /// Saves the picture at `file` into the photo library, asking for add-only access the first time.
    static func saveImageToPhotos(_ file: URL) async throws {
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else {
            throw GhostexException(code: .photosDenied, reason: "Ghostex may not add to Photos")
        }
        do {
            try await PHPhotoLibrary.shared().performChanges {
                _ = PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: file)
            }
        } catch {
            throw GhostexException(code: .saveFailed, reason: error.localizedDescription)
        }
    }
}

/// Quick Look for one file: shown over the current screen, settled once it has closed.
@MainActor
final class GhostexQuickLook: NSObject, QLPreviewControllerDataSource, QLPreviewControllerDelegate {
    private let file: URL
    private var settle: ((Bool) -> Void)?
    /// The previews on screen; each keeps itself alive here (the controller holds its data source weakly).
    private static var open: [ObjectIdentifier: GhostexQuickLook] = [:]

    private init(file: URL, settle: @escaping (Bool) -> Void) {
        self.file = file
        self.settle = settle
    }

    /// Shows `file` in Quick Look over `presenter`; `settle` runs once: true when it closed, false when it could not show.
    static func present(file: URL, from presenter: UIViewController, settle: @escaping (Bool) -> Void) {
        guard QLPreviewController.canPreview(file as NSURL),
              presenter.viewIfLoaded?.window != nil, presenter.presentedViewController == nil else {
            settle(false)
            return
        }
        let preview = GhostexQuickLook(file: file, settle: settle)
        let controller = QLPreviewController()
        controller.dataSource = preview
        controller.delegate = preview
        open[ObjectIdentifier(preview)] = preview
        presenter.present(controller, animated: true)
    }

    nonisolated func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }

    nonisolated func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        file as NSURL
    }

    nonisolated func previewControllerDidDismiss(_ controller: QLPreviewController) {
        MainActor.assumeIsolated {
            settle?(true)
            settle = nil
            GhostexQuickLook.open[ObjectIdentifier(self)] = nil
        }
    }
}
