package expo.modules.ghostexnative

import android.content.Context
import android.net.Uri
import android.os.SystemClock
import android.util.Log
import dev.ghostex.tailcatbridge.Tailcatbridge
import java.io.File
import java.io.InputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.security.KeyFactory
import java.security.Provider
import java.security.Security
import java.util.Locale
import java.util.concurrent.Callable
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.SocketFactory
import net.schmizz.keepalive.KeepAliveProvider
import net.schmizz.keepalive.KeepAliveRunner
import net.schmizz.sshj.AndroidConfig
import net.schmizz.sshj.Config
import net.schmizz.sshj.SSHClient
import net.schmizz.sshj.common.SecurityUtils
import net.schmizz.sshj.connection.ConnectionException
import net.schmizz.sshj.connection.ConnectionImpl
import net.schmizz.sshj.connection.channel.direct.DirectConnection
import net.schmizz.sshj.connection.channel.direct.PTYMode
import net.schmizz.sshj.connection.channel.direct.Session
import net.schmizz.sshj.connection.channel.direct.SessionFactory
import net.schmizz.sshj.sftp.SFTPClient
import net.schmizz.sshj.sftp.SFTPEngine
import net.schmizz.sshj.transport.DisconnectListener
import net.schmizz.sshj.userauth.UserAuthException
import net.schmizz.sshj.userauth.method.AuthKeyboardInteractive
import net.schmizz.sshj.userauth.method.AuthMethod
import net.schmizz.sshj.userauth.method.AuthNone
import net.schmizz.sshj.userauth.method.AuthPassword
import net.schmizz.sshj.userauth.method.PasswordResponseProvider
import net.schmizz.sshj.userauth.password.PasswordFinder
import net.schmizz.sshj.userauth.password.PasswordUtils
import net.schmizz.sshj.userauth.password.Resource
import net.schmizz.sshj.xfer.FileSystemFile
import org.bouncycastle.jce.provider.BouncyCastleProvider

/**
 * One long-lived, multiplexed SSHJ client per machineId. Ported from the Android fork's
 * GhostexSshTransport, restructured from per-command clients to a persistent client whose
 * channels back exec(), SFTP uploads, and interactive PTY shells.
 */
