import AuthenticationServices
import CryptoKit
import ExpoModulesCore
import LocalAuthentication

// Makes and uses a passkey for a host the app's Associated Domains entitlement
// names as webcredentials, and that host's apple-app-site-association file
// names the app. The passkey's secret (the WebAuthn PRF output) goes back to
// the caller and is never kept or logged here. The results are described in
// ../../README.md.
public class Two42CredentialsModule: Module {
  // One system sheet at a time.
  @MainActor private var running: PasskeyRequest?

  public func definition() -> ModuleDefinition {
    Name("Two42Credentials")

    // iOS makes and uses a passkey only on a phone with a passcode.
    Function("available") { () -> Bool in
      LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil)
    }

    // The kind is known only once a policy was checked, and is set even when nothing is enrolled.
    Function("biometry") { () -> String? in
      let context = LAContext()
      _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
      switch context.biometryType {
      case .faceID: return "face"
      case .touchID: return "touch"
      default: return nil
      }
    }

    AsyncFunction("createPasskey") {
      (host: String, challenge: String, userId: String, name: String, salt: String, exclude: [String], secretNeeded: Bool) async -> [String: Any] in
      guard let challenge = Data(base64url: challenge), let userId = Data(base64url: userId), let salt = Data(base64url: salt) else {
        return Self.failed("BadInput")
      }
      let request = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: host)
        .createCredentialRegistrationRequest(challenge: challenge, name: name, userID: userId)
      request.userVerificationPreference = .required
      if #available(iOS 17.4, *) {
        request.excludedCredentials = Self.descriptors(exclude)
      } else if !exclude.isEmpty {
        // This iOS can't be told of them, and a new passkey would take the place of one the person has.
        return Self.failed("TooOld")
      }
      if #available(iOS 18.0, *) {
        request.prf = .inputValues(.saltInput1(salt))
      } else if secretNeeded {
        return Self.failed("TooOld")
      }
      return await self.perform(request)
    }

    AsyncFunction("usePasskey") { (host: String, challenge: String, salt: String, allow: [String]) async -> [String: Any] in
      guard #available(iOS 18.0, *) else { return Self.failed("TooOld") }
      let allowed = Self.descriptors(allow)
      // An empty list would let the person pick any passkey they have for the host.
      guard let challenge = Data(base64url: challenge), let salt = Data(base64url: salt), !allowed.isEmpty else {
        return Self.failed("BadInput")
      }
      let request = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: host)
        .createCredentialAssertionRequest(challenge: challenge)
      request.userVerificationPreference = .required
      request.allowedCredentials = allowed
      request.prf = .inputValues(.saltInput1(salt))
      return await self.perform(request)
    }

    AsyncFunction("signIn") { (host: String, challenge: String, salt: String) async -> [String: Any] in
      guard let challenge = Data(base64url: challenge), let salt = Data(base64url: salt) else {
        return Self.failed("BadInput")
      }
      // Nobody is signed in to name a passkey for, so the person picks any they have for the host.
      let request = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: host)
        .createCredentialAssertionRequest(challenge: challenge)
      request.userVerificationPreference = .required
      if #available(iOS 18.0, *) { request.prf = .inputValues(.saltInput1(salt)) }
      return await self.perform(request, signingIn: true)
    }
  }

  @MainActor
  private func perform(_ request: ASAuthorizationRequest, signingIn: Bool = false) async -> [String: Any] {
    guard running == nil else { return ["result": "busy"] }
    guard let window = appContext?.utilities?.currentViewController()?.view.window else {
      return Self.failed("NoWindow")
    }
    let current = PasskeyRequest(window: window)
    running = current
    defer { running = nil }
    do {
      switch try await current.run(request) {
      case let made as ASAuthorizationPlatformPublicKeyCredentialRegistration:
        guard let attestation = made.rawAttestationObject else { return Self.failed("NoAttestation") }
        var out: [String: Any] = [
          "result": "ok",
          "id": made.credentialID.base64url,
          "clientDataJSON": made.rawClientDataJSON.base64url,
          "attestationObject": attestation.base64url,
          "secretSupported": false,
        ]
        if #available(iOS 18.0, *) {
          out["secretSupported"] = made.prf?.isSupported ?? false
          // A password app can support the secret and still give it only when the passkey is used.
          if let secret = made.prf?.first { out["secret"] = secret.base64url }
        }
        return out
      case let used as ASAuthorizationPlatformPublicKeyCredentialAssertion:
        var out: [String: Any] = ["result": "ok", "id": used.credentialID.base64url]
        if signingIn {
          out["clientDataJSON"] = used.rawClientDataJSON.base64url
          out["authenticatorData"] = used.rawAuthenticatorData.base64url
          out["signature"] = used.signature.base64url
          out["userHandle"] = used.userID.base64url
        }
        if #available(iOS 18.0, *), let secret = used.prf?.first { out["secret"] = secret.base64url }
        return out
      default:
        return Self.failed("OtherCredential")
      }
    } catch let error as ASAuthorizationError where error.code == .canceled {
      return ["result": "declined"]
    } catch {
      if #available(iOS 18.0, *), (error as? ASAuthorizationError)?.code == .matchedExcludedCredential {
        return ["result": "excluded"]
      }
      // The end of the error's domain and its number, which fits what the
      // app's log accepts. Its description is never read.
      let error = error as NSError
      let domain = error.domain.split(separator: ".").last.map(String.init) ?? "Error"
      return Self.failed("\(domain).\(error.code)")
    }
  }

  private static func descriptors(_ ids: [String]) -> [ASAuthorizationPlatformPublicKeyCredentialDescriptor] {
    ids.compactMap(Data.init(base64url:)).map(ASAuthorizationPlatformPublicKeyCredentialDescriptor.init(credentialID:))
  }

  private static func failed(_ code: String) -> [String: Any] {
    ["result": "failed", "code": code]
  }
}

@MainActor
private final class PasskeyRequest: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
  private let window: UIWindow
  private var continuation: CheckedContinuation<ASAuthorizationCredential, Error>?
  private var controller: ASAuthorizationController?

  init(window: UIWindow) { self.window = window }

  func run(_ request: ASAuthorizationRequest) async throws -> ASAuthorizationCredential {
    try await withCheckedThrowingContinuation { continuation in
      self.continuation = continuation
      let controller = ASAuthorizationController(authorizationRequests: [request])
      controller.delegate = self
      controller.presentationContextProvider = self
      self.controller = controller
      controller.performRequests()
    }
  }

  func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor { window }

  func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
    continuation?.resume(returning: authorization.credential)
    continuation = nil
  }

  func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
    continuation?.resume(throwing: error)
    continuation = nil
  }
}

private extension SymmetricKey {
  var base64url: String { withUnsafeBytes { Data($0) }.base64url }
}

private extension Data {
  init?(base64url: String) {
    var text = base64url.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    while text.count % 4 != 0 { text += "=" }
    self.init(base64Encoded: text)
  }

  var base64url: String {
    base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }
}
