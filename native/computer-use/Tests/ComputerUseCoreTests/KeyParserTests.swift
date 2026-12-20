import XCTest

@testable import ComputerUseCore

final class KeyParserTests: XCTestCase {
  func testPlainLetter() throws {
    let key = try KeyParser.parse("a")
    XCTAssertEqual(key.keyCode, 0)
    XCTAssertEqual(key.flags, [])
  }

  func testCommandChord() throws {
    let key = try KeyParser.parse("super+c")
    XCTAssertEqual(key.keyCode, 8)
    XCTAssertEqual(key.flags, .maskCommand)
    XCTAssertEqual(key.modifierKeyCodes, [55])
  }

  func testUppercaseAddsShift() throws {
    let key = try KeyParser.parse("A")
    XCTAssertEqual(key.keyCode, 0)
    XCTAssertEqual(key.flags, .maskShift)
    XCTAssertEqual(key.modifierKeyCodes, [56])
  }

  func testAliases() throws {
    XCTAssertEqual(try KeyParser.parse("Enter").keyCode, 36)
    XCTAssertEqual(try KeyParser.parse("KP_0").keyCode, 82)
    XCTAssertEqual(try KeyParser.parse("Up").keyCode, 126)
  }

  func testUnknownKeyFailsClosed() {
    XCTAssertThrowsError(try KeyParser.parse("ctrl+not-a-key"))
  }
}
