import ExpoModulesCore

internal final class OutsideFolderException: Exception {
  override var reason: String { "The path is outside the messages folder." }
}

// One folder, Application Support/messages, and nothing outside it. The
// folder is left out of iCloud and computer backups, and every file in it is
// readable after the phone's first unlock. Nothing here logs.
public class Two42FilesModule: Module {
  private var root: URL {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("messages", isDirectory: true)
  }

  private func inside(_ relative: String) throws -> URL {
    let parts = relative.split(separator: "/", omittingEmptySubsequences: true)
    if parts.contains(where: { $0 == ".." || $0 == "." }) {
      throw OutsideFolderException()
    }
    return parts.reduce(root) { $0.appendingPathComponent(String($1)) }
  }

  private func prepare(_ folder: URL) throws {
    try FileManager.default.createDirectory(
      at: folder,
      withIntermediateDirectories: true,
      attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
    )
    // Set on the top folder each time: a restore or a migration can drop it.
    var top = root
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

    // For checking on a device that the folder is where and how it should be.
    AsyncFunction("attributes") { (path: String) -> [String: Any] in
      let url = try self.inside(path)
      let excluded = try self.root.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup ?? false
      let protection = try FileManager.default.attributesOfItem(atPath: url.path)[.protectionKey] as? FileProtectionType
      return ["excludedFromBackup": excluded, "protection": protection?.rawValue ?? ""]
    }
  }
}
