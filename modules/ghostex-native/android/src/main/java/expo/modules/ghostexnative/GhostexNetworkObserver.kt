package expo.modules.ghostexnative

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Handler
import android.os.Looper
import android.util.Log
import java.net.InetAddress

/**
 * The network the phone's own sockets run over, and when it changes.
 *
 * CDXC:RemoteMachines 2026-12-30 WHY:
 * This only told JavaScript, 750 ms after the last event, and only while JavaScript listened; the Easy Connect tunnels
 * were told nothing (CDXC:RemotePairing 2026-12-30 in repair.go). Android reports every network it knows, so mobile
 * data waking up beside Wi-Fi looked like a change too, which is what the wait was for. Now the network in use is
 * worked out from the events and only a real change is passed on, at once: another network, none, a VPN coming or
 * going, or an address the phone had on it that is gone (a socket bound to that address is dead).
 * With a VPN up (Tailscale), Android's default network is the VPN, so the network under it is the best of the others,
 * in Android's own order.
 */
internal class GhostexNetworkObserver(context: Context, private val onChanged: (State) -> Unit) {
  data class State(val kind: String, val vpn: Boolean) {
    val online: Boolean get() = kind != NONE
  }

  private class Known(var capabilities: NetworkCapabilities? = null, var addresses: Set<InetAddress> = emptySet())

  private val manager = context.getSystemService(ConnectivityManager::class.java)
  // One thread for every event, so [networks] needs no lock.
  private val handler = Handler(Looper.getMainLooper())
  private val networks = LinkedHashMap<Network, Known>()
  private var inUse: Network? = null
  private var addressesInUse: Set<InetAddress> = emptySet()
  private var started = false

  @Volatile
  var state = now()
    private set

  private val callback = object : ConnectivityManager.NetworkCallback() {
    override fun onAvailable(network: Network) {
      networks.getOrPut(network) { Known() }
    }

    override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
      networks.getOrPut(network) { Known() }.capabilities = capabilities
      update()
    }

    override fun onLinkPropertiesChanged(network: Network, properties: LinkProperties) {
      networks.getOrPut(network) { Known() }.addresses =
        properties.linkAddresses.map { it.address }.filterNot { it.isLinkLocalAddress }.toSet()
      update()
    }

    override fun onLost(network: Network) {
      networks.remove(network)
      update()
    }
  }

  init {
    val request = NetworkRequest.Builder()
      .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
      .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
      .build()
    manager.registerNetworkCallback(request, callback, handler)
    // The networks there are now come as events first; they are the start, not a change.
    handler.postDelayed({ started = true }, SETTLE_MS)
  }

  fun close() {
    manager.unregisterNetworkCallback(callback)
    handler.removeCallbacksAndMessages(null)
  }

  private fun update() {
    val best = networks.entries
      .filter { (_, known) -> known.capabilities?.isVpn() == false }
      .maxByOrNull { (_, known) -> rank(known.capabilities!!) }
    val vpn = networks.values.any { it.capabilities?.isVpn() == true }
    val next = State(best?.value?.capabilities?.kind() ?: if (vpn) OTHER else NONE, vpn)
    val addresses = best?.value?.addresses.orEmpty()
    val moved = best?.key != inUse
    // A network's addresses come just after the network itself: that is still the same change.
    val lostAddress = !moved && addresses.isNotEmpty() && !addresses.containsAll(addressesInUse)
    val changed = moved || next != state || lostAddress
    inUse = best?.key
    if (moved || addresses.isNotEmpty()) addressesInUse = addresses
    state = next
    if (!changed || !started) return
    Log.i(LOG_TAG, "network now ${next.kind}${if (next.vpn) " under a VPN" else ""}")
    onChanged(next)
  }

  /** Before the first event: what the system says when asked. */
  private fun now(): State {
    val capabilities = manager.activeNetwork?.let(manager::getNetworkCapabilities) ?: return State(NONE, false)
    return State(capabilities.kind(), capabilities.isVpn())
  }

  companion object {
    private const val LOG_TAG = "GhostexNetwork"
    private const val SETTLE_MS = 500L
    const val NONE = "none"
    private const val OTHER = "other"

    private fun NetworkCapabilities.isVpn() = hasTransport(NetworkCapabilities.TRANSPORT_VPN)

    /** A VPN also carries the transport of the network under it, so this answers for both. */
    private fun NetworkCapabilities.kind(): String = when {
      hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
      hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
      hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
      else -> OTHER
    }

    /** Android prefers a network that reaches the internet, then cable, Wi-Fi, mobile data. */
    private fun rank(capabilities: NetworkCapabilities): Int {
      val reaches = if (capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) 10 else 0
      return reaches + when (capabilities.kind()) {
        "ethernet" -> 3
        "wifi" -> 2
        "cellular" -> 1
        else -> 0
      }
    }
  }
}
