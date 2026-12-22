import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import XCTest

@testable import ComputerUseCore

final class ServiceTests: XCTestCase {
  func testFailedCapturePreservesLastReturnedElementsAndScreenshotSize() async throws {
    let app = NSRunningApplication.current
    let pid = app.processIdentifier
    let original = AXUIElementCreateApplication(pid)
    let replacement = AXUIElementCreateSystemWide()
    let session = AppSession(
      key: SessionKey(threadId: "test", pid: pid), running: app, application: original,
      window: original, windowFrame: .zero, windowTitle: "", scale: 1
    )
    let size = CGSize(width: 640, height: 480)
    _ = await session.updateState(elements: ["0": original]) { (.null, size) }
    do {
      _ = try await session.updateState(elements: ["0": replacement]) {
        throw ComputerUseFailure("resource_limit", "The captured image exceeds the pixel budget.")
      }
      XCTFail("Expected capture to fail")
    } catch let failure as ComputerUseFailure {
      XCTAssertEqual(failure.error.code, "resource_limit")
    }
    XCTAssertTrue(session.elements["0"] === original)
    XCTAssertEqual(session.screenshotSize, size)
  }

  func testPressKeyAndTypeTextRequireAccessibilityTrust() async {
    let service = ComputerUseService(accessibilityTrusted: { false })

    let pressResponse = await service.handle(
      line: #"{"id":1,"op":"press_key","params":{"app":"Finder","key":"a"}}"#
    )
    XCTAssertFalse(pressResponse.ok)
    XCTAssertEqual(pressResponse.error?.code, "permission_denied")

    let typeResponse = await service.handle(
      line: #"{"id":2,"op":"type_text","params":{"app":"Finder","text":"hello"}}"#
    )
    XCTAssertFalse(typeResponse.ok)
    XCTAssertEqual(typeResponse.error?.code, "permission_denied")

    let stateResponse = await service.handle(
      line: #"{"id":3,"op":"get_app_state","params":{"app":"Finder"}}"#
    )
    XCTAssertFalse(stateResponse.ok)
    XCTAssertEqual(stateResponse.error?.code, "permission_denied")
  }

  func testDisplayScaleTracksWindowAcrossMixedDpiScreens() {
    let screens = [
      DisplayBounds(cocoaFrame: CGRect(x: 0, y: 0, width: 1512, height: 982), scaleFactor: 2),
      DisplayBounds(cocoaFrame: CGRect(x: 1512, y: 0, width: 1920, height: 1080), scaleFactor: 1),
    ]

    let primaryScale = DisplayScale.backingScaleFactor(
      for: CGRect(x: 100, y: 100, width: 800, height: 600),
      screens: screens
    )
    XCTAssertEqual(primaryScale, 2)

    let externalScale = DisplayScale.backingScaleFactor(
      for: CGRect(x: 1600, y: 100, width: 800, height: 600),
      screens: screens
    )
    XCTAssertEqual(externalScale, 1)
  }

  func testLockedScreenIsReportedBeforeAnyAXOrAppLookup() async {
    let service = ComputerUseService(
      accessibilityTrusted: { true },
      screenLocked: { true }
    )

    let requests = [
      #"{"id":1,"op":"get_app_state","params":{"app":"NotRunningApp"}}"#,
      #"{"id":2,"op":"click","params":{"app":"NotRunningApp","elementIndex":"0"}}"#,
      #"{"id":3,"op":"perform_secondary_action","params":{"app":"NotRunningApp","elementIndex":"0","action":"AXShowMenu"}}"#,
      #"{"id":4,"op":"set_value","params":{"app":"NotRunningApp","elementIndex":"0","value":"x"}}"#,
      #"{"id":5,"op":"select_text","params":{"app":"NotRunningApp","elementIndex":"0","text":"x"}}"#,
      #"{"id":6,"op":"scroll","params":{"app":"NotRunningApp","elementIndex":"0","direction":"down"}}"#,
      #"{"id":7,"op":"drag","params":{"app":"NotRunningApp","fromX":1,"fromY":1,"toX":2,"toY":2}}"#,
      #"{"id":8,"op":"press_key","params":{"app":"NotRunningApp","key":"a"}}"#,
      #"{"id":9,"op":"type_text","params":{"app":"NotRunningApp","text":"hi"}}"#,
    ]
    for line in requests {
      let response = await service.handle(line: line)
      XCTAssertFalse(response.ok, "Expected failure for \(line)")
      XCTAssertEqual(response.error?.code, "screen_locked", "Expected screen_locked for \(line)")
    }
  }

