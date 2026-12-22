import CoreGraphics
import Foundation

/** The login session state the window server reports; a locked or off-console Mac refuses AX and input. */
public enum ScreenLock {
  public static let sessionKey = "CGSSessionScreenIsLocked"
  public static let onConsoleKey = kCGSessionOnConsoleKey as String
  public static let loginDoneKey = kCGSessionLoginDoneKey as String

  /**
   * Fails closed: returns true when session info is unavailable, the screen is locked,
   * the user is off-console (e.g. Fast User Switching or headless), or login has not completed.
   */
  public static func isLocked(_ sessionInfo: [String: Any]?) -> Bool {
    guard let sessionInfo else { return true }
    if (sessionInfo[sessionKey] as? NSNumber)?.boolValue == true { return true }
    guard (sessionInfo[onConsoleKey] as? NSNumber)?.boolValue == true else { return true }
    if (sessionInfo[loginDoneKey] as? NSNumber)?.boolValue == false { return true }
    return false
  }

  public static func current() -> Bool {
    isLocked(CGSessionCopyCurrentDictionary() as? [String: Any])
  }
}

/** Monotonic bound for one traversal, so a hostile app cannot turn many slow AX reads into a hang. */
public struct Deadline: Sendable {
  public let startedAt: TimeInterval
  public let seconds: Double

  public init(seconds: Double, now: TimeInterval = ProcessInfo.processInfo.systemUptime) {
    self.startedAt = now
    self.seconds = max(0, seconds)
  }

  public func remaining(now: TimeInterval = ProcessInfo.processInfo.systemUptime) -> Double {
    max(0, seconds - max(0, now - startedAt))
  }

  public func hasPassed(now: TimeInterval = ProcessInfo.processInfo.systemUptime) -> Bool {
    now - startedAt >= seconds
  }
}

public enum Interaction {
  static func clickCount(_ value: JSONValue?) throws -> Int {
    guard let count = (value ?? .number(1)).intValue, (1...3).contains(count) else {
      throw ComputerUseFailure("invalid_argument", "clickCount must be between 1 and 3.")
    }
    return count
  }

  static func scrollPages(_ value: JSONValue?) throws -> Double {
    guard let pages = (value ?? .number(1)).doubleValue, (0.01...20).contains(pages) else {
      throw ComputerUseFailure("invalid_argument", "pages must be between 0.01 and 20.")
    }
    return pages
  }

  static func scrollDelta(frame: CGRect, direction: String, pages: Double) throws -> CGVector {
    guard frame.size.width.isFinite, frame.size.width > 0,
      frame.size.height.isFinite, frame.size.height > 0,
      frame.midX.isFinite, frame.midY.isFinite
    else {
      throw ComputerUseFailure("action_not_supported", "The element has invalid scroll bounds.")
    }
    let span = direction == "up" || direction == "down" ? frame.size.height : frame.size.width
    let pixels = min(max(span * pages, 1), 10_000)
    switch direction {
    case "up": return CGVector(dx: 0, dy: pixels)
    case "down": return CGVector(dx: 0, dy: -pixels)
    case "left": return CGVector(dx: pixels, dy: 0)
    case "right": return CGVector(dx: -pixels, dy: 0)
    default:
      throw ComputerUseFailure("invalid_argument", "direction must be up, down, left or right.")
    }
  }

  /** Whether an element's center lies outside the window and must be scrolled into view first. */
  public static func needsReveal(frame: CGRect, windowFrame: CGRect) -> Bool {
    guard frame.width > 0, frame.height > 0, windowFrame.width > 0, windowFrame.height > 0 else {
      return false
    }
    return !windowFrame.contains(CGPoint(x: frame.midX, y: frame.midY))
  }
}
