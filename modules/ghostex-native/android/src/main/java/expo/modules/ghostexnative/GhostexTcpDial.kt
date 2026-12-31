package expo.modules.ghostexnative

import java.io.IOException
import java.net.ConnectException
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * Opens the TCP connection of one dial: every address of the host, a moment apart, and the first that answers wins.
 *
 * CDXC:RemoteMachines 2026-12-30 WHY:
 * `Socket.connect` takes a name's first address only, so a computer whose name also has an IPv6 address the phone cannot
 * reach cost the whole 8 s and then failed, although its IPv4 address answers. A first packet that gets lost costs a
 * second before the system sends it again, so an address that has not answered after [RETRY_MS] is asked once more
 * beside the first try. [cancel] ends the dial at once in every phase, the name lookup included, which Java itself
 * cannot interrupt.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * After a change of network everything sent to the computer is lost until Tailscale has followed, a second or two later,
 * and the system repeats a lost first packet only after 1, 3 and 7 s. With [askAgainMs] an address that stays silent is
 * asked again that often for [ASK_AGAIN_FOR_MS], with at most [maxOpen] tries open. The first at each address always
 * stays, as on a slow link its answer may be on the way; the oldest of the others makes room.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * A try has to stay open for as long as its answer takes, a second and more on a mobile network, so a shorter gap needs
 * more of them. How often the computer is asked in all is for [GhostexTries] to say.
 */
