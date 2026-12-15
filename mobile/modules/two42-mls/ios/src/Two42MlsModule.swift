import ExpoModulesCore
import Two42MlsCore

// Passes one request to the Rust library and its reply back. The request and
// the reply are framed in TypeScript (src/Two42Mls.ts), so nothing here reads
// a key, a message or a state, and nothing here logs.
public class Two42MlsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Two42Mls")

    AsyncFunction("call") { (op: Int, input: Data) -> Data in
      var length = 0
      let reply = input.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
        two42_mls_call(
          UInt32(op),
          bytes.bindMemory(to: UInt8.self).baseAddress,
          bytes.count,
          &length
        )
      }
      guard let reply else {
        // The status byte for an internal failure.
        return Data([255])
      }
      defer { two42_mls_free(reply, length) }
      return Data(bytes: reply, count: length)
    }
  }
}