  func testScreenLockFailsClosedUnlessOnConsoleAndUnlocked() {
    let unlocked: [String: Any] = [
      ScreenLock.onConsoleKey: NSNumber(value: true),
      ScreenLock.loginDoneKey: NSNumber(value: true),
    ]
    XCTAssertFalse(ScreenLock.isLocked(unlocked))
    XCTAssertFalse(
      ScreenLock.isLocked([
        ScreenLock.onConsoleKey: NSNumber(value: true),
        ScreenLock.loginDoneKey: NSNumber(value: true),
        ScreenLock.sessionKey: NSNumber(value: false),
      ])
    )
    XCTAssertTrue(
      ScreenLock.isLocked([
        ScreenLock.onConsoleKey: NSNumber(value: true),
        ScreenLock.loginDoneKey: NSNumber(value: true),
        ScreenLock.sessionKey: NSNumber(value: true),
      ])
    )
    XCTAssertTrue(
      ScreenLock.isLocked([
        ScreenLock.onConsoleKey: NSNumber(value: false),
        ScreenLock.loginDoneKey: NSNumber(value: true),
      ])
    )
    XCTAssertTrue(
      ScreenLock.isLocked([
        ScreenLock.onConsoleKey: NSNumber(value: true),
        ScreenLock.loginDoneKey: NSNumber(value: false),
      ])
    )
    XCTAssertTrue(ScreenLock.isLocked([:]))
    XCTAssertTrue(ScreenLock.isLocked(nil))
  }

  func testDecodeAttributeValuesSkipsCFNullAndAXErrorSentinels() {
    var unsupported = AXError.attributeUnsupported
    let errorSentinel = AXValueCreate(.axError, &unsupported)!
    var point = CGPoint(x: 4, y: 8)
    let pointValue = AXValueCreate(.cgPoint, &point)!
    let raw: [AnyObject] = [
      "AXButton" as NSString,
      errorSentinel,
      kCFNull,
      pointValue,
    ]
    let decoded = Accessibility.decodeAttributeValues(
      raw as CFArray,
      names: ["AXRole", "AXPlaceholderValue", "AXTitle", "AXPosition"]
    )
    XCTAssertEqual(Accessibility.string(from: decoded["AXRole"]), "AXButton")
    XCTAssertNil(decoded["AXPlaceholderValue"])
    XCTAssertNil(decoded["AXTitle"])
    XCTAssertNotNil(decoded["AXPosition"])
  }

  func testElementArrayIgnoresNonAXUIElementEntries() {
    let app = AXUIElementCreateApplication(ProcessInfo.processInfo.processIdentifier)
    var err = AXError.noValue
    let errorSentinel = AXValueCreate(.axError, &err)!
    let mixed: [AnyObject] = [app, kCFNull, "not-an-element" as NSString, errorSentinel]
    let elements = Accessibility.elementArray(mixed as CFArray)
    XCTAssertEqual(elements.count, 1)
  }

