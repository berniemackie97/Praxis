import AppKit
import Foundation

/// Apps the agent may never drive, whatever else the user approves: credential
/// stores, the system authentication dialog and system settings. Matched by
/// bundle identifier because names and paths are easy to spoof.
public enum SensitiveApps {
  public static let bundleIdentifiers: Set<String> = [
    // Credential stores.
    "com.1password.1password",
    "com.agilebits.onepassword7",
    "com.apple.Passwords",
    "com.apple.keychainaccess",
    "com.bitwarden.desktop",
    "com.dashlane.dashlane",
    "com.lastpass.LastPass",
    "org.keepassxc.keepassxc",
    // The authentication dialog and system settings.
    "com.apple.SecurityAgent",
    "com.apple.systempreferences",
  ]

  public static func isBlocked(_ bundleIdentifier: String?) -> Bool {
    guard let bundleIdentifier, !bundleIdentifier.isEmpty else { return false }
    return bundleIdentifiers.contains {
      $0.caseInsensitiveCompare(bundleIdentifier) == .orderedSame
    }
  }

  /// Fails closed before any AX work, screenshot or event for a blocked app.
  public static func check(_ bundleIdentifier: String?) throws {
    guard isBlocked(bundleIdentifier) else { return }
    throw ComputerUseFailure(
      "permission_denied",
      "\(bundleIdentifier ?? "This app") is a sensitive app (credentials, authentication or system settings) that computer use never drives.",
      remediation: "Use the app yourself. No approval can lift this block."
    )
  }

  static func launchURL(
    candidate: URL, expected: String?,
    registeredURLs: (String) -> [URL] = NSWorkspace.shared.urlsForApplications(withBundleIdentifier:)
  ) throws -> URL {
    try check(expected)
    let url = candidate.resolvingSymlinksInPath()
    let info = CFBundleCopyInfoDictionaryForURL(url as CFURL) as? [String: Any]
    let identifier = info?["CFBundleIdentifier"] as? String
    try check(identifier)
    let values = try? url.resourceValues(forKeys: [.isApplicationKey, .isAliasFileKey])
    guard let expected, let identifier, !identifier.isEmpty,
      identifier.caseInsensitiveCompare(expected) == .orderedSame,
      values?.isApplication == true, values?.isAliasFile == false,
      registeredURLs(identifier).contains(where: { $0.resolvingSymlinksInPath().path == url.path })
    else {
      throw ComputerUseFailure("permission_denied", "Could not verify the launch target.")
    }
    return url
  }

  static func validateProcess(_ expected: NSRunningApplication, current: NSRunningApplication?) throws {
    try check(current?.bundleIdentifier)
    guard let current, !expected.isTerminated, !current.isTerminated,
      expected == current, expected.bundleIdentifier == current.bundleIdentifier
    else {
      throw ComputerUseFailure("app_not_running", "The target application is no longer available.")
    }
  }
}
