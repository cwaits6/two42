package app.two42.credentials

import android.app.KeyguardManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import androidx.credentials.exceptions.domerrors.InvalidStateError
import androidx.credentials.exceptions.publickeycredential.CreatePublicKeyCredentialDomException
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

// Makes and uses a passkey for a host whose assetlinks.json lets this app use
// its sign-ins. The password app's answer holds the passkey's secret (the
// WebAuthn PRF output), so only the fields named here ever leave this file, and
// the answer is never logged. The results are described in ../../README.md.
class Two42CredentialsModule : Module() {
  // One system sheet at a time.
  private val running = AtomicBoolean(false)

  override fun definition() = ModuleDefinition {
    Name("Two42Credentials")

    Function("available") { available() }

    AsyncFunction("createPasskey") Coroutine
      { host: String, challenge: String, userId: String, name: String, salt: String, exclude: List<String>, _: Boolean ->
        val request = JSONObject()
          .put("challenge", challenge)
          .put("rp", JSONObject().put("id", host).put("name", RP_NAME))
          .put("user", JSONObject().put("id", userId).put("name", name).put("displayName", name))
          .put("pubKeyCredParams", JSONArray().put(algorithm(ES256)).put(algorithm(RS256)))
          .put("excludeCredentials", descriptors(exclude))
          .put(
            "authenticatorSelection",
            JSONObject()
              .put("authenticatorAttachment", "platform")
              .put("residentKey", "required")
              .put("requireResidentKey", true)
              .put("userVerification", "required")
          )
          .put("attestation", "none")
          .put("extensions", secretFor(salt))
        oneAtATime { context, manager ->
          val made = manager.createCredential(context, CreatePublicKeyCredentialRequest(request.toString()))
          if (made !is CreatePublicKeyCredentialResponse) return@oneAtATime failed("OtherCredential")
          val answer = JSONObject(made.registrationResponseJson)
          val response = answer.getJSONObject("response")
          val secret = secretIn(answer)
          mapOf(
            "result" to "ok",
            "id" to answer.getString("id"),
            "clientDataJSON" to response.getString("clientDataJSON"),
            "attestationObject" to response.getString("attestationObject"),
            // A password app can support the secret and still give it only when the passkey is used.
            "secretSupported" to (secret != null || prfIn(answer)?.optBoolean("enabled") == true)
          ) + given(secret)
        }
      }

    AsyncFunction("usePasskey") Coroutine { host: String, challenge: String, salt: String, allow: List<String> ->
      // An empty list would let the person pick any passkey they have for the host.
      if (allow.isEmpty()) {
        failed("BadInput")
      } else {
        use(host, challenge, salt, allow) { answer -> mapOf("result" to "ok", "id" to answer.getString("id")) }
      }
    }

    AsyncFunction("signIn") Coroutine { host: String, challenge: String, salt: String ->
      // Nobody is signed in to name a passkey for, so the person picks any they have for the host.
      use(host, challenge, salt, emptyList()) { answer ->
        val response = answer.getJSONObject("response")
        mapOf(
          "result" to "ok",
          "id" to answer.getString("id"),
          "clientDataJSON" to response.getString("clientDataJSON"),
          "authenticatorData" to response.getString("authenticatorData"),
          "signature" to response.getString("signature"),
          "userHandle" to response.optString("userHandle")
        )
      }
    }
  }

  /** Android 9 or later, with a screen lock and something that can hold a passkey. */
  private fun available(): Boolean {
    val context = appContext.reactContext ?: return false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return false
    val keyguard = context.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
    if (keyguard?.isDeviceSecure != true) return false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
      context.packageManager.hasSystemFeature(PackageManager.FEATURE_CREDENTIALS)
    ) {
      return true
    }
    return GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context, PLAY_SERVICES) == ConnectionResult.SUCCESS
  }

  private suspend fun use(
    host: String,
    challenge: String,
    salt: String,
    allow: List<String>,
    read: (JSONObject) -> Map<String, Any>
  ): Map<String, Any> {
    val request = JSONObject()
      .put("challenge", challenge)
      .put("rpId", host)
      .put("allowCredentials", descriptors(allow))
      .put("userVerification", "required")
      .put("extensions", secretFor(salt))
    return oneAtATime { context, manager ->
      val option = GetPublicKeyCredentialOption(request.toString())
      val used = manager.getCredential(context, GetCredentialRequest(listOf(option))).credential
      if (used !is PublicKeyCredential) return@oneAtATime failed("OtherCredential")
      val answer = JSONObject(used.authenticationResponseJson)
      read(answer) + given(secretIn(answer))
    }
  }

  private suspend fun oneAtATime(ask: suspend (Context, CredentialManager) -> Map<String, Any>): Map<String, Any> {
    val activity = appContext.currentActivity ?: return failed("NoWindow")
    if (!running.compareAndSet(false, true)) return mapOf("result" to "busy")
    return try {
      ask(activity, CredentialManager.create(activity))
    } catch (_: CreateCredentialCancellationException) {
      DECLINED
    } catch (_: GetCredentialCancellationException) {
      DECLINED
    } catch (_: NoCredentialException) {
      // The iPhone and browsers say cancelled too when there is no passkey to use.
      DECLINED
    } catch (e: CreatePublicKeyCredentialDomException) {
      if (e.domError is InvalidStateError) mapOf("result" to "excluded") else failed(codeOf(e.type))
    } catch (e: CreateCredentialException) {
      failed(codeOf(e.type))
    } catch (e: GetCredentialException) {
      failed(codeOf(e.type))
    } catch (_: JSONException) {
      // Its message quotes what couldn't be read.
      failed("BadAnswer")
    } finally {
      running.set(false)
    }
  }

  private fun secretFor(salt: String) = JSONObject().put("prf", JSONObject().put("eval", JSONObject().put("first", salt)))

  private fun prfIn(answer: JSONObject): JSONObject? = answer.optJSONObject("clientExtensionResults")?.optJSONObject("prf")

  private fun secretIn(answer: JSONObject): String? =
    prfIn(answer)?.optJSONObject("results")?.optString("first")?.takeIf { it.isNotEmpty() }

  private fun given(secret: String?): Map<String, Any> = if (secret == null) emptyMap() else mapOf("secret" to secret)

  private fun algorithm(id: Int) = JSONObject().put("type", "public-key").put("alg", id)

  private fun descriptors(ids: List<String>) =
    JSONArray().also { list -> ids.forEach { list.put(JSONObject().put("type", "public-key").put("id", it)) } }

  private fun failed(code: String): Map<String, Any> = mapOf("result" to "failed", "code" to code)

  /** The end of the error's type, which fits what the app's log accepts. Its message is never read. */
  private fun codeOf(type: String): String = type.substringAfterLast("TYPE_").takeIf { CODE.matches(it) }?.take(40) ?: "Other"

  private companion object {
    const val RP_NAME = "two42"
    const val ES256 = -7
    const val RS256 = -257

    /** The first Play services version the Credential Manager library works with. */
    const val PLAY_SERVICES = 230815045
    val CODE = Regex("[A-Z0-9_]+")
    val DECLINED: Map<String, Any> = mapOf("result" to "declined")
  }
}
