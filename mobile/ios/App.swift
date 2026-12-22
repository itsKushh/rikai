import UIKit
import WebKit
import AVFoundation
import Network

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    let controller = Companion()
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let w = UIWindow(frame: UIScreen.main.bounds)
        w.rootViewController = controller
        window = w
        w.makeKeyAndVisible()
        return true
    }
    func applicationWillResignActive(_ application: UIApplication) { controller.pause() }
    func applicationDidBecomeActive(_ application: UIApplication) { controller.resume() }
}

final class Companion: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, NetServiceBrowserDelegate, NetServiceDelegate {
    private var immersive = false {
        didSet {
            setNeedsStatusBarAppearanceUpdate()
            setNeedsUpdateOfHomeIndicatorAutoHidden()
        }
    }
    override var prefersStatusBarHidden: Bool { immersive }
    override var prefersHomeIndicatorAutoHidden: Bool { immersive }
    private var web: WKWebView!
    private let link = Session()
    private var browser: NetServiceBrowser?
    private var services = [NetService]()
    override func viewDidLoad() {
        super.viewDidLoad()
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name:"rikai")
        web = WKWebView(frame: view.bounds, configuration: config)
        web.autoresizingMask = [.flexibleWidth,.flexibleHeight]
        web.navigationDelegate = self
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.isScrollEnabled = false
        web.isOpaque = true
        web.backgroundColor = .black
        view.addSubview(web)
        link.notify = { [weak self] in self?.emit($0) }
        let root = Bundle.main.resourceURL!.appendingPathComponent("Resources")
        web.loadFileURL(root.appendingPathComponent("remote/index.html"), allowingReadAccessTo: root)
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.isFileURL == true ? .allow : .cancel)
    }
    func emit(_ data: Message) {
        web?.callAsyncJavaScript("window.receive?.(message)", arguments:["message":data], in:nil, in:.page, completionHandler:nil)
    }
    func resume() {
        web?.isHidden = false
        emit(["event":"resume"])
    }
    func pause() {
        immersive = false
        web?.isHidden = true
        link.close()
        browser?.stop()
        browser = nil
        services.removeAll()
        UIApplication.shared.isIdleTimerDisabled = false
        emit(["event":"background"])
    }
    func userContentController(_ content: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let string = message.body as? String, string.utf8.count <= 16000,
              let data = (try? JSONSerialization.jsonObject(with: Data(string.utf8))) as? Message else { return }
        switch data["action"] as? String {
        case "connect":
            guard UIApplication.shared.applicationState == .active else { return }
            link.connect(data)
        case "send": if let packet = data["packet"] as? Message { link.send(packet) }
        case "stop": link.close()
        case "forget": link.close(); PeerStore.forget(); emit(["event":"empty"])
        case "load":
            if let peer = PeerStore.load(), let pin = peer["pin"] as? String, let host = peer["host"] as? String {
                emit(["event":"saved","host":host,"prefix":String(pin.prefix(12))])
            } else { emit(["event":"empty"]) }
        case "discover":
            if browser == nil {
                browser = NetServiceBrowser()
                browser?.delegate = self
                browser?.searchForServices(ofType:"_rikai._tcp.", inDomain:"local.")
            }
        case "immersive":
            immersive = data["on"] as? Bool == true && UIApplication.shared.applicationState == .active
        case "awake": UIApplication.shared.isIdleTimerDisabled = data["on"] as? Bool ?? false
        case "haptic": UIImpactFeedbackGenerator(style:.light).impactOccurred()
        case "scan":
            let scanner = Scanner()
            scanner.result = { [weak self] value in self?.emit(["event":"qr","data":value]) }
            present(scanner, animated:true)
        default: break
        }
    }
    func netServiceBrowser(_ browser: NetServiceBrowser, didFind service: NetService, moreComing: Bool) {
        guard services.count < 24 else { return }
        services.append(service)
        service.delegate = self
        service.resolve(withTimeout: 4)
    }
    func netServiceDidResolveAddress(_ sender: NetService) {
        guard sender.port == 43827 else { return }
        for address in sender.addresses ?? [] {
            guard address.count >= MemoryLayout<sockaddr_in>.size else { continue }
            let a = address.withUnsafeBytes { $0.loadUnaligned(as: sockaddr_in.self) }
            guard a.sin_family == AF_INET else { continue }
            let ip = withUnsafeBytes(of: a.sin_addr) { IPv4Address(Data($0)) }
            if let ip { emit(["event":"found","name":sender.name,"host":ip.debugDescription]); break }
        }
    }
}

final class Scanner: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private let capture = AVCaptureSession()
    private var layer: AVCaptureVideoPreviewLayer?
    var result: ((String)->Void)?
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        let close = UIButton(type:.close)
        close.frame = CGRect(x:16,y:16,width:44,height:44)
        close.addTarget(self,action:#selector(cancel),for:.touchUpInside)
        view.addSubview(close)
        AVCaptureDevice.requestAccess(for:.video) { [weak self] allowed in
            DispatchQueue.main.async {
                guard let self else { return }
                guard allowed, let camera = AVCaptureDevice.default(for:.video), let input = try? AVCaptureDeviceInput(device:camera),
                      self.capture.canAddInput(input) else { self.cancel(); return }
                self.capture.addInput(input)
                let output = AVCaptureMetadataOutput()
                guard self.capture.canAddOutput(output) else { self.cancel(); return }
                self.capture.addOutput(output)
                output.setMetadataObjectsDelegate(self, queue:.main)
                output.metadataObjectTypes = [.qr]
                let preview = AVCaptureVideoPreviewLayer(session:self.capture)
                self.layer = preview
                preview.frame = self.view.bounds
                self.view.layer.insertSublayer(preview,at:0)
                DispatchQueue.global(qos:.userInitiated).async { self.capture.startRunning() }
            }
        }
    }
    override func viewDidLayoutSubviews() { super.viewDidLayoutSubviews(); layer?.frame = view.bounds }
    @objc func cancel() { dismiss(animated:true) }
    override func viewDidDisappear(_ animated: Bool) { super.viewDidDisappear(animated); capture.stopRunning() }
    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard let qr = objects.first as? AVMetadataMachineReadableCodeObject, let value = qr.stringValue, let callback = result else { return }
        result = nil
        dismiss(animated:true) { callback(value) }
    }
}