  func testSelectChildrenPrefersVisibleSubsetOnlyAboveCap() {
    let small = Accessibility.selectChildren(raw: [1, 2, 3], visible: [2], cap: 100)
    XCTAssertEqual(small.children, [1, 2, 3])
    XCTAssertFalse(small.truncated)

    let largeWithVisible = Accessibility.selectChildren(
      raw: Array(0..<200),
      visible: [10, 11, 12],
      cap: 100
    )
    XCTAssertEqual(largeWithVisible.children, [10, 11, 12])
    XCTAssertTrue(largeWithVisible.truncated)

    let largeWithManyVisible = Accessibility.selectChildren(
      raw: Array(0..<300),
      visible: Array(50..<200),
      cap: 100
    )
    XCTAssertEqual(largeWithManyVisible.children, Array(50..<150))
    XCTAssertTrue(largeWithManyVisible.truncated)

    let largeWithoutVisible = Accessibility.selectChildren(
      raw: Array(0..<200),
      visible: [],
      cap: 100
    )
    XCTAssertEqual(largeWithoutVisible.children, Array(0..<100))
    XCTAssertTrue(largeWithoutVisible.truncated)
  }

  func testDeadlineTracksMonotonicRemainingAndBoundsSnapshot() {
    let deadline = Deadline(seconds: 8, now: 100)
    XCTAssertFalse(deadline.hasPassed(now: 107.9))
    XCTAssertEqual(deadline.remaining(now: 107.5), 0.5, accuracy: 0.001)
    XCTAssertTrue(deadline.hasPassed(now: 108.0))
    XCTAssertEqual(deadline.remaining(now: 112.0), 0)

    let app = AXUIElementCreateApplication(ProcessInfo.processInfo.processIdentifier)
    let snapshot = Accessibility.snapshot(
      window: app,
      maxNodes: 100,
      maxDepth: 5,
      maxBytes: 65_536,
      maxSeconds: 0
    )
    XCTAssertTrue(snapshot.truncated)
    XCTAssertTrue(snapshot.nodes.isEmpty)
    XCTAssertNil(snapshot.rootIndex)
  }

  func testSessionCacheIsolatesThreadsPrunesDeadAndEvictsLRU() {
    final class FakeSession {
      var alive = true
      var elements: [String: String]
      init(_ elements: [String: String]) { self.elements = elements }
    }

    let cache = BoundedSessionCache<SessionKey, FakeSession>(capacity: 4)
    let threadA = SessionKey(threadId: "thread-a", pid: 42)
    let threadB = SessionKey(threadId: "thread-b", pid: 42)
    let sessionA = FakeSession(["0.1": "save-a"])
    let sessionB = FakeSession(["0.1": "cancel-b"])

    cache.insert(sessionA, for: threadA, isAlive: \.alive)
    cache.insert(sessionB, for: threadB, isAlive: \.alive)
    XCTAssertEqual(cache.get(threadA, isAlive: \.alive)?.elements["0.1"], "save-a")
    XCTAssertEqual(cache.get(threadB, isAlive: \.alive)?.elements["0.1"], "cancel-b")
    XCTAssertNil(cache.get(SessionKey(threadId: "thread-c", pid: 42), isAlive: \.alive))

    let deadKey = SessionKey(threadId: "thread-dead", pid: 99)
    let deadSession = FakeSession(["0": "gone"])
    let liveC = SessionKey(threadId: "thread-c", pid: 100)
    cache.insert(deadSession, for: deadKey, isAlive: \.alive)
    cache.insert(FakeSession(["0": "c"]), for: liveC, isAlive: \.alive)
    XCTAssertEqual(cache.count, 4)

    // Terminating deadSession should prune it instead of evicting live threadA.
    deadSession.alive = false
    let liveD = SessionKey(threadId: "thread-d", pid: 101)
    cache.insert(FakeSession(["0": "d"]), for: liveD, isAlive: \.alive)
    XCTAssertEqual(cache.count, 4)
    XCTAssertNotNil(cache.get(threadA, isAlive: \.alive))
    XCTAssertNil(cache.get(deadKey, isAlive: \.alive))

    // Touch threadB, liveC, liveD, threadA so threadB becomes oldest, then insert a 5th live session.
    _ = cache.get(liveC, isAlive: \.alive)
    _ = cache.get(liveD, isAlive: \.alive)
    _ = cache.get(threadA, isAlive: \.alive)
    let liveE = SessionKey(threadId: "thread-e", pid: 102)
    cache.insert(FakeSession(["0": "e"]), for: liveE, isAlive: \.alive)
    XCTAssertEqual(cache.count, 4)
    XCTAssertNil(cache.get(threadB, isAlive: \.alive))
    XCTAssertNotNil(cache.get(threadA, isAlive: \.alive))
    XCTAssertNotNil(cache.get(liveE, isAlive: \.alive))
  }

