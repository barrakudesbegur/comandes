import CoreLocation
import ExpoModulesCore
import ProximityReader
import UIKit

/// Tap to Pay on iPhone's setup, as Apple's review guide asks:
/// - Apple's "How to Tap" merchant education (ProximityReaderDiscovery, iOS 18+). Apple requires it before review, and
///   it must be reachable later from the app's settings. On older iOS the app shows its own steps instead
///   (isAvailable returns false).
/// - The location permission Stripe's SDK needs for every card payment. Left to the SDK, iOS asked for it in the
///   middle of the first payment, after the PIN (1 Dec, filming for the review); the guide wants permissions explained
///   and asked "well in advance of the checkout flow", so the app asks during the setup instead.
public class TapToPayEducationModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TapToPayEducation")

    Function("isAvailable") { () -> Bool in
      if #available(iOS 18.0, *) {
        return true
      }
      return false
    }

    /// Resolves once Apple's screens are gone: true if they showed, false if they couldn't.
    AsyncFunction("presentHowToTap") { (promise: Promise) in
      guard #available(iOS 18.0, *) else {
        promise.resolve(false)
        return
      }
      Task { @MainActor in
        let content: ProximityReaderDiscovery.Content
        let discovery = ProximityReaderDiscovery()
        do {
          content = try await discovery.content(for: .payment(.howToTap))
        } catch {
          promise.reject("ERR_HOW_TO_TAP", error.localizedDescription)
          return
        }
        guard let top = Self.topViewController() else {
          promise.resolve(false)
          return
        }
        promise.resolve(await HowToTapHost.present(content, with: discovery, over: top))
      }
    }

    /// "granted", "denied" or "undetermined" (not asked yet), without asking.
    AsyncFunction("locationStatus") { (promise: Promise) in
      Task { @MainActor in
        promise.resolve(LocationPermission.shared.status())
      }
    }

    /// Asks for location while in use, if it was never asked, and resolves with the answer (as `locationStatus`).
    AsyncFunction("requestLocation") { (promise: Promise) in
      Task { @MainActor in
        promise.resolve(await LocationPermission.shared.request())
      }
    }
  }

  /// The topmost presented view controller: ProximityReaderDiscovery fails from one that's covered.
  @MainActor
  private static func topViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let window = scenes.flatMap { $0.windows }.first { $0.isKeyWindow } ?? scenes.first?.windows.first
    var top = window?.rootViewController
    while let presented = top?.presentedViewController {
      top = presented
    }
    return top
  }
}

/// Apple's "How to Tap" in a clear full-screen layer of its own, over whatever is on top (a React Native <Modal>, such
/// as the charge sheet). On iOS 18.6.2 (1 Dec, filming for the review) Apple's sheet, presented straight over a native
/// modal and swiped away, took that modal down with it and never reported its dismissal: the app froze. Here a stray
/// dismissal can only reach this layer, and the layer watches Apple's sheet itself, so the caller always hears back.
@available(iOS 18.0, *)
@MainActor
private final class HowToTapHost: UIViewController {
  /// How long Apple's sheet gets to appear before it's taken as not shown.
  private static let appearTimeout: Duration = .seconds(5)
  private static let pollInterval: Duration = .milliseconds(250)

  init() {
    super.init(nibName: nil, bundle: nil)
    modalPresentationStyle = .overFullScreen
    view.backgroundColor = .clear
  }

  required init?(coder: NSCoder) {
    return nil
  }

  /// Presents the layer, then Apple's content from it; returns when Apple's sheet is gone, and the layer with it.
  static func present(
    _ content: ProximityReaderDiscovery.Content,
    with discovery: ProximityReaderDiscovery,
    over top: UIViewController
  ) async -> Bool {
    let host = HowToTapHost()
    await withCheckedContinuation { (shown: CheckedContinuation<Void, Never>) in
      top.present(host, animated: false) { shown.resume() }
    }
    let failure = PresentFailure()
    // Apple's call may never return (see above): it runs on its own, and its sheet is watched instead.
    Task { @MainActor in
      do {
        try await discovery.presentContent(content, from: host)
      } catch {
        failure.failed = true
      }
    }
    var seen = false
    let start = ContinuousClock.now
    while true {
      try? await Task.sleep(for: pollInterval)
      if failure.failed || host.presentingViewController == nil { break }
      if host.presentedViewController != nil {
        seen = true
      } else if seen || ContinuousClock.now - start > appearTimeout {
        break
      }
    }
    if host.presentingViewController != nil {
      await withCheckedContinuation { (gone: CheckedContinuation<Void, Never>) in
        host.dismiss(animated: false) { gone.resume() }
      }
    }
    return seen
  }
}

/// Whether Apple's presentContent threw, as seen from the watch loop.
@MainActor
private final class PresentFailure {
  var failed = false
}

/// One location manager for the app's life, on the main thread, as Core Location wants for its delegate. Requests made
/// while iOS's question is on screen all get its answer.
@MainActor
private final class LocationPermission: NSObject, CLLocationManagerDelegate {
  static let shared = LocationPermission()

  private let manager = CLLocationManager()
  private var waiting: [CheckedContinuation<String, Never>] = []

  override init() {
    super.init()
    manager.delegate = self
  }

  func status() -> String {
    Self.name(manager.authorizationStatus)
  }

  func request() async -> String {
    guard manager.authorizationStatus == .notDetermined else { return status() }
    return await withCheckedContinuation { continuation in
      waiting.append(continuation)
      if waiting.count == 1 {
        manager.requestWhenInUseAuthorization()
      }
    }
  }

  // Core Location also calls this when the manager is made, still undetermined: only an answer settles the waiters.
  nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    Task { @MainActor in
      self.settle()
    }
  }

  private func settle() {
    guard manager.authorizationStatus != .notDetermined, !waiting.isEmpty else { return }
    let answer = status()
    let settled = waiting
    waiting = []
    for continuation in settled {
      continuation.resume(returning: answer)
    }
  }

  private static func name(_ status: CLAuthorizationStatus) -> String {
    switch status {
    case .authorizedAlways, .authorizedWhenInUse:
      return "granted"
    case .notDetermined:
      return "undetermined"
    case .denied, .restricted:
      return "denied"
    @unknown default:
      return "denied"
    }
  }
}