internal class GhostexTcpDial(
  private val newSocket: () -> Socket,
  private val lookup: (String) -> List<InetAddress> = { InetAddress.getAllByName(it).toList() },
  private val askAgainMs: Long = 0,
  private val triesAt: (InetAddress, Int) -> GhostexTries = GhostexTries::at
) {
  private sealed interface Event
  private class Found(val addresses: List<InetAddress>) : Event
  private class Connected(val socket: Socket) : Event
  private class Failed(val error: IOException, val socket: Socket? = null) : Event
  private object Cancelled : Event

  private class Try(val address: InetAddress, val again: Boolean, val tries: GhostexTries)

  /** So many that each try stays open for [ANSWER_MS], within the limits. */
  private val maxOpen =
    if (askAgainMs <= 0) LEAST_OPEN else (1 + (ANSWER_MS + askAgainMs - 1) / askAgainMs).toInt().coerceIn(LEAST_OPEN, GhostexTries.MOST_OPEN)
  private val events = LinkedBlockingQueue<Event>()
  /** The tries this dial has not ended itself, the oldest first. */
  private val sockets = LinkedHashMap<Socket, Try>()
  private var over = false

  fun connect(host: String, port: Int, timeoutMs: Int): Socket {
    val deadline = now() + timeoutMs
    try {
      background("GhostexTcpLookup") {
        events.add(
          try {
            Found(inOrder(lookup(host)))
          } catch (error: IOException) {
            Failed(error)
          }
        )
      }
      val addresses = when (val first = next(deadline)) {
        is Found -> first.addresses
        is Failed -> throw first.error
        is Cancelled -> throw cancelled()
        is Connected, null -> throw timedOut(host)
      }
      if (addresses.isEmpty()) throw UnknownHostException(host)
      // Those that did not fail.
      val silent = ArrayList(addresses)
      val from = now()
      var asked = 0
      var running = 0
      var nextTryAt = from
      var failure: IOException? = null
      fun waitFor(address: InetAddress) =
        triesAt(address, port).waitMs(now(), askAgainMs, hasRoomToGive(address))
      // Each address once, then each once more: only a try whose first packet got lost is still open by then. An address
      // that refused is not asked again; one that only stays silent is, the one with the shortest wait first.
      fun nextAddress(): InetAddress? = when {
        asked < addresses.size -> addresses[asked]
        askAgainMs <= 0 -> if (failure == null) addresses.getOrNull(asked - addresses.size) else null
        silent.isEmpty() || now() - from >= ASK_AGAIN_FOR_MS -> null
        else -> silent.minByOrNull(::waitFor)
      }
      while (true) {
        while (running == 0 || now() >= nextTryAt) {
          // What a try has to say goes first: it may be the connection.
          if (askAgainMs > 0 && running > 0 && events.isNotEmpty()) break
          val address = nextAddress() ?: break
          val again = asked >= addresses.size
          val tries = triesAt(address, port)
          val wait = synchronized(tries) {
            val left = if (again && askAgainMs > 0) waitFor(address) else 0
            if (left <= 0) {
              if (again && askAgainMs > 0) makeRoom(address, tries)
              tries.begin(now())
            }
            left
          }
          if (wait > 0) {
            nextTryAt = now() + wait
            break
          }
          asked++
          nextTryAt = now() + if (asked < addresses.size) STAGGER_MS else if (askAgainMs > 0) askAgainMs else RETRY_MS
          running++
          start(Try(address, again, tries), port, (deadline - now()).coerceAtLeast(1).toInt())
        }
        if (running == 0 && nextAddress() == null) throw failure ?: timedOut(host)
        val until = if (nextAddress() == null) deadline else minOf(deadline, nextTryAt)
        when (val event = next(until)) {
          is Connected -> if (keep(event.socket)) return event.socket else running--
          is Failed -> {
            running--
            val failed = synchronized(sockets) { sockets[event.socket] }
            // Not one this dial ended itself.
            if (failed != null) {
              if (failure == null || failure is SocketTimeoutException) failure = event.error
              silent.remove(failed.address)
              // After the computer's own no, tries that got lost would only bring it once more, later.
              val refused = askAgainMs > 0 && event.error.isRefusal()
              end { it === failed || refused && it.address == failed.address }
            }
          }
          is Cancelled -> throw cancelled()
          is Found -> Unit
          null -> if (now() >= deadline) throw failure ?: timedOut(host)
        }
      }
    } finally {
      close()
    }
  }

  fun cancel() {
    events.add(Cancelled)
    close()
  }

  private fun start(one: Try, port: Int, timeoutMs: Int) {
    val socket = newSocket()
    val late = synchronized(sockets) {
      if (!over) sockets[socket] = one
      over
    }
    if (late) return one.tries.ended()
    background("GhostexTcpDial") {
      events.add(
        try {
          socket.connect(InetSocketAddress(one.address, port), timeoutMs)
          Connected(socket)
        } catch (error: IOException) {
          Failed(error, socket)
        }
      )
    }
  }

  private fun next(until: Long): Event? = events.poll((until - now()).coerceAtLeast(0), TimeUnit.MILLISECONDS)

  /** False when this dial ended the try just before it said that it is up. */
  private fun keep(socket: Socket): Boolean {
    val won = synchronized(sockets) {
      if (over) throw cancelled()
      sockets.remove(socket)
    }
    won?.tries?.ended()
    return won != null
  }

  private fun hasRoomToGive(address: InetAddress) =
    synchronized(sockets) { sockets.values.any { it.again && it.address == address } }

  private fun makeRoom(address: InetAddress, tries: GhostexTries) {
    val oldest = synchronized(sockets) {
      when {
        tries.full() -> sockets.values.firstOrNull { it.again && it.address == address }
        sockets.size >= maxOpen -> sockets.values.firstOrNull { it.again }
        else -> null
      }
    }
    if (oldest != null) end { it === oldest }
  }

  /** Ends the tries that lost. */
  private fun close() {
    synchronized(sockets) { over = true }
    end { true }
  }

  private fun end(which: (Try) -> Boolean) {
    val left = synchronized(sockets) {
      sockets.filterValues(which).onEach { sockets.remove(it.key) }
    }
    for ((socket, one) in left) {
      one.tries.ended()
      try {
        socket.close()
      } catch (_: IOException) {
        // It was only a try.
      }
    }
  }

  companion object {
    /** Between two addresses of one name (RFC 8305 names 250 ms). */
    private const val STAGGER_MS = 250L

    /** Before an address that stays silent is asked a second time; the system itself waits a second. */
    private const val RETRY_MS = 400L

    private const val ASK_AGAIN_FOR_MS = 5_000L
    private const val ANSWER_MS = 1_500L
    private const val LEAST_OPEN = 4

    private fun now() = System.nanoTime() / 1_000_000

    private fun timedOut(host: String) = SocketTimeoutException("failed to connect to $host: timeout")

    /** A missing route is a [ConnectException] too. */
    private fun IOException.isRefusal() = this is ConnectException && message?.contains("refused", ignoreCase = true) == true

    private fun cancelled() = GhostexException(GhostexErrorCode.CANCELLED, "The connection was called off.")

    /** The system's order, with the two address families taking turns. */
    internal fun inOrder(found: List<InetAddress>): List<InetAddress> {
      val first = found.firstOrNull() ?: return found
      val (same, other) = found.distinct().partition { (it is Inet6Address) == (first is Inet6Address) }
      return buildList {
        for (at in 0 until maxOf(same.size, other.size)) {
          same.getOrNull(at)?.let(::add)
          other.getOrNull(at)?.let(::add)
        }
      }
    }

    private fun background(name: String, work: () -> Unit) {
      Thread(work, name).apply {
        isDaemon = true
        start()
      }
    }
  }
}

