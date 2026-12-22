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
}
