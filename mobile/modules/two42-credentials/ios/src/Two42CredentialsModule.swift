import AuthenticationServices
import ExpoModulesCore
import Security

// Saves one password to the phone's password app for a host the app's
// Associated Domains entitlement names as webcredentials, and that host's
// apple-app-site-association file names the app. iOS asks the person first.
// The password is passed straight to the system and never kept or logged here.
public class Two42CredentialsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Two42Credentials")

    // The results are described in ../../README.md.
    AsyncFunction("savePassword") { (domain: String, account: String, password: String, title: String) async -> [String: String] in
      if #available(iOS 26.2, *) {
        // A failure here never falls back to the older call: that one reaches
        // only Apple's own store, and could ask the person a second time.
        return await self.saveToChosenApp(domain: domain, account: account, password: password, title: title)
      }
      return await Self.saveToAppleStore(domain: domain, account: account, password: password)
    }
  }

  @available(iOS 26.2, *)
  @MainActor
  private func saveToChosenApp(
    domain: String, account: String, password: String, title: String
  ) async -> [String: String] {
    guard let window = appContext?.utilities?.currentViewController()?.view.window else {
      return ["result": "failed", "code": "NoWindow"]
    }
    do {
      try await ASCredentialDataManager().save(
        password: ASPasswordCredential(user: account, password: password),
        for: ASAutoFillURLScope(host: domain),
        title: title,
        anchor: window
      )
      // The system returns the same way whether the person saved or refused.
      return ["result": "asked"]
    } catch let error as ASAuthorizationError where error.code == .canceled {
      return ["result": "declined"]
    } catch {
      return Self.failed(error)
    }
  }

  private static func saveToAppleStore(domain: String, account: String, password: String) async -> [String: String] {
    await withCheckedContinuation { continuation in
      SecAddSharedWebCredential(domain as CFString, account as CFString, password as CFString) { error in
        guard let error else {
          continuation.resume(returning: ["result": "saved"])
          return
        }
        let declined = CFErrorGetCode(error) == Int(errSecUserCanceled)
        continuation.resume(returning: declined ? ["result": "declined"] : failed(error))
      }
    }
  }

  // The end of the error's domain and its number, which fits what the app's
  // log accepts. Its description could quote what was being saved.
  private static func failed(_ error: Error) -> [String: String] {
    let error = error as NSError
    let domain = error.domain.split(separator: ".").last.map(String.init) ?? "Error"
    return ["result": "failed", "code": "\(domain).\(error.code)"]
  }
}
