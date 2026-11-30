import ExpoModulesCore
import ProximityReader
import UIKit

/// Apple's "How to Tap" merchant education for Tap to Pay on iPhone (ProximityReaderDiscovery, iOS 18+). Apple
/// requires it before review, and it must be reachable later from the app's settings. On older iOS the app shows
/// its own steps instead (isAvailable returns false).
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
