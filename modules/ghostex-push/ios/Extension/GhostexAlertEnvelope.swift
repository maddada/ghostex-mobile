import CryptoKit
import Foundation

/// The encrypted title and body of an alert, as the relay passes it to Apple under `envelope`.
///
/// Format, fixed by the relay's check: standard base64, at most 3,072 characters, of version byte 1, a 12-byte
/// nonce, then the ciphertext with its 16-byte tag.
///
/// The computer seals it (gxserver's `push/relay_alert.rs`) with ChaCha20-Poly1305 and the 32-byte key the phone sent
/// with its registration there (`GhostexPairingKeys`), without associated data; the plaintext is UTF-8 JSON
/// `{"title": "…", "body": "…"}`.
enum GhostexAlertEnvelope {
  static let version: UInt8 = 1
  static let maxCharacters = 3072
  static let keyBytes = 32
  private static let nonceBytes = 12
  private static let tagBytes = 16

  struct Alert: Equatable {
    let title: String
    let body: String
  }

  enum Failure: Error, Equatable {
    case notAnEnvelope
    case tooLong
    case notBase64
    case tooShort
    case unknownVersion
    case wrongKeyLength
    case notAuthentic
    case notAnAlert
  }

  /// The alert in `envelope`, decrypted with `key`; any failure is thrown, never a partial alert.
  static func open(_ envelope: Any?, key: Data) throws -> Alert {
    guard let text = envelope as? String else { throw Failure.notAnEnvelope }
    guard text.utf8.count <= maxCharacters else { throw Failure.tooLong }
    guard let bytes = Data(base64Encoded: text) else { throw Failure.notBase64 }
    guard bytes.count >= 1 + nonceBytes + tagBytes else { throw Failure.tooShort }
    guard bytes[bytes.startIndex] == version else { throw Failure.unknownVersion }
    guard key.count == keyBytes else { throw Failure.wrongKeyLength }
    let plaintext: Data
    do {
      let box = try ChaChaPoly.SealedBox(combined: bytes.dropFirst())
      plaintext = try ChaChaPoly.open(box, using: SymmetricKey(data: key))
    } catch {
      throw Failure.notAuthentic
    }
    return try alert(from: plaintext)
  }

  private static func alert(from plaintext: Data) throws -> Alert {
    let object: Any
    do {
      object = try JSONSerialization.jsonObject(with: plaintext)
    } catch {
      throw Failure.notAnAlert
    }
    guard
      let fields = object as? [String: Any],
      let title = fields["title"] as? String,
      let body = fields["body"] as? String,
      !title.isEmpty
    else { throw Failure.notAnAlert }
    return Alert(title: title, body: body)
  }
}
