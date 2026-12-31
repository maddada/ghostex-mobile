package expo.modules.ghostexnative

import java.io.IOException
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
 */
internal class GhostexTcpDial(
  private val newSocket: () -> Socket,
  private val lookup: (String) -> List<InetAddress> = { InetAddress.getAllByName(it).toList() }
) {
  private sealed interface Event
  private class Found(val addresses: List<InetAddress>) : Event
  private class Connected(val socket: Socket) : Event
  private class Failed(val error: IOException) : Event
  private object Cancelled : Event

  private val events = LinkedBlockingQueue<Event>()
  private val sockets = ArrayList<Socket>()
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
      // Each address once, then each once more: only a try whose first packet got lost is still open by then.
      val tries = ArrayDeque(addresses.map { it to STAGGER_MS } + addresses.map { it to RETRY_MS })
      var running = 0
      var nextTryAt = now()
      var failure: IOException? = null
      var answered = false
      while (true) {
        while (tries.isNotEmpty() && (running == 0 || now() >= nextTryAt)) {
          // An address that refused is not asked again; one that only stays silent is.
          if (answered && tries.size <= addresses.size) {
            tries.clear()
            break
          }
          val address = tries.removeFirst().first
          nextTryAt = now() + (tries.firstOrNull()?.second ?: RETRY_MS)
          running++
          start(address, port, (deadline - now()).coerceAtLeast(1).toInt())
        }
        if (running == 0) throw failure ?: timedOut(host)
        val until = if (tries.isEmpty()) deadline else minOf(deadline, nextTryAt)
        when (val event = next(until)) {
          is Connected -> return event.socket.also { keep(it) }
          is Failed -> {
            running--
            answered = true
            if (failure == null || failure is SocketTimeoutException) failure = event.error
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

  private fun start(address: InetAddress, port: Int, timeoutMs: Int) {
    val socket = newSocket()
    synchronized(sockets) {
      if (over) return
      sockets.add(socket)
    }
    background("GhostexTcpDial") {
      events.add(
        try {
          socket.connect(InetSocketAddress(address, port), timeoutMs)
          Connected(socket)
        } catch (error: IOException) {
          Failed(error)
        }
      )
    }
  }

  private fun next(until: Long): Event? = events.poll((until - now()).coerceAtLeast(0), TimeUnit.MILLISECONDS)

  private fun keep(socket: Socket) {
    synchronized(sockets) {
      if (over) throw cancelled()
      sockets.remove(socket)
    }
  }

  /** Ends the tries that lost. */
  private fun close() {
    val left = synchronized(sockets) {
      over = true
      ArrayList(sockets).also { sockets.clear() }
    }
    for (socket in left) {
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

    private fun now() = System.nanoTime() / 1_000_000

    private fun timedOut(host: String) = SocketTimeoutException("failed to connect to $host: timeout")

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
