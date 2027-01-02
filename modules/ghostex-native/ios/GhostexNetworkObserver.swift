import Foundation
import Network

/// The network the phone's own sockets run over, and when it changes (Wi-Fi to cellular, another Wi-Fi, none, a VPN
/// coming or going). `onChange` is never called for the first reading. The iOS side of Android's
/// `GhostexNetworkObserver.kt`: the module tells the Easy Connect tunnels and the connections, then JS
/// (`src/app/lifecycle.ts`).
///
/// CDXC:RemoteMachines 2026-11-07 WHY: iOS sent no network change at all, so an iPhone that left Wi-Fi
/// kept a stalled Easy Connect tunnel until a request timed out, 10 to 25 s later (#490).
final class GhostexNetworkObserver {
    struct State {
        /// `NetworkKind.kind` in GhostexNative.types.ts.
        let kind: String
        let vpn: Bool

        var online: Bool { kind != "none" }
    }

    private let monitor = NWPathMonitor()
    private let queue = DispatchQueue(label: "dev.ghostex.network-observer")
    /// The last path's signature; touched on `queue` only.
    private var last: String?

    init(onChange: @escaping (State) -> Void) {
        monitor.pathUpdateHandler = { [weak self] path in
            guard let self else { return }
            let signature = Self.signature(path)
            let previous = self.last
            self.last = signature
            guard let previous, previous != signature else { return }
            onChange(Self.state(of: path))
        }
        monitor.start(queue: queue)
    }

    var state: State { Self.state(of: monitor.currentPath) }

    func close() {
        monitor.cancel()
    }

    /// What a change is told by: whether the path works, through which interfaces, and by which router, since
    /// another Wi-Fi network has the same interface.
    private static func signature(_ path: NWPath) -> String {
        guard path.status == .satisfied else { return "down" }
        let interfaces = path.availableInterfaces.map { "\($0.type):\($0.name)" }.joined(separator: ",")
        let gateways = path.gateways.map { "\($0)" }.sorted().joined(separator: ",")
        return "up|\(interfaces)|\(gateways)"
    }

    private static func state(of path: NWPath) -> State {
        guard path.status == .satisfied else { return State(kind: "none", vpn: false) }
        let tunnels = ["utun", "ipsec", "ppp", "tun", "tap"]
        let vpn = path.availableInterfaces.contains { interface in
            interface.type == .other && tunnels.contains { interface.name.hasPrefix($0) }
        }
        // Under a VPN the path names the VPN's interface first and the one below it after.
        for interface in path.availableInterfaces {
            switch interface.type {
            case .wifi: return State(kind: "wifi", vpn: vpn)
            case .cellular: return State(kind: "cellular", vpn: vpn)
            case .wiredEthernet: return State(kind: "ethernet", vpn: vpn)
            default: continue
            }
        }
        return State(kind: "other", vpn: vpn)
    }
}
