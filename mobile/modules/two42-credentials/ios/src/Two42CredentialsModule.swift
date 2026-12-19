import ExpoModulesCore
import Security

// Saves one password to the phone's password app for a host the app's
// Associated Domains entitlement names as webcredentials, and that host's
// apple-app-site-association file names the app. iOS asks the person first.
// The password is passed straight to the system and never kept or logged here.
public class Two42CredentialsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Two42Credentials")

    // "saved" only when the system said so; a refusal, a cancel or a host the
    // app isn't associated with are all "not_saved", with nothing to tell them apart.
    AsyncFunction("savePassword") { (domain: String, account: String, password: String, promise: Promise) in
      SecAddSharedWebCredential(domain as CFString, account as CFString, password as CFString) { error in
        promise.resolve(error == nil ? "saved" : "not_saved")
      }
    }
  }
}