class GhostexSshConnection(
  context: Context,
  machineId: String,
  private val config: SshConfigRecord,
  private val onLinkSilent: (GhostexSshConnection, Boolean, Long) -> Unit,
  private val onTransportDeath: (GhostexSshConnection, String) -> Unit
) {

  /** The id it is found under: the computer's, or a side dial's own until [takeOver]. */
  @Volatile
  var machineId: String = machineId
    private set

  /** Dialled beside the computer's connection in use (`SshConfig.dialFor`): it sends no connection states. */
  @Volatile
  var isSideDial: Boolean = config.dialFor.isNotBlank()
    private set

  /** The computer whose Easy Connect tunnel and key it uses. */
  private val tunnelId = config.dialFor.ifBlank { machineId }

  internal val dialSteps = GhostexDialSteps()

  class ExecOutcome(val stdout: String, val stderr: String, val exitCode: Int)

  class ShellChannel(val session: Session, val shell: Session.Shell)

  private val hostKeys = GhostexHostKeyStore(context)

  /** All blocking SSH work for this connection runs here, never on the main thread. */
  val workExecutor: ExecutorService = Executors.newCachedThreadPool { runnable ->
    Thread(runnable, "GhostexSsh-$machineId").apply { isDaemon = true }
  }

  @Volatile
  private var client: SSHClient? = null

  /** Notices a path that stopped moving, uploads included (`GhostexSshLiveness`). */
  private val liveness = GhostexSshLiveness(machineId)

  private val linkWatch = GhostexLinkWatch(
    liveness.traffic,
    clock = { SystemClock.uptimeMillis() },
    schedule = { delayMs, work -> GhostexSshTask.deadline(delayMs, work) },
    ask = {
      try {
        workExecutor.execute { runCatching { measureRoundTrip(PING_TIMEOUT_MS) } }
      } catch (_: RejectedExecutionException) {
        // The connection is closing.
      }
    },
    onSilent = { silent, silentMs -> onLinkSilent(this, silent, silentMs) }
  )

  private val lifecycleLock = Any()
  private val cleanupStarted = AtomicBoolean(false)
  @Volatile private var closed = false

  /** What ends the step of [connect] that runs now; the socket once there is one. Guarded by [lifecycleLock]. */
  private var stopStep: (() -> Unit)? = null
  private var dialled: Socket? = null

  /** Rejects the `connect` promise; [cancel] calls it. Guarded by [lifecycleLock]. */
  private var onCancelled: (() -> Unit)? = null
  private var cancelled = false

  /** [connect] runs; ending the SSH client is its job until then ([closeQuietly]). Guarded by [lifecycleLock]. */
  private var dialling = false

  /** Darwin's SSH server is more reliable with a streamed exec upload than SFTP. */
  @Volatile
  private var execUploadPreferred: Boolean? = null

  /**
   * CDXC:RemoteMachines 2026-10-06 WHY:
   * Everything the phone does on a machine shares this one SSH connection, and OpenSSH (macOS and Windows alike) refuses a session channel past `MaxSessions`, 10 by default, with the bare reason "open failed". Up to seven warm terminals each hold a channel for as long as they live, so commands and uploads opened on top of them without a limit lost the race whenever a few ran at once: a chat attachment failed with "open failed" while the chat's own polls were running. Commands and uploads therefore take one of the remaining slots and wait for a free one instead of being refused.
   * 2026-11-13: two slots, not three. The connection check's lane (`probeChannelSlot`) opens a session too, and 7 + 3 + 1 passed 10: the check (or a command) was refused on a healthy connection.
   * SEE-ALSO: MAX_WARM_SESSIONS in src/terminal/sessions.ts (the terminals' share of the budget).
   */
  private val commandChannelSlots = Semaphore(COMMAND_CHANNEL_SLOTS, true)

  /**
   * CDXC:RemoteMachines 2026-11-13 WHY: the phone's connection check runs in its own lane, one permit outside the
   * command slots, so it answers even while slow commands hold every slot. Before, the check waited behind them
   * and came back "still busy" without reaching the computer, which the phone read as a dead connection. JS asks for
   * it only when this build says so (`probeLane`), so older apps keep their behaviour.
   */
  private val probeChannelSlot = Semaphore(1)

  /** Live local port forwards keyed by remote port; owned by this connection. */
  private val portForwards = ConcurrentHashMap<Int, GhostexPortForward>()

  /** Listeners taken over beside this connection's own for the same port ([takeOver]). Guarded by [portForwardLock]. */
  private val furtherForwards = ArrayList<GhostexPortForward>()

  /** The forwards went to the connection that took over. Guarded by [portForwardLock]. */
  private var forwardsMoved = false

  /** Serializes start so two concurrent starts for one port cannot both bind a listener. */
  private val portForwardLock = Any()

  /** Channels opened together with the sign-in (`SshConfig.openForwards`), all of a target for one [startPortForward]. */
  private val earlyChannels = ConcurrentHashMap<String, List<CompletableFuture<DirectConnection>>>()

  @Volatile private var signedIn = false

  /** sshj says that the connection ends ([installPortForwardTeardownOnTransportDeath]). */
  @Volatile private var dead = false

  /** By marks of its own, as sshj answers only once it is through with ending a connection. */
  fun isConnected(): Boolean = signedIn && !dead && !closed

  private class Prepared(val ssh: SSHClient, val methods: List<AuthMethod>, val problem: GhostexException?)

  /**
   * Blocking connect + auth with the fork's 8s connect timeout. Throws [GhostexException].
   *
   * CDXC:RemoteMachines 2026-12-30 WHY:
   * Every step used to wait for the one before: the crypto library, the key file, the tunnel, TCP, SSH, four round
   * trips of sign-in and one more to try the first forward. What needs no network now runs beside the dial, and what
   * the computer answers in order anyway goes out together ([GhostexSshSignIn]), so a computer is reached in four round
   * trips instead of nine: TCP, the greeting, the key exchange, and the sign-in with the first forward.
   */
  fun connect() {
    synchronized(lifecycleLock) { dialling = true }
    try {
      dial()
    } finally {
      val leftToMe = synchronized(lifecycleLock) {
        dialling = false
        closed
      }
      if (leftToMe) runCatching { client?.disconnect() }
    }
  }

  private fun dial() {
    var verifier: GhostexPersistedHostKeyVerifier? = null
    var socket: Socket? = null
    try {
      val preparing = workExecutor.submit(Callable { prepare() })
      val (dialHost, dialPort) = resolveDialTarget()
      val connectStartedAt = System.currentTimeMillis()
      Log.i(LOG_TAG, "connect $machineId -> $dialHost:$dialPort")
      // A shorter TCP connect when asked (a Tailscale head start before Easy Connect); never longer.
      val timeoutMs =
        if (config.dialTimeoutSec > 0) minOf(config.dialTimeoutSec * 1_000, CONNECT_TIMEOUT_MS) else CONNECT_TIMEOUT_MS
      val askAgainMs = config.askAgainMs.takeIf { it > 0 }?.coerceAtLeast(MIN_ASK_AGAIN_MS) ?: 0
      val tcp = GhostexTcpDial(liveness::newSocket, askAgainMs = askAgainMs.toLong())
      socket = dialSteps.run("ssh.tcp") {
        stoppable(tcp::cancel) { tcp.connect(dialHost, dialPort, timeoutMs) }
      }
      val prepared = try {
        preparing.get()
      } catch (error: ExecutionException) {
        throw error.cause ?: error
      }
      val ssh = prepared.ssh
      ssh.socketFactory = connectedSocketFactory(socket)
      synchronized(lifecycleLock) {
        if (closed) throw notConnectedException(machineId)
        client = ssh
        dialled = socket
      }
      // Host-key identity is always config.host:config.port, never the dial target, so a
      // tailcat machine keeps one pinned fingerprint across every loopback port it gets.
      verifier = GhostexPersistedHostKeyVerifier(config.host, config.port, hostKeys)
      ssh.addHostKeyVerifier(verifier)
      dialSteps.run("ssh.kex") { ssh.connect(dialHost, dialPort) }
      Log.i(
        LOG_TAG,
        "transport up for $machineId in ${System.currentTimeMillis() - connectStartedAt}ms"
      )
      dialSteps.run("ssh.auth") {
        prepared.problem?.let { throw it }
        GhostexSshSignIn(ssh).signIn(config.username, prepared.methods) { openEarlyChannels(ssh) }
      }
      ssh.socket.soTimeout = 0
      installPortForwardTeardownOnTransportDeath(ssh)
      // sshj itself is asked once: it may have ended before the listener was there.
      if (closed || !ssh.isConnected || !ssh.isAuthenticated) throw notConnectedException(machineId)
      signedIn = true
      if (config.keepAliveEnabled) startLiveness(ssh)
      liveness.onWrite = linkWatch::noteWrite
    } catch (error: Exception) {
      try {
        socket?.close()
        client?.close()
      } catch (ignored: Exception) {
        // The original connect/auth error is the actionable failure.
      }
      if (verifier?.sawMismatch == true) {
        throw GhostexException(
          GhostexErrorCode.HOST_KEY_MISMATCH,
          "Host key for ${config.host}:${config.port} changed since it was first trusted.",
          error
        )
      }
      // A tunnel dial that fails after the loopback socket is already up can only reach
      // SSHJ as a reset; the bridge kept the cause, so report that instead. A
      // GhostexException already carries a precise message (e.g. from startForward).
      val tunnelFailure = if (error is GhostexException) null else tailcatDialFailure()
      if (tunnelFailure != null) {
        Log.w(LOG_TAG, "connect $machineId failed inside the tailcat tunnel: $tunnelFailure")
        throw GhostexException(
          GhostexErrorCode.UNREACHABLE,
          "tailcat could not reach the paired machine: $tunnelFailure",
          error
        )
      }
      Log.w(LOG_TAG, "connect $machineId failed: ${error.message ?: error.javaClass.simpleName}")
      throw mapSshError(error, fallbackCode = GhostexErrorCode.UNREACHABLE)
    }
  }

  /** What a dial needs and no network can speed up: the crypto library, the SSH client, the unlocked key. */
  private fun prepare(): Prepared {
    GhostexSshWarmUp.needed()
    ensureBundledBouncyCastleProvider()
    val ssh = SSHClient(createSshConfig())
    // Bound the SSH greeting as well as TCP connect. Idle reads become unlimited after auth.
    ssh.timeout = CONNECT_TIMEOUT_MS
    /**
     * CDXC:RemoteMachines 2026-09-14 WHY:
     * SSHJ starts its keep-alive thread inside connect only when the interval is already nonzero.
     * Setting it after authentication left half-open mobile connections alive until force quit.
     */
    ssh.connection.keepAlive.keepAliveInterval =
      if (config.keepAliveEnabled) config.keepAliveIntervalSec.coerceIn(MIN_KEEP_ALIVE_INTERVAL_SECONDS, MAX_KEEP_ALIVE_INTERVAL_SECONDS)
      else 0
    ssh.addAlgorithmsVerifier { algorithms ->
      dialSteps.kex = algorithms.keyExchangeAlgorithm
      dialSteps.cipher = algorithms.client2ServerCipherAlgorithm
      true
    }
    return try {
      Prepared(ssh, signInMethods(ssh), null)
    } catch (error: Exception) {
      // Reported when its turn comes, so a computer that cannot be reached is still named first.
      Prepared(ssh, emptyList(), mapSshError(error, GhostexErrorCode.AUTH_FAILED))
    }
  }

  private fun signInMethods(ssh: SSHClient): List<AuthMethod> {
    // Tailscale SSH: the tailnet policy authenticates, so only the "none" method is offered.
    if (config.authMethod == "none") return listOf(AuthNone())
    val privateKey = config.privateKey?.takeIf { it.isNotBlank() }
    val password = config.password?.takeIf { it.isNotEmpty() }
    if (privateKey == null && password == null) {
      throw GhostexException(
        GhostexErrorCode.AUTH_FAILED,
        "No password or private key provided for ${config.username}@${config.host}."
      )
    }
    val methods = ArrayList<AuthMethod>()
    if (privateKey != null) {
      val passphraseFinder = config.passphrase
        ?.takeIf { it.isNotEmpty() }
        ?.let { PasswordUtils.createOneOff(it.toCharArray()) }
      val key = ssh.loadKeys(privateKey, null, passphraseFinder)
      try {
        // Unlocks and reads it here instead of during the sign-in.
        key.public
        key.private
        methods.add(GhostexSignedPublickey(key))
      } catch (error: Exception) {
        if (password == null) throw UserAuthException("Problem reading the private key", error)
      }
    }
    if (password != null) {
      val finder = object : PasswordFinder {
        override fun reqPassword(resource: Resource<*>?): CharArray = password.toCharArray()
        override fun shouldRetry(resource: Resource<*>?): Boolean = false
      }
      methods.add(AuthPassword(finder))
      methods.add(AuthKeyboardInteractive(PasswordResponseProvider(finder)))
    }
    return methods
  }

  /** Runs one step of [connect] that [abortTransport] can end with [stop]. */
  private fun <T> stoppable(stop: () -> Unit, step: () -> T): T {
    synchronized(lifecycleLock) {
      if (closed) throw notConnectedException(machineId)
      stopStep = stop
    }
    try {
      return step()
    } finally {
      synchronized(lifecycleLock) { stopStep = null }
    }
  }

  private fun connectedSocketFactory(socket: Socket) = object : SocketFactory() {
    override fun createSocket(): Socket = socket
    override fun createSocket(host: String, port: Int): Socket = socket
    override fun createSocket(host: String, port: Int, localHost: InetAddress, localPort: Int): Socket = socket
    override fun createSocket(host: InetAddress, port: Int): Socket = socket
    override fun createSocket(host: InetAddress, port: Int, localHost: InetAddress, localPort: Int): Socket = socket
  }

  /**
   * Where the TCP connection actually goes. Plain SSH dials the configured host; a tailcat
   * machine dials the loopback port of the forward the bridge keeps for this computer,
   * which the bridge checks on reuse, repairs, and rebuilds when it no longer answers. The first
   * call per machine, and a rebuild, perform the peer rendezvous and can block for
   * seconds; it runs on [workExecutor], never the main thread.
   */
  private fun resolveDialTarget(): Pair<String, Int> {
    val token = config.tailcatToken.trim()
    if (token.isEmpty()) return config.host to config.port
    val startedAt = System.currentTimeMillis()
    Log.i(LOG_TAG, "tunnel $machineId remotePort=${config.port} addresses=${1 + config.tailcatMore.size}")
    val localPort = try {
      dialSteps.run("tunnel.start") {
        val dial = Tailcatbridge.newDial(tunnelId)
        dial.addAddress(token)
        for (address in config.tailcatMore) dial.addAddress(address)
        dial.setStagger(config.tailcatStaggerMs.toLong())
        stoppable(dial::cancel) { dial.start(config.port.toLong()).toInt() }.also {
          dialSteps.tunnelReused = dial.reused()
          dialSteps.tunnelAddress = dial.address().toInt()
        }
      }
    } catch (error: Exception) {
      Log.w(
        LOG_TAG,
        "tunnel $machineId failed after ${System.currentTimeMillis() - startedAt}ms: " +
          (error.message ?: error.javaClass.simpleName)
      )
      // The machine id is an internal identifier: it stays in the log lines above, never in
      // text the app shows, where the user already knows which machine they are connecting to.
      throw GhostexException(
        GhostexErrorCode.UNREACHABLE,
        "tailcat could not reach the paired machine. Check that the remote's tailcat sidecar " +
          "is enabled and that its token is current. (${error.message ?: error.javaClass.simpleName})",
        error
      )
    }
    Log.i(
      LOG_TAG,
      "tunnel $machineId ready on 127.0.0.1:$localPort in " +
        "${System.currentTimeMillis() - startedAt}ms"
    )
    return TAILCAT_LOOPBACK_HOST to localPort
  }

  /** The tunnel's own last dial failure for this machine, or null when there is none. */
  private fun tailcatDialFailure(): String? {
    if (config.tailcatToken.trim().isEmpty()) return null
    return Tailcatbridge.lastError(tunnelId)?.takeIf { it.isNotBlank() }
  }

  /** Disconnect and stop the executor. Safe to call multiple times, never throws. */
  fun closeQuietly() {
    if (!cleanupStarted.compareAndSet(false, true)) return
    /**
     * CDXC:RemoteMachines 2026-12-31 WHY:
     * sshj's `disconnect()` during the key exchange or the sign-in stops the thread that reads the socket without
     * telling the thread that waits for the computer, so a dial that was called off hung for sshj's 30 s, and the next
     * one waited for it (the network lab: 2 of 4 app starts). The closed socket alone ends the dial at once, and
     * [connect] then disconnects by itself.
     */
    val aborted = abortTransport()
    val ssh = synchronized(lifecycleLock) { aborted.takeUnless { dialling } }
    /*
     * The transport goes first. Closing a direct-tcpip channel on a live session
     * makes sshj wait up to 30s for the remote's close confirmation, once per
     * channel, which is long enough to stall the reconnect that follows a
     * disconnect; with the transport already gone those closes return at once.
     * It also releases a startPortForward that is holding the port-forward lock
     * while it waits on a probe, so the teardown below cannot block behind it.
     */
    try {
      ssh?.disconnect()
    } catch (ignored: Exception) {
      // Closing a dead SSH connection can throw; there is nothing actionable here.
    }
    // Forwards dial through this client, so they die with it: listPortForwards must never
    // report a forward whose channels can no longer be opened.
    closeAllPortForwards()
    workExecutor.shutdown()
  }

  /**
   * sshj's keep-alive gives up after two unanswered ones (it was five: 150-180 s at 30 s), and the liveness watchdog
   * closes the socket after twice the interval plus 5 s with nothing moving, which also covers a blocked upload that
   * sshj's keep-alive cannot see (CDXC:RemoteMachines 2026-11-14 in GhostexSshLiveness.kt).
   */
  private fun startLiveness(ssh: SSHClient) {
    (ssh.connection.keepAlive as? KeepAliveRunner)?.maxAliveCount = KEEP_ALIVE_MAX_UNANSWERED
    val interval = ssh.connection.keepAlive.keepAliveInterval
    liveness.start(GhostexSshLiveness.limitMs(interval), stillOpen = { !closed && client === ssh }) {
      if (client === ssh) abortTransport()
    }
  }

  /** [reject] ends the `connect` promise the moment [cancel] is called, also when that came first. */
  fun whenCancelled(reject: () -> Unit) {
    val already = synchronized(lifecycleLock) {
      onCancelled = reject
      cancelled
    }
    if (already) reject()
  }

  /** The caller wants this connection no more: a dial that still runs ends at once, in every step. */
  fun cancel() {
    dialSteps.finish(GhostexDialSteps.CANCELLED)
    val reject = synchronized(lifecycleLock) {
      cancelled = true
      onCancelled
    }
    // The answer first: closing the socket makes the dial fail with an error of its own.
    reject?.invoke()
    abortTransport()
  }

  /** Close TCP without waiting for SSH channel acknowledgements or the forwarding lock. */
  fun abortTransport(): SSHClient? {
    var stop: (() -> Unit)? = null
    var socket: Socket? = null
    val ssh = synchronized(lifecycleLock) {
      closed = true
      stop = stopStep
      socket = dialled
      client
    }
    liveness.stop()
    linkWatch.stop()
    stop?.invoke()
    try {
      socket?.close()
    } catch (_: Exception) {
      // Already closed by a competing deadline or the peer.
    }
    return ssh
  }

  /**
   * Run [work], which opens one short-lived session channel, inside a command slot. It waits up to
   * [waitMs] for a free slot; a wait that runs out fails this call only, never the connection.
   */
  fun <T> withCommandChannel(waitMs: Long, work: () -> T): T = withCommandChannel(waitMs, null, work)

  /**
   * As above; with [handle], the slot is given back only when sshj detaches its channel (GhostexSshExecChannel.kt),
   * which can be after [work] returned: a close the computer has not answered keeps it.
   */
  internal fun <T> withCommandChannel(waitMs: Long, handle: GhostexExecHandle?, work: () -> T): T {
    if (!commandChannelSlots.tryAcquire(waitMs.coerceAtLeast(1), TimeUnit.MILLISECONDS)) {
      throw GhostexException(
        GhostexErrorCode.CHANNEL_FAILED,
        "The computer is still busy with other commands. Try again in a moment." + stuckSuffix()
      )
    }
    try {
      return work()
    } finally {
      releaseWhenDetached(handle) { commandChannelSlots.release() }
    }
  }

  /** Command channels whose work ended but whose close the computer has not answered (their slot is still held). */
  private val closingHandles = ConcurrentHashMap.newKeySet<GhostexExecHandle>()

  private fun releaseWhenDetached(handle: GhostexExecHandle?, release: () -> Unit) {
    if (handle == null) {
      release()
      return
    }
    closingHandles.add(handle)
    handle.releaseWhenDetached {
      closingHandles.remove(handle)
      release()
    }
  }

  class ChannelStats(
    val commandsRunning: Int,
    val commandsClosing: Int,
    val stuckCommandCloses: Int,
    val oldestStuckCloseMs: Long
  )

  /** What the phone's planned reset reads (`sshChannelStats`), the same shape as the iPhone's. */
  fun channelStats(now: Long = System.currentTimeMillis()): ChannelStats {
    val closing = closingHandles.filter { it.holdsSlot }
    val stuck = closing.filter { it.closeSentAt > 0 && now - it.closeSentAt >= STUCK_CLOSE_MS }
    val used = COMMAND_CHANNEL_SLOTS - commandChannelSlots.availablePermits() + (1 - probeChannelSlot.availablePermits())
    return ChannelStats(
      commandsRunning = (used - closing.size).coerceAtLeast(0),
      commandsClosing = closing.size,
      stuckCommandCloses = stuck.size,
      oldestStuckCloseMs = stuck.maxOfOrNull { now - it.closeSentAt } ?: 0L
    )
  }

  private fun stuckSuffix(): String {
    val stuck = channelStats().stuckCommandCloses
    return if (stuck > 0) " (stuck=$stuck)" else ""
  }

  /**
   * One round trip to the computer's SSH server: a request it must answer, also when it does not know it (OpenSSH
   * answers "failed", which is an answer). No channel, no slot. Returns the milliseconds.
   */
  fun measureRoundTrip(timeoutMs: Long): Long {
    val ssh = client?.takeIf { isConnected() } ?: throw notConnectedException(machineId)
    val startedAt = SystemClock.elapsedRealtime()
    try {
      (ssh.connection as ConnectionImpl).sendGlobalRequest(PING_REQUEST, true, ByteArray(0))
        .retrieve(timeoutMs.coerceAtLeast(1), TimeUnit.MILLISECONDS)
    } catch (error: ConnectionException) {
      if (!isConnected()) throw notConnectedException(machineId)
      if (GhostexDialSteps.outcomeOf(error) == GhostexDialSteps.TIMEOUT) {
        throw GhostexException(GhostexErrorCode.TIMEOUT, "The computer did not answer in ${timeoutMs}ms.", error)
      }
    }
    return (SystemClock.elapsedRealtime() - startedAt).also(linkWatch::noteRoundTrip)
  }

  /** `linkStats`. */
  fun linkStats(): Map<String, Any?> = mapOf(
    "rttMs" to linkWatch.rttMs,
    "silentMs" to SystemClock.uptimeMillis() - liveness.traffic.lastReadAt,
    "bytesIn" to liveness.bytesIn,
    "bytesOut" to liveness.bytesOut
  )

  /** The app came to the front or left it. */
  fun setInFront(front: Boolean) = linkWatch.setInFront(front)

  /** Asks the computer now whether the link still works (another network, the app came back). */
  fun checkLinkNow() = linkWatch.checkNow()

  /** Run [work] in the connection check's lane; a second check while one runs answers E_BUSY at once. */
  internal fun <T> withProbeChannel(handle: GhostexExecHandle?, work: () -> T): T {
    if (!probeChannelSlot.tryAcquire()) {
      throw GhostexException(GhostexErrorCode.BUSY, "A connection check is already running.")
    }
    try {
      return work()
    } finally {
      releaseWhenDetached(handle) { probeChannelSlot.release() }
    }
  }

  /**
   * Run [command] in its own non-interactive session channel, collecting stdout/stderr off
   * the channel while waiting so large outputs cannot stall the remote window.
   *
   * CDXC:PhoneMemory 2026-11-13 WHY: each stream keeps at most [MAX_EXEC_OUTPUT_BYTES]. A phone ran
   * out of its 256 MB heap while connected (#586), and the collected output had no limit at all, so
   * one runaway command could fill the heap on its own. Past the limit the channel is closed, so the
   * computer stops sending, and the command fails with a plain error instead of growing the buffer.
   */
  internal fun exec(
    command: String,
    timeoutMs: Long,
    input: String? = null,
    handle: GhostexExecHandle = GhostexExecHandle()
  ): ExecOutcome {
    val ssh = client ?: throw notConnectedException(machineId)
    val outputCut = AtomicBoolean(false)
    try {
      val session = openOwnedSession(ssh, handle)
      try {
        // Only while OPEN, and ordered before the deadline's close: a request after our CLOSE ends the connection.
        val request = handle.sendIfOpen { session.sendExecRequest(command) }
          ?: throw GhostexException(GhostexErrorCode.TIMEOUT, "The SSH operation timed out.")
        request.await(ssh.connection.timeoutMs.toLong(), TimeUnit.MILLISECONDS)
        val cmd: Session.Command = session
        val stopSending = {
          outputCut.set(true)
          try {
            cmd.close()
          } catch (ignored: Exception) {
            // Closing is best effort; the exec fails below either way.
          }
        }
        val stdout = StreamCollector(cmd.inputStream, stopSending)
        val stderr = StreamCollector(cmd.errorStream, stopSending)
        if (input != null) {
          cmd.outputStream.use { it.write(input.toByteArray(Charsets.UTF_8)) }
        }
        // A join timeout carries java.util.concurrent.TimeoutException in its cause chain,
        // which mapSshError turns into E_TIMEOUT; other join failures stay channel errors.
        cmd.join(timeoutMs, TimeUnit.MILLISECONDS)
        stdout.await(STREAM_DRAIN_TIMEOUT_MS)
        stderr.await(STREAM_DRAIN_TIMEOUT_MS)
        if (outputCut.get()) throw outputTooLarge()
        val exitStatus = cmd.exitStatus
          ?: throw GhostexException(
            GhostexErrorCode.TIMEOUT,
            "Command did not finish within ${timeoutMs}ms on $machineId."
          )
        return ExecOutcome(stdout.text(), stderr.text(), exitStatus)
      } finally {
        handle.markClosed()
        closeChannelQuietly(session, handle)
      }
    } catch (error: Exception) {
      // Closing the channel can fail the write or the wait first; the limit is the real reason.
      if (outputCut.get()) throw outputTooLarge()
      throw mapSshError(error, fallbackCode = GhostexErrorCode.CHANNEL_FAILED)
    }
  }

  /**
   * Builds the command's channel, hands it to [handle] and only then opens it (GhostexSshExecChannel.kt), so a
   * deadline that passes during the open has a channel to settle. Returns the open channel, or throws.
   */
  private fun openOwnedSession(ssh: SSHClient, handle: GhostexExecHandle): GhostexOwnedSessionChannel {
    val channel = GhostexOwnedSessionChannel(ssh.connection, ssh.remoteCharset, handle)
    handle.channel = channel
    handle.closeLater = { owned ->
      try {
        workExecutor.execute {
          handle.awaitSendDone()
          closeChannelQuietly(owned, handle)
        }
      } catch (ignored: RejectedExecutionException) {
        // The connection is closing; its channels go with it.
      }
    }
    // Bounded on its own: an open stuck writing its request never reaches sshj's timed wait.
    handle.openBound = GhostexSshTask.deadline(ssh.connection.timeoutMs + GhostexExecHandle.LATE_OPEN_GRACE_MS) {
      if (!handle.openIsSettled) {
        Log.w(LOG_TAG, "a channel open on $machineId never got an answer; ending the connection")
        abortTransport()
      }
    }
    try {
      channel.open()
    } catch (error: Exception) {
      if (causeIsOpenFailure(error) || !isConnected()) throw error
      // sshj stopped waiting, but the channel is still attached: a late answer is still taken (and closed) here, or by
      // the reader's hook when it comes after this wait; with none, the open's own bound ends the transport.
      handle.awaitLateOpen(GhostexExecHandle.LATE_OPEN_GRACE_MS)
      if (handle.stopWaitingForLateOpen()) closeChannelQuietly(channel, handle)
      throw GhostexException(GhostexErrorCode.TIMEOUT, "Opening a channel on the computer timed out.", error)
    }
    if (!handle.markOpen()) {
      // The caller's deadline passed while it opened: the command is never sent, the channel only closed.
      closeChannelQuietly(channel, handle)
      throw GhostexException(GhostexErrorCode.TIMEOUT, "The SSH operation timed out.")
    }
    return channel
  }

  private fun closeChannelQuietly(channel: GhostexOwnedSessionChannel, handle: GhostexExecHandle) {
    if (handle.closeSentAt == 0L) handle.closeSentAt = System.currentTimeMillis()
    try {
      channel.close()
    } catch (ignored: Exception) {
      // A close the computer does not answer stops waiting after sshj's timeout; its slot stays held until sshj
      // detaches the channel (GhostexSshExecChannel.kt).
    }
  }

  private fun causeIsOpenFailure(error: Throwable): Boolean {
    var current: Throwable? = error
    var hops = 0
    while (current != null && hops < 12) {
      if (current is net.schmizz.sshj.connection.channel.OpenFailException) return true
      current = current.cause
      hops++
    }
    return false
  }

  private fun outputTooLarge(): GhostexException {
    Log.w(LOG_TAG, "exec output passed ${MAX_EXEC_OUTPUT_BYTES / (1024 * 1024)} MB on $machineId; channel closed")
    return GhostexException(
      GhostexErrorCode.CHANNEL_FAILED,
      "The command's answer passed ${MAX_EXEC_OUTPUT_BYTES / (1024 * 1024)} MB, more than the phone keeps, so it was stopped."
    )
  }

  /**
   * Upload with 0600 permissions. Darwin uses a streamed exec channel, matching the iOS
   * transport; other hosts use SFTP. Accepts `file://` URIs and plain paths.
   */
  fun upload(localPath: String, remotePath: String) {
    val ssh = client ?: throw notConnectedException(machineId)
    val localFile = resolveLocalFile(localPath)
    if (!localFile.isFile) {
      throw GhostexException(GhostexErrorCode.SFTP_FAILED, "Local file not found: $localPath")
    }
    try {
      val viaExec = prefersExecUpload()
      // CDXC:RemoteMachines 2026-11-14 WHY: an upload's channel is a session like a command's, so its slot is held
      // until sshj detaches the channel, not until the upload returns: an upload whose close the computer did not
      // answer gave its slot back while the session was still open on the computer, and the slots no longer kept
      // terminals + commands + uploads + the check within MaxSessions (the iPhone counts uploads the same way).
      val handle = GhostexExecHandle()
      withCommandChannel(DEFAULT_EXEC_TIMEOUT_MS, handle) {
        if (viaExec) uploadViaExec(ssh, localFile, remotePath, handle)
        else uploadViaSftp(ssh, localFile, remotePath, handle)
      }
    } catch (error: Exception) {
      if (error is GhostexException) throw error
      throw mapSshError(error, fallbackCode = GhostexErrorCode.SFTP_FAILED)
    }
  }

  /** Cache the remote platform after the first upload; session identity does not change. */
  private fun prefersExecUpload(): Boolean {
    execUploadPreferred?.let { return it }
    val handle = GhostexExecHandle()
    val outcome = withCommandChannel(DEFAULT_EXEC_TIMEOUT_MS, handle) {
      exec("uname -s", REMOTE_PLATFORM_DETECTION_TIMEOUT_MS, handle = handle)
    }
    val preferred = outcome.exitCode == 0 && outcome.stdout.trim() == "Darwin"
    execUploadPreferred = preferred
    return preferred
  }

  /**
   * Stream bytes over an exec channel on Darwin. The remote shell verifies the exact byte
   * count before keeping the file, so a broken channel cannot leave a truncated attachment.
   */
  private fun uploadViaExec(ssh: SSHClient, localFile: File, remotePath: String, handle: GhostexExecHandle) {
    if (remotePath.isEmpty()) {
      throw GhostexException(GhostexErrorCode.SFTP_FAILED, "Upload path is empty.")
    }
    val quotedPath = shellQuote(remotePath)
    val expectedBytes = localFile.length()
    val command = listOf(
      "upload_path=$quotedPath",
      "cleanup() { rm -f \"\$upload_path\"; }",
      "trap cleanup EXIT HUP INT TERM",
      "cat > \"\$upload_path\" || exit 1",
      "actual_bytes=\$(wc -c < \"\$upload_path\" | tr -d '[:space:]')",
      "[ \"\$actual_bytes\" = \"$expectedBytes\" ] || exit 1",
      "chmod 600 \"\$upload_path\" || exit 1",
      "trap - EXIT HUP INT TERM"
    ).joinToString("\n")

    val session = openOwnedSession(ssh, handle)
    try {
      val request = handle.sendIfOpen { session.sendExecRequest(command) }
        ?: throw GhostexException(GhostexErrorCode.TIMEOUT, "The SSH operation timed out.")
      request.await(ssh.connection.timeoutMs.toLong(), TimeUnit.MILLISECONDS)
      val cmd: Session.Command = session
      val stdout = StreamCollector(cmd.inputStream)
      val stderr = StreamCollector(cmd.errorStream)
      localFile.inputStream().use { input ->
        cmd.outputStream.use { output -> input.copyTo(output) }
      }
      cmd.join(UPLOAD_TIMEOUT_MS, TimeUnit.MILLISECONDS)
      stdout.await(STREAM_DRAIN_TIMEOUT_MS)
      stderr.await(STREAM_DRAIN_TIMEOUT_MS)
      val exitStatus = cmd.exitStatus
        ?: throw GhostexException(
          GhostexErrorCode.TIMEOUT,
          "Upload did not finish within ${UPLOAD_TIMEOUT_MS}ms on $machineId."
        )
      if (exitStatus != 0) {
        val detail = stderr.text().trim().takeIf { it.isNotEmpty() }
          ?: stdout.text().trim().takeIf { it.isNotEmpty() }
          ?: "Remote upload command exited with status $exitStatus."
        throw GhostexException(GhostexErrorCode.SFTP_FAILED, detail)
      }
    } finally {
      handle.markClosed()
      closeChannelQuietly(session, handle)
    }
  }

  /** SFTP upload for non-Darwin hosts; remove the reserved path if any phase fails. */
  private fun uploadViaSftp(ssh: SSHClient, localFile: File, remotePath: String, handle: GhostexExecHandle) {
    // The subsystem runs on a channel of ours, so its close and detachment reach [handle] like a command's.
    var channel: GhostexOwnedSessionChannel? = null
    val sftp = try {
      val factory = object : SessionFactory {
        override fun startSession(): Session = openOwnedSession(ssh, handle).also { channel = it }
        override fun getRemoteSocketAddress(): InetSocketAddress? = ssh.remoteSocketAddress
      }
      SFTPClient(SFTPEngine(factory).init())
    } catch (error: Exception) {
      channel?.let { closeChannelQuietly(it, handle) }
      throw error
    }
    try {
      try {
        makeRemoteDirectories(sftp, remoteDirectory(remotePath))
        sftp.put(FileSystemFile(localFile), remotePath)
        sftp.chmod(remotePath, OWNER_READ_WRITE_PERMISSIONS)
      } catch (error: Exception) {
        try {
          sftp.rm(remotePath)
        } catch (ignored: Exception) {
          // Preserve the transfer error; cleanup can also fail when the channel is gone.
        }
        throw error
      }
    } finally {
      handle.markClosed()
      channel?.let { closeChannelQuietly(it, handle) }
      try {
        sftp.close()
      } catch (ignored: Exception) {
        // The channel's own close above already went out; this only stops the SFTP reader.
      }
    }
  }

  /** Open a PTY-backed shell channel on this client for an interactive terminal. */
  fun openShellChannel(
    termType: String,
    columns: Int,
    rows: Int,
    cellWidthPixels: Int,
    cellHeightPixels: Int,
    command: String? = null
  ): ShellChannel {
    val ssh = client ?: throw notConnectedException(machineId)
    val session = try {
      ssh.startSession()
    } catch (error: Exception) {
      throw mapSshError(error, fallbackCode = GhostexErrorCode.CHANNEL_FAILED)
    }
    try {
      session.allocatePTY(termType, columns, rows, cellWidthPixels, cellHeightPixels, emptyMap<PTYMode, Int>())
      // SSHJ's SessionChannel implements both Command and Shell, including PTY resize.
      // Execute prepared commands directly: injecting `exec ...` into a login shell
      // breaks Windows cmd/PowerShell and can race interactive startup prompts.
      val shell = if (command.isNullOrEmpty()) session.startShell()
        else session.exec(command) as Session.Shell
      return ShellChannel(session, shell)
    } catch (error: Exception) {
      try {
        session.close()
      } catch (ignored: Exception) {
        // The PTY/shell error above is the useful failure.
      }
      throw mapSshError(error, fallbackCode = GhostexErrorCode.CHANNEL_FAILED)
    }
  }

  // region local port forwarding

  /**
   * Start (or reuse) the loopback forward for `[remoteHost]:[remotePort]` on the machine and
   * return the port it listens on here. One probe channel is opened and closed first so a
   * port nothing is bound to, and an sshd that refuses forwarding, fail here instead of
   * leaving the app with a listener that can never carry a byte. A live forward for the same
   * port that dials another host is replaced.
   *
   * CDXC:Mobile 2026-10-09 WHY: the target host is the caller's. gxserver binds `127.0.0.1` only, and Windows OpenSSH resolves `localhost` to `::1` first, reports the refused connect as connected, and never tries `127.0.0.1`: every request the phone sent through a `localhost` forward to a Windows computer's gxserver ended empty after about 2 seconds, while the probe still passed. The chat link names `127.0.0.1` (the desktop's tunnels already do); Web Preview keeps `localhost` so a dev server bound only to `::1` is still reached.
   */
  fun startPortForward(remotePort: Int, remoteHost: String = GhostexPortForward.DEFAULT_REMOTE_HOST): Int {
    if (remotePort !in MIN_TCP_PORT..MAX_TCP_PORT) {
      throw GhostexException(
        GhostexErrorCode.CHANNEL_FAILED,
        "Port $remotePort is outside the valid TCP port range."
      )
    }
    val ssh = client?.takeIf { isConnected() } ?: throw notConnectedException(machineId)
    portForwards[remotePort]?.takeIf { it.remoteHost == remoteHost }?.let { return it.localPort }
    Log.i(LOG_TAG, "startPortForward $machineId remote=$remoteHost:$remotePort")
    // Outside the lock: a computer that does not answer must not hold up a connection that takes over (takeOver).
    val early = earlyChannels.remove(forwardKey(remoteHost, remotePort)).orEmpty()
    val further = early.drop(1)
    val channel = try {
      openForwardChannel(ssh, remoteHost, remotePort, early.firstOrNull())
    } catch (error: Exception) {
      further.forEach { closeLater(it::get) }
      throw error
    }
    try {
      synchronized(portForwardLock) {
        if (forwardsMoved) throw notConnectedException(machineId)
        val existing = portForwards[remotePort]
        if (existing != null) {
          if (existing.remoteHost == remoteHost) {
            closeLater { channel }
            further.forEach { closeLater(it::get) }
            return existing.localPort
          }
          portForwards.remove(remotePort)
          existing.close()
        }
        val forward = try {
          GhostexPortForward(machineId, remotePort, remoteHost, channel, further) { client }
        } catch (error: Exception) {
          throw GhostexException(
            GhostexErrorCode.CHANNEL_FAILED,
            "Could not open a local listener for port $remotePort: " +
              (error.message ?: error.javaClass.simpleName),
            error
          )
        }
        forward.start()
        portForwards[remotePort] = forward
        return forward.localPort
      }
    } catch (error: Exception) {
      closeLater { channel }
      further.forEach { closeLater(it::get) }
      throw error
    }
  }

  /**
   * Puts this side dial in use as [id]'s connection. The forwards of [previous] go on here with their phone ports, so a
   * page or socket address made from one stays right; connections through them reconnect to it. With [keepAs], [previous]
   * goes on under that id with everything open on it, those connections included, and only new ones come here.
   */
  fun takeOver(id: String, previous: GhostexSshConnection?, keepAs: String? = null) {
    val moved = previous?.releaseForwards().orEmpty()
    if (keepAs != null) previous?.machineId = keepAs
    synchronized(portForwardLock) {
      machineId = id
      isSideDial = false
      for (forward in moved) {
        forward.moveTo(keepOpen = keepAs != null) { client }
        val own = portForwards[forward.remotePort]
        // [previous]'s main ones come first and stay the ones given out: a page keeps its address however often this happens.
        if (own == null || own !in moved && own.remoteHost == forward.remoteHost) {
          portForwards[forward.remotePort] = forward
          // The dial's own listener for the port may carry a connection already, opened before the switch.
          own?.let(furtherForwards::add)
        } else {
          furtherForwards.add(forward)
        }
      }
    }
  }

  private fun releaseForwards(): List<GhostexPortForward> = synchronized(portForwardLock) {
    forwardsMoved = true
    val (used, idle) = furtherForwards.partition { it.inUse }
    val all = ArrayList(portForwards.values) + used
    portForwards.clear()
    furtherForwards.clear()
    for (forward in idle) forward.close()
    all
  }

  /**
   * Close the forward for [remotePort], including its in-flight channels. No-op when absent.
   *
   * Takes the same lock as [startPortForward]: a stop that overlaps a start for
   * the same port has to see the listener the start is about to publish, or the
   * start would insert it straight after the removal and leave it bound forever.
   */
  fun stopPortForward(remotePort: Int) {
    synchronized(portForwardLock) {
      portForwards.remove(remotePort)?.close()
      furtherForwards.removeAll { forward ->
        (forward.remotePort == remotePort).also { if (it) forward.close() }
      }
    }
  }

  /** Live forwards as (remotePort, localPort) pairs. */
  fun listPortForwards(): List<Pair<Int, Int>> =
    portForwards.values.map { it.remotePort to it.localPort }.sortedBy { it.first }

  /**
   * A forward is only reachable while the transport that carries its channels is
   * alive, and the transport can die on its own — a keep-alive that goes
   * unanswered, or the OS tearing TCP down while the app is suspended — without
   * anyone calling [closeQuietly]. Without this, [listPortForwards] would keep
   * naming loopback listeners whose every accepted socket is dropped, which is
   * exactly what its contract says it never reports.
   */
  private fun installPortForwardTeardownOnTransportDeath(ssh: SSHClient) {
    ssh.transport.disconnectListener = DisconnectListener { reason, message ->
      dead = true
      Log.i(LOG_TAG, "transport for $machineId went down ($reason): ${message.orEmpty()}")
      // Whoever is stuck in writing to it ends, and sshj can say its goodbye.
      abortTransport()
      /*
       * Never inline: sshj holds the lock of its connection here, mostly on its reader thread. The module's lock may be
       * held by somebody who waits for just that (a connection that takes over closes channels of this one), and then
       * both waited for each other. So it is with the port-forward lock, which an in-flight start holds while it waits
       * for a channel-open reply that only this thread can deliver.
       */
      try {
        workExecutor.execute { onTransportDeath(this, message ?: "The SSH connection was lost.") }
        workExecutor.execute { closeAllPortForwards() }
      } catch (ignored: RejectedExecutionException) {
        // The executor is only shut down by closeQuietly, which closes them itself.
      }
    }
  }

  /** Same lock as [stopPortForward], for the same reason. */
  private fun closeAllPortForwards() {
    synchronized(portForwardLock) {
      val forwards = ArrayList(portForwards.values) + furtherForwards
      portForwards.clear()
      furtherForwards.clear()
      for (forward in forwards) forward.close()
    }
  }

  /**
   * Opens one direct-tcpip channel to the remote's `[remoteHost]:[remotePort]`: it turns the
   * SSH_MSG_CHANNEL_OPEN_FAILURE reason into a specific error before the caller believes the
   * forward works, and then carries the forward's first connection. One opened together with
   * the sign-in is taken when there is one.
   */
  private fun openForwardChannel(ssh: SSHClient, remoteHost: String, remotePort: Int, early: Future<DirectConnection>?): DirectConnection {
    try {
      if (early != null) {
        try {
          early.get().takeIf { it.isOpen && !it.isEOF }?.let { return it }
        } catch (error: ExecutionException) {
          throw error.cause ?: error
        }
      }
      return ssh.newDirectConnection(remoteHost, remotePort)
    } catch (error: Exception) {
      Log.w(
        LOG_TAG,
        "startPortForward $machineId remotePort=$remotePort probe failed: " +
          (error.message ?: error.javaClass.simpleName)
      )
      throw mapPortForwardOpenError(error, remotePort)
    }
  }

  /** Asks for the channels of `SshConfig.openForwards` right behind the sign-in; their answers come with its own. */
  private fun openEarlyChannels(ssh: SSHClient) {
    for (target in config.openForwards) {
      if (target.port !in MIN_TCP_PORT..MAX_TCP_PORT) continue
      val key = forwardKey(target.host.ifBlank { GhostexPortForward.DEFAULT_REMOTE_HOST }, target.port)
      if (earlyChannels.containsKey(key)) continue
      val opening = List(target.channels.coerceIn(1, MAX_EARLY_CHANNELS)) { index ->
        CompletableFuture.supplyAsync({
          val open = {
            ssh.newDirectConnection(target.host.ifBlank { GhostexPortForward.DEFAULT_REMOTE_HOST }, target.port)
          }
          // They leave together and are answered together: one stands for all in the report.
          if (index == 0) dialSteps.run("forward.open", open) else open()
        }, workExecutor)
      }
      earlyChannels[key] = opening
      // Nobody asked for the forward after all.
      GhostexSshTask.deadline(EARLY_CHANNEL_MS) {
        if (earlyChannels.remove(key, opening)) opening.forEach { closeLater(it::get) }
      }
    }
  }

  private fun forwardKey(host: String, port: Int) = "$host:$port"

  /** sshj waits for the computer's answer to a close, so never on a caller's thread. */
  private fun closeLater(channel: () -> DirectConnection) {
    try {
      workExecutor.execute { runCatching { channel().close() } }
    } catch (_: RejectedExecutionException) {
      // The connection is closing, and its channels with it.
    }
  }

  // endregion

  private fun makeRemoteDirectories(sftp: net.schmizz.sshj.sftp.SFTPClient, remoteDirectory: String) {
    if (remoteDirectory.isEmpty() || remoteDirectory == "." || remoteDirectory == "/") return
    val current = StringBuilder(if (remoteDirectory.startsWith("/")) "/" else "")
    for (part in remoteDirectory.split("/")) {
      if (part.isEmpty()) continue
      if (current.length > 1) current.append('/')
      current.append(part)
      try {
        sftp.mkdir(current.toString())
      } catch (ignored: Exception) {
        // Existing remote directories are expected on repeated file uploads.
      }
    }
  }

  /**
   * Reads [stream] on its own thread, keeping at most [MAX_EXEC_OUTPUT_BYTES]. Past that it calls
   * [onOverflow] once and stops reading when one is given (exec closes the channel); without one it
   * keeps reading and drops the rest, so the remote is never stalled.
   */
  private class StreamCollector(stream: InputStream?, private val onOverflow: (() -> Unit)? = null) {
    private val output = java.io.ByteArrayOutputStream()
    private val done = CountDownLatch(1)
    private var kept = 0L

    init {
      if (stream == null) {
        done.countDown()
      } else {
        Thread {
          try {
            val buffer = ByteArray(8192)
            while (true) {
              val count = stream.read(buffer)
              if (count == -1) break
              val room = (MAX_EXEC_OUTPUT_BYTES - kept).coerceAtLeast(0L).toInt()
              if (count > room) {
                if (room > 0) synchronized(output) { output.write(buffer, 0, room) }
                kept = MAX_EXEC_OUTPUT_BYTES
                val stop = onOverflow ?: continue
                stop()
                break
              }
              synchronized(output) { output.write(buffer, 0, count) }
              kept += count
            }
          } catch (ignored: Exception) {
            // Channel teardown interrupts the read; keep whatever was collected.
          } finally {
            done.countDown()
          }
        }.apply {
          name = "GhostexExecStream"
          isDaemon = true
          start()
        }
      }
    }

    fun await(timeoutMs: Long) {
      try {
        done.await(timeoutMs, TimeUnit.MILLISECONDS)
      } catch (ignored: InterruptedException) {
        Thread.currentThread().interrupt()
      }
    }

    fun text(): String = synchronized(output) { output.toString("UTF-8") }
  }

  companion object {
    /** Connection diagnostics land in logcat under this tag, next to "GhostexTerminal". */
    private const val LOG_TAG = "GhostexSsh"
    const val CONNECT_TIMEOUT_MS = 8_000
    private const val MIN_ASK_AGAIN_MS = 200
    const val DEFAULT_EXEC_TIMEOUT_MS = 20_000L
    private const val REMOTE_PLATFORM_DETECTION_TIMEOUT_MS = 5_000L
    private const val UPLOAD_TIMEOUT_MS = 120_000L
    private const val MIN_KEEP_ALIVE_INTERVAL_SECONDS = 10
    private const val MAX_KEEP_ALIVE_INTERVAL_SECONDS = 120
    /** Unanswered keep-alives before sshj ends the transport (sshj's default is five). */
    private const val KEEP_ALIVE_MAX_UNANSWERED = 2
    private const val STREAM_DRAIN_TIMEOUT_MS = 2_000L

    /**
     * The most a command's stdout (or stderr) may hand the phone. Above the largest answer the app
     * asks for: a 32 MB transcript read as base64 is about 43 MB (TRANSCRIPT_CARRY_MAX_BYTES in
     * src/chat/native/sessionShell.ts); far below the 256 MB a phone gives the app.
     */
    private const val MAX_EXEC_OUTPUT_BYTES = 48L * 1024 * 1024
    private const val OWNER_READ_WRITE_PERMISSIONS = 0b110_000_000 // 0600

    /**
     * OpenSSH's default `MaxSessions` (10) less the seven warm terminals `MAX_WARM_SESSIONS` allows, less the
     * connection check's own lane (`probeChannelSlot`).
     */
    private const val COMMAND_CHANNEL_SLOTS = 2

    /** A command close the computer has not answered this long after ours went out is stuck (`channelStats`). */
    private const val STUCK_CLOSE_MS = 30_000L

    /** tailcat forwards listen on loopback only; the tunnel itself carries the traffic. */
    private const val TAILCAT_LOOPBACK_HOST = "127.0.0.1"

    /** What the phone asks to measure a round trip; every SSH server answers a request it does not know. */
    private const val PING_REQUEST = "keepalive@openssh.com"
    private const val PING_TIMEOUT_MS = 30_000L

    /** How long a channel opened with the sign-in waits for its `startPortForward`. */
    private const val EARLY_CHANNEL_MS = 10_000L

    /** Channels one `openForwards` entry may ask for, whatever the number says. */
    private const val MAX_EARLY_CHANNELS = 4

    private const val MIN_TCP_PORT = 1
    private const val MAX_TCP_PORT = 65_535

    private fun remoteDirectory(remotePath: String): String {
      val slashIndex = remotePath.lastIndexOf('/')
      return if (slashIndex <= 0) "." else remotePath.substring(0, slashIndex)
    }

    private fun resolveLocalFile(localPath: String): File {
      if (localPath.startsWith("file:")) {
        val path = Uri.parse(localPath).path
        if (path != null) return File(path)
      }
      return File(localPath)
    }

    /** POSIX single-quote escaping for the Darwin exec-upload path. */
    private fun shellQuote(value: String): String =
      "'" + value.replace("'", "'\"'\"'") + "'"

    /** Loads the code every dial needs before it can greet the computer. No key, no file, no network. */
    fun load() {
      ensureBundledBouncyCastleProvider()
      val config = createSshConfig()
      SSHClient(config)
      config.fileKeyProviderFactories.forEach { it.create() }
    }

    /**
     * Ported from the fork's GhostexSshTransport: replace Android's stale platform "BC"
     * provider with the bundled BouncyCastle so SSHJ can build Ed25519/EC primitives.
     */
    @JvmStatic
    @Synchronized
    fun ensureBundledBouncyCastleProvider() {
      val providerName = BouncyCastleProvider.PROVIDER_NAME
      val provider: Provider? = Security.getProvider(providerName)
      if (provider !is BouncyCastleProvider) {
        if (provider != null) Security.removeProvider(providerName)
        Security.insertProviderAt(BouncyCastleProvider(), 1)
      }
      SecurityUtils.setSecurityProvider(providerName)
      validateBundledBouncyCastleProvider()
    }

    private fun validateBundledBouncyCastleProvider() {
      try {
        val provider = Security.getProvider(BouncyCastleProvider.PROVIDER_NAME)
        check(provider is BouncyCastleProvider) { "Bundled BouncyCastle provider is not installed." }
        check(SecurityUtils.getKeyFactory("Ed25519").provider is BouncyCastleProvider) {
          "SSHJ Ed25519 KeyFactory did not resolve to bundled BouncyCastle."
        }
        check(KeyFactory.getInstance("EC", BouncyCastleProvider.PROVIDER_NAME).provider is BouncyCastleProvider) {
          "SSHJ EC KeyFactory did not resolve to bundled BouncyCastle."
        }
      } catch (error: Exception) {
        throw IllegalStateException("Ghostex Android SSH crypto provider is unavailable.", error)
      }
    }

    /**
     * Ported from the fork: AndroidConfig without curve25519 KEX factories, which fail on
     * Android's provider stack, plus keep-alives for the persistent client.
     *
     * CDXC:RemoteMachines 2026-12-30 WHY:
     * Without curve25519, sshj's first choice was a Diffie-Hellman group exchange: one round trip more than any other,
     * and up to half a second of arithmetic with a 4096-bit or larger group on a phone. The NIST curves come first now,
     * in OpenSSH's own order; the exchanges of before stay behind them for a computer that allows no curve.
     */
    fun createSshConfig(): Config {
      val config = AndroidConfig()
      config.keyExchangeFactories = config.keyExchangeFactories
        .filterNot { isUnsupportedAndroidKeyExchange(it.name) }
        .sortedBy { factory -> KEY_EXCHANGES_FIRST.indexOf(factory.name).let { if (it < 0) KEY_EXCHANGES_FIRST.size else it } }
      config.keepAliveProvider = KeepAliveProvider.KEEP_ALIVE
      return config
    }

    private val KEY_EXCHANGES_FIRST = listOf("ecdh-sha2-nistp256", "ecdh-sha2-nistp384", "ecdh-sha2-nistp521")

    private fun isUnsupportedAndroidKeyExchange(name: String?): Boolean =
      name != null && name.lowercase(Locale.ROOT).contains("curve25519")
  }
}
