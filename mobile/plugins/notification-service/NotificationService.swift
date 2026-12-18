import Foundation
import Security
import Two42MlsCore
import UserNotifications

// Opens a pushed message on the phone and writes who sent it and what it
// says. The push carries only the conversation id, the row's number and the
// encrypted row; whatever can't be opened keeps the server's "New message".
//
// The app's MLS store is never written here. The library keeps a device's
// groups in memory while the store is open, so a second process writing it
// would leave the app's copy behind. The extension copies the store file to
// its own temporary folder, opens the copy, opens the one row and deletes the
// copy. Opening a row uses up its key in the copy only, so the app opens the
// same row again when it catches up. A copy taken while the app was writing
// fails to open or to decrypt, and the push reads "New message".
//
// Nothing here logs: everything it holds is a key or a message.
final class NotificationService: UNNotificationServiceExtension {
  private var deliver: ((UNNotificationContent) -> Void)?
  private var content: UNMutableNotificationContent?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
      contentHandler(request.content)
      return
    }
    deliver = contentHandler
    self.content = content
    let data = PushedMessage(userInfo: content.userInfo)
    // First, so a push that runs out of time still groups with its conversation.
    if let data { content.threadIdentifier = data.conversationId }
    if let data, let shown = Opener().open(data) {
      content.title = shown.title
      content.subtitle = shown.subtitle ?? ""
      content.body = shown.body
    }
    contentHandler(content)
    deliver = nil
  }

  override func serviceExtensionTimeWillExpire() {
    if let deliver, let content { deliver(content) }
    deliver = nil
  }
}

/// The data the push sender writes for a message (PushData in supabase/functions/_shared/expo-push.ts).
struct PushedMessage {
  let conversationId: String
  let ciphertext: Data?

  init?(userInfo: [AnyHashable: Any]) {
    // Expo puts the data under "body", as an object or as JSON text.
    var fields = userInfo["body"] as? [String: Any]
    if fields == nil, let text = userInfo["body"] as? String, let bytes = text.data(using: .utf8) {
      fields = (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any]
    }
    guard let fields, fields["kind"] as? String == "message",
          let conversationId = fields["conversationId"] as? String, isUuid(conversationId)
    else { return nil }
    self.conversationId = conversationId
    ciphertext = (fields["ciphertext"] as? String).flatMap { Data(base64Encoded: $0) }
  }
}

struct Shown {
  let title: String
  let subtitle: String?
  let body: String
}

