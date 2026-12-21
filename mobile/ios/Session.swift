import Foundation
import Security
import Network
import CryptoKit

typealias Message = [String: Any]

enum PeerStore {
    private static let query: Message = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "app.rikai.remote",
        kSecAttrAccount as String: "paired-pc"
    ]
    static func forget() { SecItemDelete(query as CFDictionary) }
    static func load() -> Message? {
        var request = query
        request[kSecReturnData as String] = true
        var item: CFTypeRef?
        guard SecItemCopyMatching(request as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? Message
    }
    static func save(_ peer: Message) -> Bool {
        guard let data = try? JSONSerialization.data(withJSONObject: peer) else { return false }
        let fields: Message = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        let result = SecItemUpdate(query as CFDictionary, fields as CFDictionary)
        if result == errSecItemNotFound {
            return SecItemAdd(query.merging(fields) { _, rhs in rhs } as CFDictionary, nil) == errSecSuccess
        }
        return result == errSecSuccess
    }
}

final class Session {
    private var generation = UUID()
    private var socket: NWConnection?
    private var buffer = Data()
    private var peer = Message()
    private var pending = 0
    private var deadline: DispatchWorkItem?
    var notify: (Message) -> Void = { _ in }

    func close() {
        generation = UUID()
        deadline?.cancel()
        socket?.cancel()
        socket = nil
        pending = 0
        buffer.removeAll()
        peer.removeAll()
    }

    private func fail() {
        close()
        notify(["event": "closed"])
    }

    private func timer(_ seconds: Double) {
        deadline?.cancel()
        let item = DispatchWorkItem { [weak self] in self?.fail() }
        deadline = item
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: item)
    }

    func connect(_ request: Message) {
        close()
        guard let host = request["host"] as? String, let ip = IPv4Address(host) else { fail(); return }
        let b = Array(ip.rawValue)
        guard b[0] == 10 || (b[0] == 192 && b[1] == 168) || (b[0] == 172 && (16...31).contains(b[1])) else { fail(); return }
        peer = request["secret"] == nil ? (PeerStore.load() ?? [:]) : request
        peer["host"] = host
        guard let pin = peer["pin"] as? String, [24,64].contains(pin.count),
              let secret = peer["secret"] as? String, let name = peer["name"] as? String else { fail(); return }
        let current = generation
        let options = NWProtocolTLS.Options()
        sec_protocol_options_set_min_tls_protocol_version(options.securityProtocolOptions, .TLSv13)
        sec_protocol_options_set_verify_block(options.securityProtocolOptions, { [weak self] _, trust, complete in
            let trustRef = sec_trust_copy_ref(trust).takeRetainedValue()
            guard let chain = SecTrustCopyCertificateChain(trustRef) as? [SecCertificate],
                  let certificate = chain.first else { complete(false); return }
            let full = SHA256.hash(data: SecCertificateCopyData(certificate) as Data).map { String(format:"%02x",$0) }.joined()
            guard self?.generation == current, full.hasPrefix(pin) else { complete(false); return }
            self?.peer["pin"] = full
            complete(true)
        }, .main)
        let tcp = NWProtocolTCP.Options()
        tcp.noDelay = true
        let endpoint = NWEndpoint.hostPort(host: .ipv4(ip), port: 43827)
        let link = NWConnection(to: endpoint, using: NWParameters(tls: options, tcp: tcp))
        socket = link
        timer(6)
        link.stateUpdateHandler = { [weak self, weak link] state in
            guard let self, let link, self.socket === link else { return }
            switch state {
            case .ready:
                self.timer(50)
                self.send(["version":1,"codec":"jpeg","platform":"iOS","name":name,"secret":secret])
                self.receive(link)
            case .failed, .cancelled: self.fail()
            default: break
            }
        }
        link.start(queue: .main)
    }

    func send(_ packet: Message) {
        guard let link = socket else { return }
        guard pending < 96, var data = try? JSONSerialization.data(withJSONObject: packet), data.count <= 8192 else { fail(); return }
        data.append(10)
        pending += 1
        link.send(content: data, completion: .contentProcessed { [weak self, weak link] error in
            guard let self, let link, self.socket === link else { return }
            self.pending -= 1
            if error != nil { self.fail() }
        })
    }

    private func receive(_ link: NWConnection) {
        link.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self, weak link] data, _, done, error in
            guard let self, let link, self.socket === link else { return }
            if let data { self.buffer.append(data) }
            guard self.buffer.count <= 4000000 else { self.fail(); return }
            while let end = self.buffer.firstIndex(of: 10) {
                let line = self.buffer[..<end]
                self.buffer.removeSubrange(...end)
                guard var event = (try? JSONSerialization.jsonObject(with: line)) as? Message else { self.fail(); return }
                self.timer(8)
                if event["event"] as? String == "connected" {
                    if let token = event.removeValue(forKey: "token") as? String { self.peer["secret"] = token }
                    guard PeerStore.save(self.peer) else { self.fail(); return }
                }
                self.notify(event)
            }
            if done || error != nil { self.fail() } else { self.receive(link) }
        }
    }
}
