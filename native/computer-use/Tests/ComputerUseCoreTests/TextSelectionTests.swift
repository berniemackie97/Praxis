import XCTest

@testable import ComputerUseCore

final class TextSelectionTests: XCTestCase {
  func testSelectsUniqueText() throws {
    let range = try TextSelection.resolve(
      value: "alpha beta gamma",
      target: "beta",
      prefix: nil,
      suffix: nil,
      mode: .text
    )
    XCTAssertEqual(range, NSRange(location: 6, length: 4))
  }

  func testDisambiguatesWithPrefix() throws {
    let range = try TextSelection.resolve(
      value: "cat dog cat",
      target: "cat",
      prefix: "dog ",
      suffix: nil,
      mode: .text
    )
    XCTAssertEqual(range, NSRange(location: 8, length: 3))
  }

  func testCursorModes() throws {
    XCTAssertEqual(
      try TextSelection.resolve(
        value: "abc",
        target: "b",
        prefix: nil,
        suffix: nil,
        mode: .cursorBefore
      ),
      NSRange(location: 1, length: 0)
    )
    XCTAssertEqual(
      try TextSelection.resolve(
        value: "abc",
        target: "b",
        prefix: nil,
        suffix: nil,
        mode: .cursorAfter
      ),
      NSRange(location: 2, length: 0)
    )
  }

  func testAmbiguousTextFails() {
    XCTAssertThrowsError(
      try TextSelection.resolve(
        value: "cat cat",
        target: "cat",
        prefix: nil,
        suffix: nil,
        mode: .text
      )
    )
  }

  func testUsesUTF16Offsets() throws {
    let range = try TextSelection.resolve(
      value: "😀 target",
      target: "target",
      prefix: nil,
      suffix: nil,
      mode: .text
    )
    XCTAssertEqual(range.location, 3)
  }
}
