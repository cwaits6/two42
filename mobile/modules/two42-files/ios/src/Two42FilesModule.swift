import ExpoModulesCore

internal final class OutsideFolderException: Exception {
  override var reason: String { "The path is outside the messages folder." }
}

internal final class NoSharedFolderException: Exception {
  override var reason: String { "This build has no shared messages folder." }
}

// One folder, Application Support/messages, and nothing outside it. The
// folder is left out of iCloud and computer backups, and every file in it is
// readable after the phone's first unlock. Nothing here logs.
public class Two42FilesModule: Module {
  private var root: URL {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("messages", isDirectory: true)
  }

  // The same folder in the app group the notification service extension
  // shares, which opens a pushed message from there. Nil in a build without
  // the extension.
  private var shared: URL? {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "Two42AppGroup") as? String,
          let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return nil }
    return container.appendingPathComponent("Library/Application Support/messages", isDirectory: true)
  }

  private func inside(_ relative: String, of base: URL? = nil) throws -> URL {
    let parts = relative.split(separator: "/", omittingEmptySubsequences: true)
    if parts.contains(where: { $0 == ".." || $0 == "." }) {
      throw OutsideFolderException()
    }
    return parts.reduce(base ?? root) { $0.appendingPathComponent(String($1)) }
  }

  private func insideShared(_ relative: String) throws -> URL {
    guard let shared else { throw NoSharedFolderException() }
    return try inside(relative, of: shared)
  }

  private func prepare(_ folder: URL, top: URL? = nil) throws {
    try FileManager.default.createDirectory(
      at: folder,
      withIntermediateDirectories: true,
      attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
    )
    // Set on the top folder each time: a restore or a migration can drop it.
    var top = top ?? root
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try top.setResourceValues(values)
  }

  public func definition() -> ModuleDefinition {
    Name("Two42Files")

    Function("root") { () -> String in
      self.root.path
    }

    AsyncFunction("prepare") { (folder: String) in
      try self.prepare(try self.inside(folder))
    }

    AsyncFunction("read") { (file: String) -> String? in
      let url = try self.inside(file)
      guard FileManager.default.fileExists(atPath: url.path) else { return nil }
      return try String(contentsOf: url, encoding: .utf8)
    }

    AsyncFunction("write") { (file: String, text: String) in
      let url = try self.inside(file)
      try self.prepare(url.deletingLastPathComponent())
      // Atomic: the old file stays whole until the new one has replaced it.
      try Data(text.utf8).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    AsyncFunction("remove") { (path: String) in
      let url = try self.inside(path)
      if FileManager.default.fileExists(atPath: url.path) {
        try FileManager.default.removeItem(at: url)
      }
    }

    AsyncFunction("exists") { (path: String) -> Bool in
      FileManager.default.fileExists(atPath: try self.inside(path).path)
    }

    AsyncFunction("list") { (folder: String) -> [String] in
      let url = try self.inside(folder)
      guard FileManager.default.fileExists(atPath: url.path) else { return [] }
      return try FileManager.default.contentsOfDirectory(atPath: url.path)
    }

    Function("appGroup") { () -> String? in
      Bundle.main.object(forInfoDictionaryKey: "Two42AppGroup") as? String
    }

    Function("sharedRoot") { () -> String? in
      self.shared?.path
    }

    // Moves a file into the shared folder, under the same relative path, and
    // says whether it is there now. A file with a journal beside it was cut
    // short mid-write and stays put: SQLite rolls it back only under the name
    // it was written under, and the next open does that.
    AsyncFunction("moveToShared") { (file: String) -> Bool in
      guard let shared = self.shared else { return false }
      let from = try self.inside(file)
      let to = try self.inside(file, of: shared)
      let manager = FileManager.default
      try self.prepare(to.deletingLastPathComponent(), top: shared)
      if manager.fileExists(atPath: to.path) { return true }
      guard manager.fileExists(atPath: from.path),
            !manager.fileExists(atPath: from.path + "-journal")
      else { return false }
      try manager.moveItem(at: from, to: to)
      return true
    }

    AsyncFunction("sharedExists") { (path: String) -> Bool in
      FileManager.default.fileExists(atPath: try self.insideShared(path).path)
    }

    AsyncFunction("sharedWrite") { (file: String, text: String) in
      let url = try self.insideShared(file)
      try self.prepare(url.deletingLastPathComponent(), top: self.shared)
      try Data(text.utf8).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    AsyncFunction("sharedRemove") { (path: String) in
      let url = try self.insideShared(path)
      if FileManager.default.fileExists(atPath: url.path) {
        try FileManager.default.removeItem(at: url)
      }
    }

    // For checking on a device that the folder is where and how it should be.
    AsyncFunction("attributes") { (path: String) -> [String: Any] in
      let url = try self.inside(path)
      let excluded = try self.root.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup ?? false
      let protection = try FileManager.default.attributesOfItem(atPath: url.path)[.protectionKey] as? FileProtectionType
      return ["excludedFromBackup": excluded, "protection": protection?.rawValue ?? ""]
    }
  }
}