/**
 * The tries at one computer (an address and a port), over all dials together.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * OpenSSH from 9.8 on refuses a phone for a quarter of a minute after about 15 connections that ended without a sign-in;
 * each one is forgiven after a second. Tries that lost can become such connections: all that are open, when the network
 * held them back and lets them arrive at once, and even those the phone had closed, where Tailscale runs without a
 * network device. The phone cannot tell, so what counts is how many it began in [WHILE_MS], not what became of them. The
 * first try of a dial always goes. After [MOST_QUICK] the gap grows, and what is open by then goes on asking, as the
 * system repeats its first packets. A computer that closed connections before the sign-in is never asked quickly again.
 */
internal class GhostexTries {
  private val begun = ArrayDeque<Long>()
  private var open = 0
  private var closedEarly = 0

  /** How long one more try has to wait, 0 or less for not at all. [replaces]: another of its dial makes room for it. */
  @Synchronized
  fun waitMs(now: Long, gapMs: Long, replaces: Boolean): Long {
    forget(now)
    if (begun.size >= MOST_BEGUN) return begun.first() + WHILE_MS - now
    val gap = if (begun.size < MOST_QUICK && closedEarly < 2) gapMs else maxOf(gapMs, SLOW_GAP_MS)
    val wait = (begun.lastOrNull() ?: (now - gap)) + gap - now
    return if (full() && !replaces) maxOf(wait, gap) else wait
  }

  @Synchronized
  fun full() = open >= MOST_OPEN

  @Synchronized
  fun begin(now: Long) {
    forget(now)
    begun.addLast(now)
    open++
  }

  @Synchronized
  fun ended() {
    open--
  }

  /** The computer closed a connection before the sign-in. */
  @Synchronized
  fun closedEarly() {
    closedEarly++
  }

  private fun forget(now: Long) {
    while (begun.isNotEmpty() && now - begun.first() >= WHILE_MS) begun.removeFirst()
  }

  companion object {
    const val MOST_OPEN = 8
    private const val MOST_QUICK = 9
    /** Leaves room for the first tries of three more dials. */
    private const val MOST_BEGUN = 12
    private const val WHILE_MS = 16_000L
    private const val SLOW_GAP_MS = 500L

    private val computers = HashMap<InetSocketAddress, GhostexTries>()

    fun at(address: InetAddress, port: Int): GhostexTries =
      synchronized(computers) { computers.getOrPut(InetSocketAddress(address, port)) { GhostexTries() } }
  }
}
