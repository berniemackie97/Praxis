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

  func testTypeSegmentsNormalizesNewlinesAndTabs() {
    let segments = Input.typeSegments(for: "hi\r\nthere\tend")
    XCTAssertEqual(segments.count, 5)
    XCTAssertEqual(segments[1], .returnKey)
    XCTAssertEqual(segments[3], .tabKey)
  }
}
