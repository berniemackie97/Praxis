import CoreGraphics
import Foundation

/** The login session state the window server reports; a locked Mac refuses AX and input. */
public enum ScreenLock {
  public static let sessionKey = "CGSSessionScreenIsLocked"

  public static func isLocked(_ sessionInfo: [String: Any]?) -> Bool {
    (sessionInfo?[sessionKey] as? NSNumber)?.boolValue ?? false
  }

  public static func current() -> Bool {
    isLocked(CGSessionCopyCurrentDictionary() as? [String: Any])
  }
}

/** Wall-clock bound for one traversal, so a hostile app cannot turn many slow AX reads into a hang. */
public struct Deadline: Sendable {
  public let startedAt: Date
  public let seconds: Double

  public init(seconds: Double, now: Date = Date()) {
    self.startedAt = now
    self.seconds = seconds
  }

  public func hasPassed(now: Date = Date()) -> Bool {
    now.timeIntervalSince(startedAt) >= seconds
  }
}

public enum Interaction {
  /** Whether an element's center lies outside the window and must be scrolled into view first. */
  public static func needsReveal(frame: CGRect, windowFrame: CGRect) -> Bool {
    guard frame.width > 0, frame.height > 0, windowFrame.width > 0, windowFrame.height > 0 else {
      return false
    }
    return !windowFrame.contains(CGPoint(x: frame.midX, y: frame.midY))
  }
}
