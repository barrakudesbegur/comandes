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

    AsyncFunction("presentHowToTap") { (promise: Promise) in
      guard #available(iOS 18.0, *) else {
        promise.resolve(false)
        return
      }
      Task { @MainActor in
        do {
          let discovery = ProximityReaderDiscovery()
          let content = try await discovery.content(for: .payment(.howToTap))
          guard let top = Self.topViewController() else {
            promise.resolve(false)
            return
          }
          try await discovery.presentContent(content, from: top)
          promise.resolve(true)
        } catch {
          promise.reject("ERR_HOW_TO_TAP", error.localizedDescription)
        }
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