  func testRevealOnlyWhenTheElementCenterIsOutsideTheWindow() {
    let window = CGRect(x: 100, y: 100, width: 400, height: 300)
    XCTAssertFalse(
      Interaction.needsReveal(frame: CGRect(x: 150, y: 150, width: 20, height: 20), windowFrame: window)
    )
    XCTAssertTrue(
      Interaction.needsReveal(frame: CGRect(x: 150, y: 450, width: 20, height: 20), windowFrame: window)
    )
    XCTAssertFalse(
      Interaction.needsReveal(frame: .zero, windowFrame: window)
    )
  }

  func testBatchedFrameDecodesPointAndSizeValues() {
    var point = CGPoint(x: 12, y: 34)
    var size = CGSize(width: 56, height: 78)
    let position = AXValueCreate(.cgPoint, &point)
    let dimensions = AXValueCreate(.cgSize, &size)

    XCTAssertEqual(
      Accessibility.frame(position: position, size: dimensions),
      CGRect(x: 12, y: 34, width: 56, height: 78)
    )
    XCTAssertNil(Accessibility.frame(position: nil, size: dimensions))
  }

  func testActionNamesAreDeduplicatedAndSorted() {
    XCTAssertEqual(
      Accessibility.sortedActionNames(["AXPress", "AXShowMenu", "AXPress"], customActions: nil),
      ["AXPress", "AXShowMenu"]
    )
  }

  func testCaptureFitsBothPixelLimitsWithoutUpscaling() throws {
    for (width, height, scale, expectedWidth, expectedHeight) in [
      (400, 300, 2, 800, 600), (400, 300, 1, 400, 300),
      (2000, 500, 2, 1568, 392), (500, 2000, 1, 392, 1568),
      (1000, 1000, 2, 1072, 1072), (1, 4000, 1, 1, 1568),
    ] {
      let frame = CGRect(x: 0, y: 0, width: width, height: height)
      let config = try Screenshot.configuration(frame: frame, scale: CGFloat(scale))
      XCTAssertEqual(config.width, expectedWidth)
      XCTAssertEqual(config.height, expectedHeight)
      XCTAssertTrue(config.ignoreShadowsSingleWindow)
    }
    XCTAssertThrowsError(try Screenshot.configuration(frame: .zero, scale: 2))
    let frame = CGRect(x: 0, y: 0, width: 10, height: 20)
    XCTAssertThrowsError(try Screenshot.configuration(frame: frame, scale: .infinity))
  }

  func testDownscaledCoordinatesUseBothRoundedAxesAndExcludeFarEdges() throws {
    let frame = CGRect(x: -1700, y: 100, width: 1512, height: 982)
    let config = try Screenshot.configuration(frame: frame, scale: 2)
    let size = CGSize(width: config.width, height: config.height)
    XCTAssertLessThanOrEqual(config.width * config.height, 1_150_000)
    func map(_ x: CGFloat, _ y: CGFloat) throws -> CGPoint {
      try CoordinateMapper.screenPoint(windowFrame: frame, screenshotSize: size, x: x, y: y)
    }
    XCTAssertEqual(try map(0, 0), frame.origin)
    let center = try map(size.width / 2, size.height / 2)
    XCTAssertEqual(center.x, frame.midX, accuracy: 0.0001)
    XCTAssertEqual(center.y, frame.midY, accuracy: 0.0001)
    XCTAssertTrue(frame.contains(try map(size.width - 1, size.height - 1)))
    XCTAssertThrowsError(try map(size.width, 0))
    XCTAssertThrowsError(try map(0, size.height))
    XCTAssertThrowsError(try map(-1, 0))
    XCTAssertThrowsError(try map(0, .nan))
  }

