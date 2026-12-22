import AppKit
import CoreGraphics
import Foundation
import ScreenCaptureKit

public struct CapturedScreenshot: Sendable {
  public let data: Data
  public let width: Int
  public let height: Int
}

public enum Screenshot {
  public static func hasPermission() -> Bool {
    CGPreflightScreenCaptureAccess()
  }

  public static func windowID(pid: pid_t, matching frame: CGRect) -> CGWindowID? {
    guard
      let rows = CGWindowListCopyWindowInfo(
        [.optionOnScreenOnly, .excludeDesktopElements],
        kCGNullWindowID
      ) as? [[String: Any]]
    else { return nil }
    var best: (id: CGWindowID, score: CGFloat)?
    for row in rows {
      guard
        let owner = row[kCGWindowOwnerPID as String] as? NSNumber,
        owner.int32Value == pid,
        let number = row[kCGWindowNumber as String] as? NSNumber,
        let layer = row[kCGWindowLayer as String] as? NSNumber,
        layer.intValue == 0,
        let boundsDictionary = row[kCGWindowBounds as String] as? NSDictionary,
        let bounds = CGRect(dictionaryRepresentation: boundsDictionary as CFDictionary),
        bounds.width > 1,
        bounds.height > 1
      else { continue }
      let score =
        abs(bounds.origin.x - frame.origin.x)
        + abs(bounds.origin.y - frame.origin.y)
        + abs(bounds.width - frame.width)
        + abs(bounds.height - frame.height)
      if best == nil || score < best!.score {
        best = (number.uint32Value, score)
      }
    }
    return best?.id
  }

  // Use the lower vision budget across providers. The helper has no model identifier.
  private static let maxEdge = 1_568
  private static let maxPixels = 1_150_000

  static func configuration(frame: CGRect, scale: CGFloat) throws -> SCStreamConfiguration {
    let width = frame.size.width * scale
    let height = frame.size.height * scale
    let area = width * height
    guard scale > 0, width > 0, height > 0, area.isFinite, area > 0 else {
      throw ComputerUseFailure("window_unavailable", "The window has invalid capture bounds.")
    }
    let ratio = min(1, CGFloat(maxEdge) / max(width, height), sqrt(CGFloat(maxPixels) / area))
    let configuration = SCStreamConfiguration()
    configuration.width = max(1, Int(width * ratio))
    configuration.height = max(1, Int(height * ratio))
    // The AX frame used for mouse input excludes the window shadow.
    configuration.ignoreShadowsSingleWindow = true
    configuration.showsCursor = false
    configuration.captureResolution = .best
    return configuration
  }

  public static func capture(
    windowID: CGWindowID,
    frame: CGRect,
    scale: CGFloat,
    maxBytes: Int
  ) async throws -> CapturedScreenshot {
    guard hasPermission() else {
      throw ComputerUseFailure(
        "permission_denied",
        "Screen Recording permission is required to capture the app window.",
        remediation: "Enable Screen Recording for the T3 Code host in System Settings > Privacy & Security."
      )
    }
    let content: SCShareableContent
    do {
      content = try await SCShareableContent.excludingDesktopWindows(
        false,
        onScreenWindowsOnly: true
      )
    } catch {
      throw ComputerUseFailure(
        "capture_failed",
        "The window server did not return shareable content: \(error.localizedDescription)"
      )
    }
    guard let window = content.windows.first(where: { $0.windowID == windowID }) else {
      throw ComputerUseFailure(
        "window_unavailable",
        "The target window is no longer on screen."
      )
    }
    let filter = SCContentFilter(desktopIndependentWindow: window)
    let configuration = try configuration(frame: frame, scale: scale)
    let image: CGImage
    do {
      image = try await SCScreenshotManager.captureImage(
        contentFilter: filter,
        configuration: configuration
      )
    } catch {
      throw ComputerUseFailure(
        "capture_failed",
        "The window could not be captured: \(error.localizedDescription)"
      )
    }
    guard image.width <= maxEdge, image.height <= maxEdge, image.width * image.height <= maxPixels else {
      throw ComputerUseFailure("resource_limit", "The captured image exceeds the pixel budget.")
    }
    let representation = NSBitmapImageRep(cgImage: image)
    guard let data = representation.representation(using: .png, properties: [:]) else {
      throw ComputerUseFailure("capture_failed", "The captured image could not be encoded as PNG.")
    }
    guard data.count <= maxBytes else {
      throw ComputerUseFailure(
        "resource_limit",
        "The captured image is \(data.count) bytes, over the \(maxBytes)-byte limit."
      )
    }
    return CapturedScreenshot(data: data, width: image.width, height: image.height)
  }
}
