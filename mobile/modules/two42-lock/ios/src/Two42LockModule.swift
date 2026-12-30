import CryptoKit
import ExpoModulesCore
import LocalAuthentication
import Security

internal final class LockException: Exception {
  private let code: String

  init(_ code: String) {
    self.code = code
    super.init()
  }

  override var reason: String { "The messages could not be locked: \(code)." }
}

// Seals a signed-out person's messages with a key the Secure Enclave guards.
// The steps, and what a call cut short leaves behind, are in ../../README.md.
// Nothing here logs.
public class Two42LockModule: Module {
  // Off the main thread, and one call at a time.
  private let queue = DispatchQueue(label: "app.two42.lock", qos: .userInitiated)

  public func definition() -> ModuleDefinition {
    Name("Two42Lock")

    AsyncFunction("passcode") { () -> String in
      Self.passcode()
    }.runOnQueue(queue)

    AsyncFunction("lock") { (profileId: String, lockedAt: String, keys: [String: String]) in
      try MessagesLock(profileId).make(lockedAt: lockedAt, keys: keys)
    }.runOnQueue(queue)

    AsyncFunction("state") { (profileId: String) -> [String: Any] in
      let (state, lockedAt) = try MessagesLock(profileId).state()
      return lockedAt.map { ["state": state, "lockedAt": $0] } ?? ["state": state]
    }.runOnQueue(queue)

    AsyncFunction("open") { (profileId: String, reason: String) -> [String: Any] in
      try MessagesLock(profileId).open(reason: reason)
    }.runOnQueue(queue)

    AsyncFunction("finish") { (profileId: String) in
      try MessagesLock(profileId).finish()
    }.runOnQueue(queue)

    AsyncFunction("tidy") { (profileId: String) in
      try MessagesLock(profileId).tidy()
    }.runOnQueue(queue)

    AsyncFunction("forget") { (profileId: String) in
      try MessagesLock(profileId).forget()
    }.runOnQueue(queue)
  }

  private static func passcode() -> String {
    var error: NSError?
    if LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) { return "set" }
    guard let error, error.domain == LAError.errorDomain else { return "unknown" }
    return error.code == LAError.passcodeNotSet.rawValue ? "none" : "unknown"
  }
}

private struct Record: Codable {
  let v: Int
  let profileId: String
  let lockedAt: String
  let wrapped: Data
}

private struct SealedFile: Codable {
  /// `app` or `shared`: which of the two messages folders it came from.
  let place: String
  let path: String
}

private struct Index: Codable {
  let files: [SealedFile]
  let keys: [String: String]
}

private struct MessagesLock {
  private static let version = 1
  private static let algorithm = SecKeyAlgorithm.eciesEncryptionCofactorVariableIVX963SHA256AESGCM
  /// Kept free beyond the sealed copy, so locking never fills the phone.
  private static let spare: Int64 = 20 * 1024 * 1024

  private let manager = FileManager.default
  private let profileId: String

  init(_ profileId: String) throws {
    // The id becomes a folder's name, so it may be nothing but an id.
    guard UUID(uuidString: profileId) != nil else { throw LockException("BadInput") }
    self.profileId = profileId
  }

  // MARK: - Folders

  private var root: URL {
    manager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("messages", isDirectory: true)
  }

