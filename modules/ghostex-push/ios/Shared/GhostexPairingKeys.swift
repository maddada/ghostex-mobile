import CryptoKit
import Foundation
import Security

/// The keys the phone shares with its computers to keep an alert's text between the two, in the keychain group the app
/// and its notification service extension have in common: the app makes and deletes them, the extension reads them.
///
/// One generic password per computer: service `ghostex.pairing-key`, account the computer's id as the phone names it
/// (`machineId`, which every push carries), 32 random bytes. Readable from the first unlock after a restart, so a
/// locked phone decrypts too, and only on this phone.
struct GhostexPairingKeys {
  static let service = "ghostex.pairing-key"

  enum Failure: Error, Equatable {
    case missing
    case unreadable(OSStatus)
    case notSaved(OSStatus)
    case notDeleted(OSStatus)
  }

  /// The keychain; replaced in tests.
  var copyMatching: (CFDictionary, UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus = SecItemCopyMatching
  var add: (CFDictionary, UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus = SecItemAdd
  var delete: (CFDictionary) -> OSStatus = SecItemDelete

  func key(for machineId: String) throws -> Data {
    var query = Self.item(machineId)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var found: CFTypeRef?
    let status = copyMatching(query as CFDictionary, &found)
    if status == errSecItemNotFound { throw Failure.missing }
    guard status == errSecSuccess, let key = found as? Data else { throw Failure.unreadable(status) }
    return key
  }

  /// The computer's key, made and saved when there is none. One that is there but cannot be read now stays as it is:
  /// the computer may hold it, and it is readable again later.
  func ensureKey(for machineId: String) throws -> Data {
    do {
      return try key(for: machineId)
    } catch Failure.missing {
      let key = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
      var item = Self.item(machineId)
      item[kSecValueData as String] = key
      item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
      let status = add(item as CFDictionary, nil)
      guard status == errSecSuccess else { throw Failure.notSaved(status) }
      return key
    }
  }

  /// Whether the computer has a key. One that cannot be read now is there all the same.
  func hasKey(for machineId: String) -> Bool {
    do {
      _ = try key(for: machineId)
      return true
    } catch Failure.missing {
      return false
    } catch {
      return true
    }
  }

  /// Deletes the computer's key and no other; one that is not there is deleted already.
  func forgetKey(for machineId: String) throws {
    let status = delete(Self.item(machineId) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure.notDeleted(status) }
  }

  private static func item(_ machineId: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: machineId,
    ]
  }
}
