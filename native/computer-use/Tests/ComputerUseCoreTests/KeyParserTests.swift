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
    XCTAssertEqual(try KeyParser.parse("Return").keyCode, 36)
    XCTAssertEqual(try KeyParser.parse("Enter").keyCode, 36)
    XCTAssertEqual(try KeyParser.parse("ctrl+s"), try KeyParser.parse("control+s"))
    XCTAssertEqual(try KeyParser.parse("alt+Tab"), try KeyParser.parse("option+Tab"))
    XCTAssertEqual(try KeyParser.parse("KP_0").keyCode, 82)
    XCTAssertEqual(try KeyParser.parse("Up").keyCode, 126)
  }

  func testXKeysymsUseTheSameKeyAndModifiersAsLiteralChords() throws {
    for (alias, literal) in [
      ("KP_Add", "KP_Plus"), ("KP_Subtract", "KP_Minus"), ("Caps_Lock", "CapsLock"),
      ("ctrl+plus", "ctrl++"), ("super+equal", "super+="), ("shift+question", "shift+?"),
      ("alt+bracketleft", "alt+["), ("ctrl+braceleft", "ctrl+{"), ("asciitilde", "~"),
    ] {
      XCTAssertEqual(try KeyParser.parse(alias), try KeyParser.parse(literal), alias)
    }
    XCTAssertThrowsError(try KeyParser.parse("ctrl+s Return"))
  }

  func testModifierAliases() throws {
    let cmdC = try KeyParser.parse("cmd+c")
    XCTAssertEqual(cmdC.keyCode, 8)
    XCTAssertEqual(cmdC.flags, .maskCommand)
    XCTAssertEqual(cmdC.modifierKeyCodes, [55])

    let optTab = try KeyParser.parse("option+Tab")
    XCTAssertEqual(optTab.keyCode, 48)
    XCTAssertEqual(optTab.flags, .maskAlternate)
    XCTAssertEqual(optTab.modifierKeyCodes, [58])

    let ctrlShiftA = try KeyParser.parse("control+shift+a")
    XCTAssertEqual(ctrlShiftA.keyCode, 0)
    XCTAssertEqual(ctrlShiftA.flags, [.maskControl, .maskShift])
    XCTAssertEqual(ctrlShiftA.modifierKeyCodes, [59, 56])
  }

  func testPlusKeyAndChord() throws {
    let plus = try KeyParser.parse("+")
    XCTAssertEqual(plus.keyCode, 24)
    XCTAssertEqual(plus.flags, .maskShift)
    XCTAssertEqual(plus.modifierKeyCodes, [56])

    let zoomIn = try KeyParser.parse("super++")
    XCTAssertEqual(zoomIn.keyCode, 24)
    XCTAssertEqual(zoomIn.flags, [.maskCommand, .maskShift])
    XCTAssertEqual(zoomIn.modifierKeyCodes, [55, 56])

    XCTAssertThrowsError(try KeyParser.parse("super+"))
    XCTAssertThrowsError(try KeyParser.parse("++"))
  }

  func testUnknownKeyFailsClosed() {
    XCTAssertThrowsError(try KeyParser.parse("ctrl+not-a-key"))
  }
}
