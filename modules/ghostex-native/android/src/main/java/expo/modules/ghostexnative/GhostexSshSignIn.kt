package expo.modules.ghostexnative

import java.lang.reflect.Field
import java.util.concurrent.TimeUnit
import net.schmizz.concurrent.Event
import net.schmizz.concurrent.Promise
import net.schmizz.sshj.AbstractService
import net.schmizz.sshj.SSHClient
import net.schmizz.sshj.Service
import net.schmizz.sshj.common.Message
import net.schmizz.sshj.common.SSHException
import net.schmizz.sshj.common.SSHPacket
import net.schmizz.sshj.transport.Transport
import net.schmizz.sshj.transport.TransportException
import net.schmizz.sshj.transport.TransportImpl
import net.schmizz.sshj.userauth.AuthParams
import net.schmizz.sshj.userauth.UserAuthException
import net.schmizz.sshj.userauth.keyprovider.KeyProvider
import net.schmizz.sshj.userauth.method.AuthMethod
import net.schmizz.sshj.userauth.method.KeyedAuthMethod

/** Signs in with a key, bringing the signature along instead of first asking whether the key would do. */
internal class GhostexSignedPublickey(key: KeyProvider) : KeyedAuthMethod("publickey", key) {
  override fun buildReq(): SSHPacket = putSig(putPubKey(super.buildReq().putBoolean(true)))
}

/**
 * CDXC:RemoteMachines 2026-12-30 WHY:
 * sshj signs in with one question at a time: may I sign in, would this key do, here is the signature, and only then the
 * first forward. That is four round trips, 1.2 s on a 300 ms mobile link, for answers the phone does not need to wait
 * for: SSH answers requests in the order they came (RFC 4252 section 5.1, RFC 4254 section 5.1), so they go out
 * together here and cost one. Nothing about the sign-in itself changes: the host key was checked before this starts,
 * the same key makes the same signature over the same session, and a computer that refuses it gets the next method as
 * before.
 * Only sshj's own service event can take the computer's first answer, and it has no public door, so its two fields are
 * reached by name. When a later sshj no longer has them, [supported] is false and the sign-in takes sshj's own way.
 */
internal class GhostexSshSignIn(private val ssh: SSHClient) : AbstractService("ssh-userauth", ssh.transport) {
  private val outcome = Promise<Boolean, UserAuthException>("signed in", UserAuthException.chainer, ssh.transport.config.loggerFactory)
  private val next: Service = ssh.connection as Service

  @Volatile private var method: AuthMethod? = null

  /**
   * Signs in with the first of [methods] that is accepted, or throws [UserAuthException]. [together] runs right after
   * the first request went out, for what should travel with it; it must not wait. It is not called when another method
   * could follow, because a request made for a sign-in that failed gets an answer the next method cannot take.
   */
  fun signIn(username: String, methods: List<AuthMethod>, together: () -> Unit) {
    val first = methods.first()
    if (!supported) {
      ssh.auth(username, methods)
      return
    }
    if (request(username, first, if (methods.size == 1) together else ({}))) return
    if (methods.size == 1) throw UserAuthException("Exhausted available authentication methods")
    ssh.auth(username, methods.drop(1))
  }

  private fun request(username: String, method: AuthMethod, together: () -> Unit): Boolean {
    val transport = ssh.transport
    method.setLoggerFactory(transport.config.loggerFactory)
    method.init(object : AuthParams {
      override fun getNextServiceName(): String = next.name
      override fun getTransport(): Transport = trans
      override fun getUsername(): String = username
    })
    this.method = method
    @Suppress("UNCHECKED_CAST")
    val accepted = serviceAccept!!.get(transport) as Event<TransportException>
    accepted.lock()
    try {
      accepted.clear()
      nextService!!.set(transport, this)
      transport.write(SSHPacket(Message.SERVICE_REQUEST).putString(name))
      method.request()
      together()
      accepted.await(transport.timeoutMs.toLong(), TimeUnit.MILLISECONDS)
    } finally {
      nextService!!.set(transport, null)
      accepted.unlock()
    }
    return outcome.retrieve(transport.timeoutMs.toLong(), TimeUnit.MILLISECONDS)
  }

  override fun handle(message: Message, packet: SSHPacket) {
    when (message) {
      Message.USERAUTH_BANNER -> Unit
      Message.USERAUTH_SUCCESS -> {
        // Before anyone learns of it: the answer to what was sent together with the sign-in can be the next packet.
        trans.setAuthenticated()
        trans.service = next
        outcome.deliver(true)
      }
      Message.USERAUTH_FAILURE -> {
        val left = packet.readString().split(",")
        val method = method
        if (method != null && method.name in left && method.shouldRetry()) method.request() else outcome.deliver(false)
      }
      else -> try {
        method?.handle(message, packet) ?: super.handle(message, packet)
      } catch (error: UserAuthException) {
        outcome.deliverError(error)
      }
    }
  }

  override fun notifyError(error: SSHException) {
    super.notifyError(error)
    outcome.deliverError(error)
  }

  /** The computer's answer to what was sent together with a sign-in it refused. */
  override fun notifyUnimplemented(sequence: Long) = Unit

  companion object {
    private val serviceAccept: Field? = transportField("serviceAccept", Event::class.java)
    private val nextService: Field? = transportField("nextService", Service::class.java)
    val supported: Boolean = serviceAccept != null && nextService != null

    private fun transportField(name: String, type: Class<*>): Field? = try {
      TransportImpl::class.java.getDeclaredField(name).takeIf { it.type == type }?.apply { isAccessible = true }
    } catch (_: Exception) {
      null
    }
  }
}