  func testMalformedMouseAmountsNeverDefaultToAnAction() throws {
    XCTAssertEqual(try Interaction.clickCount(nil), 1)
    XCTAssertEqual(try Interaction.clickCount(.number(3)), 3)
    for value in [0, 1.5, 4, Double.greatestFiniteMagnitude] {
      XCTAssertThrowsError(try Interaction.clickCount(.number(value)))
    }
    XCTAssertEqual(try Interaction.scrollPages(nil), 1)
    XCTAssertEqual(try Interaction.scrollPages(.number(0.01)), 0.01)
    XCTAssertThrowsError(try Interaction.scrollPages(.null))
    XCTAssertThrowsError(try Interaction.scrollPages(.number(0)))
    XCTAssertThrowsError(try Interaction.scrollPages(.number(21)))
  }

  func testScrollUsesElementPagesOnTheRequestedAxisWithinBounds() throws {
    let frame = CGRect(x: 0, y: 0, width: 800, height: 40)
    func delta(_ direction: String, _ pages: Double) throws -> CGVector {
      try Interaction.scrollDelta(frame: frame, direction: direction, pages: pages)
    }
    XCTAssertEqual(try delta("up", 0.01), CGVector(dx: 0, dy: 1))
    XCTAssertEqual(try delta("down", 0.5), CGVector(dx: 0, dy: -20))
    XCTAssertEqual(try delta("left", 1), CGVector(dx: 800, dy: 0))
    XCTAssertEqual(try delta("right", 20), CGVector(dx: -10_000, dy: 0))
    XCTAssertThrowsError(try delta("diagonal", 1))
    XCTAssertThrowsError(try Interaction.scrollDelta(frame: .zero, direction: "up", pages: 1))
    for (direction, width, height) in [("down", 0, 40), ("right", 800, -1)] {
      let invalid = CGRect(x: 0, y: 0, width: width, height: height)
      XCTAssertThrowsError(try Interaction.scrollDelta(frame: invalid, direction: direction, pages: 1)) {
        XCTAssertEqual(($0 as? ComputerUseFailure)?.error.code, "action_not_supported")
      }
    }
  }

  func testCoordinateMapperUsesUpdatedFrameAndRejectsClearedScreenshot() throws {
    let movedPoint = try CoordinateMapper.screenPoint(
      windowFrame: CGRect(x: 300, y: 150, width: 500, height: 400),
      screenshotSize: CGSize(width: 1000, height: 800),
      x: 500,
      y: 400
    )
    XCTAssertEqual(movedPoint, CGPoint(x: 550, y: 350))

    XCTAssertThrowsError(
      try CoordinateMapper.screenPoint(
        windowFrame: CGRect(x: 300, y: 150, width: 500, height: 400),
        screenshotSize: .zero,
        x: 10,
        y: 10
      )
    ) { error in
      XCTAssertEqual((error as? ComputerUseFailure)?.error.code, "stale_element")
    }

    XCTAssertThrowsError(
      try CoordinateMapper.screenPoint(
        windowFrame: .zero,
        screenshotSize: CGSize(width: 1000, height: 800),
        x: 10,
        y: 10
      )
    ) { error in
      XCTAssertEqual((error as? ComputerUseFailure)?.error.code, "window_unavailable")
    }
  }
}
