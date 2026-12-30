package expo.modules.ghostexnative

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Handler
import android.os.Looper

/** Route changes trigger a health check, including Tailscale VPN appearance/disappearance. */
internal class GhostexNetworkObserver(context: Context, onChanged: () -> Unit) {
  private val manager = context.getSystemService(ConnectivityManager::class.java)
  private val handler = Handler(Looper.getMainLooper())
  private val notify = Runnable { onChanged() }
  private val callback = object : ConnectivityManager.NetworkCallback() {
    override fun onAvailable(network: Network) = changed()
    override fun onLost(network: Network) = changed()
    private fun changed() {
      handler.removeCallbacks(notify)
      handler.postDelayed(notify, 750)
    }
  }

  init {
    val request = NetworkRequest.Builder()
      .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
      .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
      .build()
    manager.registerNetworkCallback(request, callback)
  }

  fun close() {
    manager.unregisterNetworkCallback(callback)
    handler.removeCallbacks(notify)
  }

  companion object {
    /** The network below a VPN where Android names it, and whether a VPN is up. */
    fun kind(context: Context): Map<String, Any> {
      val manager = context.getSystemService(ConnectivityManager::class.java)
      val active = manager.getNetworkCapabilities(manager.activeNetwork)
      val kind = when {
        active == null -> "none"
        active.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
        active.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
        active.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
        else -> "other"
      }
      return mapOf("kind" to kind, "vpn" to (active?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true))
    }
  }
}