  // As two42-files has it: nil in a build without the notification extension.
  private var shared: URL? {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "Two42AppGroup") as? String,
          let container = manager.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return nil }
    return container.appendingPathComponent("Library/Application Support/messages", isDirectory: true)
  }

  private var places: [(name: String, folder: URL)] {
    [("app", root)] + (shared.map { [("shared", $0)] } ?? [])
  }

  private func folder(_ suffix: String = "") -> URL {
    root.appendingPathComponent("locks", isDirectory: true).appendingPathComponent(profileId + suffix, isDirectory: true)
  }

  private func exists(_ url: URL) -> Bool { manager.fileExists(atPath: url.path) }

  private func remove(_ url: URL) throws {
    if exists(url) { try manager.removeItem(at: url) }
  }

  private func create(_ url: URL) throws {
    try manager.createDirectory(
      at: url,
      withIntermediateDirectories: true,
      attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
    )
    // Set each time, as two42-files does: a restore or a migration can drop it.
    var top = root
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try top.setResourceValues(values)
  }

  private func write(_ data: Data, to url: URL) throws {
    try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    // On the disk before the readable copy goes.
    let handle = try FileHandle(forWritingTo: url)
    defer { try? handle.close() }
    try handle.synchronize()
  }

  /// Every file the person has in the two messages folders, and their size together.
  private func held() throws -> (files: [SealedFile], bytes: Int64) {
    var files: [SealedFile] = []
    var bytes: Int64 = 0
    for (name, top) in places {
      let start = top.appendingPathComponent(profileId, isDirectory: true)
      guard exists(start) else { continue }
      for path in try manager.subpathsOfDirectory(atPath: start.path).sorted() {
        let attributes = try manager.attributesOfItem(atPath: start.appendingPathComponent(path).path)
        guard attributes[.type] as? FileAttributeType == .typeRegular else { continue }
        files.append(SealedFile(place: name, path: path))
        bytes += (attributes[.size] as? NSNumber)?.int64Value ?? 0
      }
    }
    return (files, bytes)
  }

  // MARK: - Calls

  func make(lockedAt: String, keys: [String: String]) throws {
    guard !exists(folder()) else { throw LockException("AlreadyLocked") }
    try tidy()
    let (files, bytes) = try held()
    // `create` first: the free space is read from a folder that is there.
    let partial = folder(".partial")
    try create(partial)
    do {
      let free = try partial.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage
      if let free, free < bytes + Self.spare { throw LockException("NoSpace") }

      let key = SymmetricKey(size: .bits256)
      let wrapped = try wrap(key)
      for (n, file) in files.enumerated() {
        let source = try url(of: file)
        try autoreleasepool {
          try seal(try Data(contentsOf: source), as: String(n), lockedAt: lockedAt, key: key, in: partial)
        }
      }
      let index = Index(files: files, keys: keys)
      try seal(try JSONEncoder().encode(index), as: "index", lockedAt: lockedAt, key: key, in: partial)

      // Read back and compared, since the readable copy is deleted next.
      for (n, file) in files.enumerated() {
        let source = try url(of: file)
        try autoreleasepool {
          guard try opened(String(n), lockedAt: lockedAt, key: key, in: partial) == Data(contentsOf: source) else {
            throw LockException("NotWritten")
          }
        }
      }
      _ = try JSONDecoder().decode(Index.self, from: opened("index", lockedAt: lockedAt, key: key, in: partial))

      let record = Record(v: Self.version, profileId: profileId, lockedAt: lockedAt, wrapped: wrapped)
      try write(try JSONEncoder().encode(record), to: partial.appendingPathComponent("lock.json"))
      // The lock counts from here.
      try manager.moveItem(at: partial, to: folder())
    } catch {
      try? remove(partial)
      deleteKey()
      throw error is LockException ? error : LockException(Self.code(error))
    }
  }

  func state() -> (state: String, lockedAt: String?) {
    guard exists(folder()) else { return ("none", nil) }
    guard let record = try? record() else { return ("unknown", nil) }
    let (status, _) = findKey(nil)
    if status == errSecSuccess { return ("locked", record.lockedAt) }
    return (isGone(status) ? "keyGone" : "unknown", record.lockedAt)
  }

  func open(reason: String) throws -> [String: Any] {
    do {
      let record = try record()
      let (before, _) = findKey(nil)
      if isGone(before) { return ["result": "keyGone"] }

      let context = LAContext()
      if let stopped = ask(context, reason: reason) { return stopped }
      let (status, found) = findKey(context)
      if isGone(status) { return ["result": "keyGone"] }
      guard status == errSecSuccess, let found else { return failed("Key.\(status)") }
      let key = try unwrap(record.wrapped, with: found)

      let index = try JSONDecoder().decode(Index.self, from: opened("index", lockedAt: record.lockedAt, key: key, in: folder()))
      let staged = folder(".open")
      try remove(staged)
      do {
        try create(staged)
        for (n, file) in index.files.enumerated() {
          try autoreleasepool {
            let to = try inside(file.path, of: staged.appendingPathComponent(file.place, isDirectory: true))
            try create(to.deletingLastPathComponent())
            try write(try opened(String(n), lockedAt: record.lockedAt, key: key, in: folder()), to: to)
          }
        }
        // Last, so `finish` can tell a whole copy from one cut short.
        try write(Data(), to: staged.appendingPathComponent("ready"))
      } catch {
        try? remove(staged)
        throw error
      }
      return ["result": "ok", "keys": index.keys]
    } catch {
      return failed((error as? LockException).map { _ in "BadLock" } ?? Self.code(error))
    }
  }

  func finish() throws {
    let staged = folder(".open")
    guard exists(folder()), exists(staged.appendingPathComponent("ready")) else { throw LockException("NotOpened") }
    // Files from a shared folder this build no longer has stay locked rather than be dropped.
    if shared == nil, exists(staged.appendingPathComponent("shared")) { throw LockException("NoSharedFolder") }
    for (name, top) in places {
      let to = top.appendingPathComponent(profileId, isDirectory: true)
      try remove(to)
      let from = staged.appendingPathComponent(name, isDirectory: true)
      guard exists(from) else { continue }
      try manager.createDirectory(at: top, withIntermediateDirectories: true)
      try manager.moveItem(at: from, to: to)
    }
    try discard()
    try? remove(staged)
  }

  func tidy() throws {
    for suffix in [".partial", ".open", ".done"] { try remove(folder(suffix)) }
  }

  func forget() throws {
    try discard()
    try tidy()
  }

  /// Renamed first, so a delete cut short never leaves half a lock.
  private func discard() throws {
    let done = folder(".done")
    try remove(done)
    if exists(folder()) { try manager.moveItem(at: folder(), to: done) }
    // Nothing after the rename may fail: the caller would take the lock to be whole.
    deleteKey()
    try? remove(done)
  }

  // MARK: - Sealing

  private func bound(_ name: String, _ lockedAt: String) -> Data {
    Data("two42-lock|\(Self.version)|\(profileId)|\(lockedAt)|\(name)".utf8)
  }

  private func seal(_ data: Data, as name: String, lockedAt: String, key: SymmetricKey, in folder: URL) throws {
    guard let sealed = try AES.GCM.seal(data, using: key, authenticating: bound(name, lockedAt)).combined else {
      throw LockException("NotSealed")
    }
    try write(sealed, to: folder.appendingPathComponent(name))
  }

  private func opened(_ name: String, lockedAt: String, key: SymmetricKey, in folder: URL) throws -> Data {
    let sealed = try AES.GCM.SealedBox(combined: Data(contentsOf: folder.appendingPathComponent(name)))
    return try AES.GCM.open(sealed, using: key, authenticating: bound(name, lockedAt))
  }

  private func record() throws -> Record {
    let record = try JSONDecoder().decode(Record.self, from: Data(contentsOf: folder().appendingPathComponent("lock.json")))
    guard record.v == Self.version, record.profileId == profileId else { throw LockException("BadRecord") }
    return record
  }

  private func url(of file: SealedFile) throws -> URL {
    guard let top = places.first(where: { $0.name == file.place })?.folder else { throw LockException("NoFolder") }
    return try inside(file.path, of: top.appendingPathComponent(profileId, isDirectory: true))
  }

  private func inside(_ path: String, of base: URL) throws -> URL {
    let parts = path.split(separator: "/", omittingEmptySubsequences: true)
    if parts.isEmpty || parts.contains(where: { $0 == ".." || $0 == "." }) { throw LockException("BadPath") }
    return parts.reduce(base) { $0.appendingPathComponent(String($1)) }
  }

  // MARK: - The key

  private var tag: Data { Data("app.two42.lock.\(profileId.lowercased())".utf8) }

  private var keyQuery: [CFString: Any] {
    [
      kSecClass: kSecClassKey,
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrApplicationTag: tag,
    ]
  }

  private func deleteKey() { SecItemDelete(keyQuery as CFDictionary) }

  /// Seals `key` with a new key pair. Only the public half is used, so nothing is asked for.
  private func wrap(_ key: SymmetricKey) throws -> Data {
    deleteKey()
    var error: Unmanaged<CFError>?
    guard let access = SecAccessControlCreateWithFlags(
      nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, [.privateKeyUsage, .userPresence], &error
    ) else { throw LockException(Self.code(error)) }
    let attributes: [CFString: Any] = [
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits: 256,
      kSecAttrTokenID: kSecAttrTokenIDSecureEnclave,
      kSecPrivateKeyAttrs: [
        kSecAttrIsPermanent: true,
        kSecAttrApplicationTag: tag,
        kSecAttrAccessControl: access,
      ] as [CFString: Any],
    ]
    guard let made = SecKeyCreateRandomKey(attributes as CFDictionary, &error), let open = SecKeyCopyPublicKey(made) else {
      throw LockException(Self.code(error))
    }
    let bytes = key.withUnsafeBytes { Data($0) }
    guard let wrapped = SecKeyCreateEncryptedData(open, Self.algorithm, bytes as CFData, &error) else {
      throw LockException(Self.code(error))
    }
    return wrapped as Data
  }

  private func unwrap(_ wrapped: Data, with key: SecKey) throws -> SymmetricKey {
    var error: Unmanaged<CFError>?
    guard let bytes = SecKeyCreateDecryptedData(key, Self.algorithm, wrapped as CFData, &error) else {
      if let error { throw error.takeRetainedValue() as Error }
      throw LockException("NotUnwrapped")
    }
    return SymmetricKey(data: bytes as Data)
  }

  /// Finds the key; without a `context` only whether it is there. Never shows a prompt of its own.
  private func findKey(_ context: LAContext?) -> (OSStatus, SecKey?) {
    var query = keyQuery
    query[kSecMatchLimit] = kSecMatchLimitOne
    if let context {
      query[kSecReturnRef] = true
      query[kSecUseAuthenticationContext] = context
    } else {
      let silent = LAContext()
      silent.interactionNotAllowed = true
      query[kSecReturnAttributes] = true
      query[kSecUseAuthenticationContext] = silent
    }
    var found: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &found)
    guard status == errSecSuccess, let found, CFGetTypeID(found) == SecKeyGetTypeID() else { return (status, nil) }
    return (status, (found as! SecKey))
  }

  /// "Not found" means the passcode was removed only while iOS can read the keychain at all.
  private func isGone(_ status: OSStatus) -> Bool {
    guard status == errSecItemNotFound else { return false }
    return DispatchQueue.main.sync { UIApplication.shared.isProtectedDataAvailable }
  }

  /// Shows the one prompt and waits for it; nil once the person passed it.
  private func ask(_ context: LAContext, reason: String) -> [String: Any]? {
    let done = DispatchSemaphore(value: 0)
    var stopped: Error?
    var passed = false
    context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, error in
      passed = ok
      stopped = error
      done.signal()
    }
    done.wait()
    if passed { return nil }
    guard let error = stopped as? LAError else { return failed("Prompt") }
    switch error.code {
    case .userCancel, .authenticationFailed: return ["result": "declined"]
    case .systemCancel, .appCancel, .notInteractive: return ["result": "interrupted"]
    default: return failed(Self.code(error))
    }
  }

  private func failed(_ code: String) -> [String: Any] { ["result": "failed", "code": code] }

  /// The end of the error's domain and its number, which fits what the app's log accepts. Never its description.
  private static func code(_ error: Error) -> String {
    let error = error as NSError
    return "\(error.domain.split(separator: ".").last.map(String.init) ?? "Error").\(error.code)"
  }

  private static func code(_ error: Unmanaged<CFError>?) -> String {
    guard let error else { return "Key" }
    return code(error.takeRetainedValue() as Error)
  }
}
