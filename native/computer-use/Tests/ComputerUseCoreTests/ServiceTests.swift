import ApplicationServices
import CoreGraphics
import Foundation
import XCTest

@testable import ComputerUseCore

final class ServiceTests: XCTestCase {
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

  func testLockedScreenIsReportedBeforeAnyAXWork() async {
    let service = ComputerUseService(
      accessibilityTrusted: { true },
      screenLocked: { true }
    )

    let response = await service.handle(
      line: #"{"id":1,"op":"press_key","params":{"app":"Finder","key":"a"}}"#
    )
    XCTAssertFalse(response.ok)
    XCTAssertEqual(response.error?.code, "screen_locked")
  }

  func testScreenLockReadsTheWindowServerSessionFlag() {
    XCTAssertTrue(ScreenLock.isLocked([ScreenLock.sessionKey: NSNumber(value: true)]))
    XCTAssertFalse(ScreenLock.isLocked([ScreenLock.sessionKey: NSNumber(value: false)]))
    XCTAssertFalse(ScreenLock.isLocked([:]))
    XCTAssertFalse(ScreenLock.isLocked(nil))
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
