package app.two42.mls

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// Passes one request to the Rust library and its reply back. The request and
// the reply are framed in TypeScript (src/Two42Mls.ts), so nothing here reads
// a key, a message or a state, and nothing here logs.
class Two42MlsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("Two42Mls")

    AsyncFunction("call") { op: Int, input: ByteArray ->
      // The status byte for an internal failure.
      Two42MlsNative.call(op, input) ?: byteArrayOf(255.toByte())
    }
  }
}
