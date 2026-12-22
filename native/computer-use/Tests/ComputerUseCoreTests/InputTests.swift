import CoreGraphics
import XCTest

@testable import ComputerUseCore

final class InputTests: XCTestCase {
  func testTypeSegmentsNeverSplitsSurrogatePairAtChunkBoundary() {
    let prefix = String(repeating: "a", count: 19)
    let input = prefix + "😀z"
    let segments = Input.typeSegments(for: input, maxCodeUnits: 20)

    XCTAssertEqual(segments.count, 2)
    guard case let .unicode(first) = segments[0], case let .unicode(second) = segments[1] else {
      return XCTFail("Expected two unicode chunks.")
    }
    XCTAssertEqual(first.count, 19)
    XCTAssertEqual(String(utf16CodeUnits: first, count: first.count), prefix)
    XCTAssertEqual(second.count, 3)
    XCTAssertEqual(String(utf16CodeUnits: second, count: second.count), "😀z")
  }

  func testTypingKeepsCombiningMarksAndJoinedEmojiTogether() throws {
    let prefix = String(repeating: "界", count: 19)
    let suffix = "e\u{301}👩🏽‍💻"
    var payloads: [[UniChar]] = []
    try Input.type(prefix + suffix) { event in
      guard event.type == .keyDown else { return }
      var units = [UniChar](repeating: 0, count: 32)
      var length = 0
      event.keyboardGetUnicodeString(
        maxStringLength: units.count, actualStringLength: &length, unicodeString: &units
      )
      payloads.append(Array(units.prefix(length)))
    }
    XCTAssertEqual(payloads, [Array(prefix.utf16), Array(suffix.utf16)])
    let joined = "👩🏽‍💻"
    XCTAssertEqual(Input.typeSegments(for: "abc" + joined, maxCodeUnits: 7), [
      .unicode(Array("abc".utf16)), .unicode(Array(joined.utf16)),
    ])
  }

  func testOversizedGraphemeStaysBoundedAndLossless() {
    let text = "👨‍👩‍👧‍👦"
    var result: [UInt16] = []
    for segment in Input.typeSegments(for: text, maxCodeUnits: 4) {
      guard case let .unicode(units) = segment else { return XCTFail("Expected text") }
      XCTAssertLessThanOrEqual(units.count, 4)
      XCTAssertEqual(Array(String(decoding: units, as: UTF16.self).utf16), units)
      result += units
    }
    XCTAssertEqual(result, Array(text.utf16))
  }

  func testTypeSegmentsNormalizesNewlinesAndTabs() {
    let segments = Input.typeSegments(for: "hi\r\nthere\tend")
    XCTAssertEqual(segments.count, 5)
    XCTAssertEqual(segments[1], .returnKey)
    XCTAssertEqual(segments[3], .tabKey)
  }
}