private func isUuid(_ value: String) -> Bool {
  value.range(of: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", options: .regularExpression) != nil
}

/// Reads what the app shares through the app group (src/push/messageShare.ts) and opens the row.
struct Opener {
  private let manager = FileManager.default
  private let longest = 180

  func open(_ push: PushedMessage) -> Shown? {
    guard let ciphertext = push.ciphertext,
          let group = Bundle.main.object(forInfoDictionaryKey: "Two42AppGroup") as? String,
          let container = manager.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return nil }
    let root = container.appendingPathComponent("Library/Application Support/messages", isDirectory: true)
    guard let current = json(root.appendingPathComponent("current.json")),
          let profileId = current["profileId"] as? String, isUuid(profileId),
          let names = json(root.appendingPathComponent(profileId).appendingPathComponent("push.json")),
          let conversations = names["conversations"] as? [String: [String: Any]],
          let conversation = conversations[push.conversationId],
          let groupId = (conversation["group"] as? String).flatMap(bytea),
          let key = storeKey(profileId: profileId, group: group)
    else { return nil }
    let people = names["people"] as? [String: String] ?? [:]
    let store = root.appendingPathComponent(profileId).appendingPathComponent("device.store")
    guard let opened = openCopy(of: store, key: key, groupId: groupId, message: ciphertext),
          let body = try? JSONSerialization.jsonObject(with: opened.plaintext) as? [String: Any],
          body["v"] as? Int == 1
    else { return nil }

    let author = senderProfile(opened.senderIdentity).flatMap { people[$0] }
    let title = conversation["title"] as? String
    let isDirect = conversation["kind"] as? String == "direct"
    let mentions = body["mentions"] as? [String] ?? []
    let said: String
    switch body["k"] as? String {
    case "text":
      guard let text = body["text"] as? String else { return nil }
      // A message of photos alone is a text body with no text.
      let photos = (body["photos"] as? [Any])?.count ?? 0
      if let author, mentions.contains(profileId) {
        said = "\(author) mentioned you"
      } else if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        guard photos > 0 else { return nil }
        said = "Photo"
      } else {
        said = text.count > longest ? String(text.prefix(longest)) + "…" : text
      }
    default:
      return nil
    }
    if isDirect { return Shown(title: author ?? title ?? "", subtitle: nil, body: said) }
    return Shown(title: title ?? "", subtitle: author, body: said)
  }

  private func json(_ url: URL) -> [String: Any]? {
    guard let data = try? Data(contentsOf: url) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
  }

  /// A bytea as the app keeps a group id: `\x` and hex.
  private func bytea(_ text: String) -> Data? {
    guard text.hasPrefix("\\x"), text.count % 2 == 0 else { return nil }
    var out = Data()
    var at = text.index(text.startIndex, offsetBy: 2)
    while at < text.endIndex {
      let next = text.index(at, offsetBy: 2)
      guard let byte = UInt8(text[at..<next], radix: 16) else { return nil }
      out.append(byte)
      at = next
    }
    return out
  }

  /// The person in an identity the app makes as `<profileId>:<deviceId>`.
  private func senderProfile(_ identity: Data) -> String? {
    guard let text = String(data: identity, encoding: .utf8) else { return nil }
    let parts = text.split(separator: ":")
    return parts.count == 2 && isUuid(String(parts[0])) ? String(parts[0]) : nil
  }

  /// The store key the app saved for the extension, as expo-secure-store writes an item.
  private func storeKey(profileId: String, group: String) -> Data? {
    let name = Data("mls.push.\(profileId)".utf8)
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "app:no-auth",
      kSecAttrGeneric as String: name,
      kSecAttrAccount as String: name,
      kSecAttrAccessGroup as String: group,
      kSecMatchLimit as String: kSecMatchLimitOne,
      kSecReturnData as String: true,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
          let data = item as? Data,
          let text = String(data: data, encoding: .utf8)
    else { return nil }
    return Data(base64Encoded: text)
  }

  private struct Opened {
    let senderIdentity: Data
    let plaintext: Data
  }

  private func openCopy(of store: URL, key: Data, groupId: Data, message: Data) -> Opened? {
    let journal = URL(fileURLWithPath: store.path + "-journal")
    guard !manager.fileExists(atPath: journal.path), let before = stamp(store) else { return nil }
    let folder = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    defer { try? manager.removeItem(at: folder) }
    let copy = folder.appendingPathComponent("device.store")
    do {
      try manager.createDirectory(at: folder, withIntermediateDirectories: true)
      try manager.copyItem(at: store, to: copy)
    } catch {
      return nil
    }
    // Changed while it was copied: the copy may hold half of a write.
    guard stamp(store) == before, !manager.fileExists(atPath: journal.path) else { return nil }

    guard let handle = Mls.call(op: 2, fields: [Data(copy.path.utf8), key])?.first, handle.count == 4 else { return nil }
    defer { _ = Mls.call(op: 4, fields: [handle]) }
    guard let reply = Mls.call(op: 11, fields: [handle, groupId, message]), reply.count == 4,
          reply[0].first == 1
    else { return nil }
    return Opened(senderIdentity: reply[2], plaintext: reply[3])
  }

  private func stamp(_ url: URL) -> String? {
    guard let attributes = try? manager.attributesOfItem(atPath: url.path),
          let size = attributes[.size] as? NSNumber,
          let modified = attributes[.modificationDate] as? Date
    else { return nil }
    return "\(size)/\(modified.timeIntervalSince1970)"
  }
}

/// The Rust library's one function, framed as modules/two42-mls/src/wire.ts frames it:
/// each field a four-byte big-endian length and its bytes; a reply is a status byte, 0 for success, then fields.
enum Mls {
  static func call(op: UInt32, fields: [Data]) -> [Data]? {
    var input = Data()
    for field in fields {
      var length = UInt32(field.count).bigEndian
      input.append(Data(bytes: &length, count: 4))
      input.append(field)
    }
    var length = 0
    let reply = input.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
      two42_mls_call(op, bytes.bindMemory(to: UInt8.self).baseAddress, bytes.count, &length)
    }
    guard let reply else { return nil }
    defer { two42_mls_free(reply, length) }
    let data = Data(bytes: reply, count: length)
    guard data.first == 0 else { return nil }
    var out: [Data] = []
    var at = 1
    while at < data.count {
      guard data.count - at >= 4 else { return nil }
      let size = data[(data.startIndex + at)..<(data.startIndex + at + 4)].reduce(0) { $0 << 8 | Int($1) }
      at += 4
      guard data.count - at >= size else { return nil }
      out.append(data.subdata(in: at..<(at + size)))
      at += size
    }
    return out
  }
}
