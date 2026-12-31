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
 * asked again that often for [ASK_AGAIN_FOR_MS], with at most [MAX_OPEN] tries open. The first at each address always
 * stays, as on a slow link its answer may be on the way; the oldest of the others makes room.
 * At 500 ms the third try fell on the moment the system repeats the first one's packet, 1 s after it, and brought
 * nothing. It leaves [LATER_MS] later now: Tailscale has often just followed then, and the next try came at 1.5 s.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * Several dials can go to one computer at once: two saved entries, the test of a connection, the one at the start of
 * the app. OpenSSH refuses a phone for a while after about 15 connections that ended without a sign-in, so at most
 * [MOST_AT_A_COMPUTER] tries are open there, over all dials, and a connection counts until its sign-in is over
 * ([leave]). A dial's first try takes the place of the oldest repeat the computer has not answered, whichever dial it
 * belongs to, and waits only when there is none.
 */
internal class GhostexTcpDial(
  private val newSocket: () -> Socket,
  private val lookup: (String) -> List<InetAddress> = { InetAddress.getAllByName(it).toList() },
  private val askAgainMs: Long = 0
) {
  private sealed interface Event
  private class Found(val addresses: List<InetAddress>) : Event
  private class Connected(val socket: Socket) : Event
  private class Failed(val error: IOException, val socket: Socket? = null) : Event
  private object Cancelled : Event

  private class Try(val dial: GhostexTcpDial, val at: InetSocketAddress, val again: Boolean) {
    /** Until the computer said anything, a no included. Only such a try makes room for another. */
    var silent = true
    var won = false
  }

  private val events = LinkedBlockingQueue<Event>()
  /** Guarded by [open]. */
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
      val later = if (askAgainMs * 2 == SYSTEM_REPEATS_AFTER_MS) LATER_MS else 0
      var failure: IOException? = null
      // Each address once, then each once more: only a try whose first packet got lost is still open by then. An address
      // that refused is not asked again; one that only stays silent is.
      fun nextAddress(): InetAddress? = when {
        asked < addresses.size -> addresses[asked]
        askAgainMs <= 0 -> if (failure == null) addresses.getOrNull(asked - addresses.size) else null
        silent.isEmpty() || now() - from >= ASK_AGAIN_FOR_MS -> null
        else -> silent[asked % silent.size]
      }
      while (true) {
        while (running == 0 || now() >= nextTryAt) {
          // What a try has to say goes first: it may be the connection.
          if (askAgainMs > 0 && running > 0 && events.isNotEmpty()) break
          val address = nextAddress() ?: break
          val again = asked >= addresses.size
          asked++
          nextTryAt = now() + when {
            asked < addresses.size -> STAGGER_MS
            askAgainMs <= 0 -> RETRY_MS
            asked == addresses.size + 1 -> askAgainMs + later
            asked == addresses.size + 2 -> askAgainMs - later
            else -> askAgainMs
          }
          if (!start(InetSocketAddress(address, port), again, (deadline - now()).coerceAtLeast(1).toInt())) {
            // A repeat is left out, a first try waits.
            if (!again) {
              asked--
              nextTryAt = now() + PLACE_AGAIN_MS
            }
            break
          }
          running++
        }
        if (running == 0 && nextAddress() == null) throw failure ?: timedOut(host)
        val until = if (nextAddress() == null) deadline else minOf(deadline, nextTryAt)
        when (val event = next(until)) {
          is Connected -> if (keep(event.socket)) return event.socket else running--
          is Failed -> {
            running--
            val failed = synchronized(open) { open[event.socket] }
            // Not one that was ended to make room.
            if (failed != null) {
              if (failure == null || failure is SocketTimeoutException) failure = event.error
              silent.remove(failed.at.address)
              // After the computer's own no, tries that got lost would only bring it once more, later.
              val refused = askAgainMs > 0 && event.error.isRefusal()
              end { it === failed || refused && it.at == failed.at }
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

  /** The connection this dial made is signed in, or closed: it needs no place at the computer any more. */
  fun leave() {
    synchronized(open) { open.values.removeAll { it.dial === this } }
  }

  fun cancel() {
    events.add(Cancelled)
    close()
  }

  /** False when the computer has no place for the try. */
  private fun start(at: InetSocketAddress, again: Boolean, timeoutMs: Int): Boolean {
    val socket = newSocket()
    val ended = synchronized(open) {
      if (over) return true
      val repeats = open.entries.filter { it.value.again && it.value.silent }
      val oldest = when {
        open.values.count { it.at == at } >= MOST_AT_A_COMPUTER ->
          repeats.firstOrNull { (_, one) -> one.at == at && (one.dial === this || !again) } ?: return false
        again && askAgainMs > 0 && open.values.count { it.dial === this } >= MAX_OPEN ->
          repeats.firstOrNull { it.value.dial === this }
        else -> null
      }?.key
      oldest?.let(open::remove)
      open[socket] = Try(this, at, again)
      oldest
    }
    ended?.let(::closeTry)
    background("GhostexTcpDial") {
      val said = try {
        socket.connect(at, timeoutMs)
        Connected(socket)
      } catch (error: IOException) {
        Failed(error, socket)
      }
      synchronized(open) { open[socket]?.silent = false }
      events.add(said)
    }
    return true
  }

  private fun next(until: Long): Event? = events.poll((until - now()).coerceAtLeast(0), TimeUnit.MILLISECONDS)

  /** False when the try was ended just before it said that it is up. */
  private fun keep(socket: Socket): Boolean = synchronized(open) {
    if (over) throw cancelled()
    open[socket]?.also { it.won = true } != null
  }

  /** Ends the tries that lost. */
  private fun close() {
    synchronized(open) { over = true }
    end { !it.won }
  }

  /** Ends this dial's own tries that are [which]. */
  private fun end(which: (Try) -> Boolean) {
    val left = synchronized(open) {
      open.filterValues { it.dial === this && which(it) }.keys.toList().onEach { open.remove(it) }
    }
    left.forEach(::closeTry)
  }

  companion object {
    /** Between two addresses of one name (RFC 8305 names 250 ms). */
    private const val STAGGER_MS = 250L

    /** Before an address that stays silent is asked a second time; the system itself waits a second. */
    private const val RETRY_MS = 400L

    /** When the system sends a first packet that got no answer once more. */
    private const val SYSTEM_REPEATS_AFTER_MS = 1_000L
    private const val LATER_MS = 200L

    private const val ASK_AGAIN_FOR_MS = 5_000L
    private const val MAX_OPEN = 4

    /** In [open] at one address and port. */
    private const val MOST_AT_A_COMPUTER = 8
    private const val PLACE_AGAIN_MS = 100L

    /** The open tries of all dials and their connections that are not signed in yet, the oldest first. */
    private val open = LinkedHashMap<Socket, Try>()

    private fun closeTry(socket: Socket) {
      try {
        socket.close()
      } catch (_: IOException) {
        // It was only a try.
      }
    }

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
