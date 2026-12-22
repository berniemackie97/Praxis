import AppKit
import XCTest

@testable import ComputerUseCore

final class SensitiveAppsTests: XCTestCase {
  func testBlocksCredentialStoresAndSystemUI() {
    for identifier in [
      "com.1password.1password",
      "com.agilebits.onepassword7",
      "com.dashlane.dashlane",
      "com.lastpass.LastPass",
      "org.keepassxc.keepassxc",
      "com.bitwarden.desktop",
      "com.apple.keychainaccess",
      "com.apple.Passwords",
      "com.apple.SecurityAgent",
      "com.apple.systempreferences",
    ] {
      XCTAssertTrue(SensitiveApps.isBlocked(identifier), identifier)
    }
  }

  func testAllowsOrdinaryApps() {
    let identifiers: [String?] = [
      "com.apple.Safari",
      "com.apple.TextEdit",
      "com.apple.finder",
      "",
      nil,
    ]
    for identifier in identifiers {
      XCTAssertFalse(SensitiveApps.isBlocked(identifier), identifier ?? "nil")
    }
  }

  func testMatchesBundleIdentifiersCaseInsensitively() {
    XCTAssertTrue(SensitiveApps.isBlocked("COM.1Password.1Password"))
  }

  func testCheckThrowsPermissionDenied() {
    XCTAssertThrowsError(try SensitiveApps.check("com.bitwarden.desktop")) { error in
      guard let failure = error as? ComputerUseFailure else {
        return XCTFail("unexpected error \(error)")
      }
      XCTAssertEqual(failure.error.code, "permission_denied")
      XCTAssertTrue(failure.error.remediation?.contains("No approval can lift this block.") == true)
    }
  }

  func testLaunchRequiresMatchingBundleAndRegisteredPath() throws {
    let editor = URL(fileURLWithPath: "/System/Applications/TextEdit.app")
    let other = URL(fileURLWithPath: "/System/Applications/Calculator.app")
    let id = "com.apple.TextEdit"
    XCTAssertEqual(
      try SensitiveApps.launchURL(candidate: editor, expected: id) { _ in [editor] }.path,
      editor.path
    )
    XCTAssertThrowsError(
      try SensitiveApps.launchURL(candidate: editor, expected: id) { _ in [other] }
    )
    XCTAssertThrowsError(
      try SensitiveApps.launchURL(candidate: other, expected: id) { _ in [other] }
    )
    XCTAssertThrowsError(try SensitiveApps.launchURL(candidate: editor, expected: nil))
  }

  private final class App: NSRunningApplication, @unchecked Sendable {
    var identifier = "com.apple.TextEdit"
    override var bundleIdentifier: String? { identifier }
    override var processIdentifier: pid_t { 123 }
    override var isTerminated: Bool { false }
    override var isActive: Bool { true }
    override func isEqual(_ object: Any?) -> Bool { self === object as? App }
  }

  func testProcessMustStillBeTheResolvedInstance() throws {
    let app = App()
    try SensitiveApps.validateProcess(app, current: app)
    XCTAssertThrowsError(try SensitiveApps.validateProcess(app, current: nil))
    let replacement = App()
    XCTAssertThrowsError(try SensitiveApps.validateProcess(app, current: replacement))
    replacement.identifier = "com.apple.Passwords"
    XCTAssertThrowsError(try SensitiveApps.validateProcess(app, current: replacement)) { error in
      XCTAssertEqual((error as? ComputerUseFailure)?.error.code, "permission_denied")
    }
  }

  func testAuthenticationDialogStopsTypingAfterReturn() throws {
    let app = App()
    let dialog = App()
    dialog.identifier = "com.apple.SecurityAgent"
    var focused = app
    var sent: [CGEventType] = []
    let post = try Input.keyboardPoster(
      for: app, frontmost: { focused },
      send: { event, pid in
        XCTAssertEqual(pid, app.processIdentifier)
        sent.append(event.type)
        if event.type == .keyUp { focused = dialog }
      }
    )
    XCTAssertThrowsError(try Input.type("\nsecret", post: post)) { error in
      XCTAssertEqual((error as? ComputerUseFailure)?.error.code, "permission_denied")
    }
    XCTAssertEqual(sent, [.keyDown, .keyUp])
    XCTAssertThrowsError(try Input.keyboardPoster(for: app, frontmost: { dialog }))
  }
}
