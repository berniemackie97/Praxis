import AppKit
import CoreGraphics
import Foundation

public enum Input {
  public static func activate(_ app: NSRunningApplication) throws {
    if app.isActive { return }
    app.activate(options: [.activateAllWindows])
    let deadline = Date().addingTimeInterval(0.5)
    while !app.isActive && Date() < deadline {
      usleep(20_000)
    }
    guard app.isActive else {
      throw ComputerUseFailure(
        "app_not_running",
        "The app did not become active. It may have quit or be showing a system modal."
      )
    }
  }

  public static func move(to point: CGPoint) {
    CGEvent(
      mouseEventSource: CGEventSource(stateID: .hidSystemState),
      mouseType: .mouseMoved,
      mouseCursorPosition: point,
      mouseButton: .left
    )?.post(tap: .cghidEventTap)
  }

  public static func click(at point: CGPoint, button: String, count: Int) throws {
    let definition = try mouseDefinition(button)
    move(to: point)
    for click in 1...max(1, count) {
      guard
        let down = CGEvent(
          mouseEventSource: CGEventSource(stateID: .hidSystemState),
          mouseType: definition.down,
          mouseCursorPosition: point,
          mouseButton: definition.button
        ),
        let up = CGEvent(
          mouseEventSource: CGEventSource(stateID: .hidSystemState),
          mouseType: definition.up,
          mouseCursorPosition: point,
          mouseButton: definition.button
        )
      else {
        throw ComputerUseFailure("internal_error", "Could not create a mouse event.")
      }
      down.setIntegerValueField(.mouseEventClickState, value: Int64(click))
      up.setIntegerValueField(.mouseEventClickState, value: Int64(click))
      down.post(tap: .cghidEventTap)
      usleep(8_000)
      up.post(tap: .cghidEventTap)
      usleep(12_000)
    }
  }

  public static func drag(from: CGPoint, to: CGPoint) throws {
    let distance = hypot(to.x - from.x, to.y - from.y)
    guard distance <= 4_000 else {
      throw ComputerUseFailure("invalid_coordinates", "The drag is longer than 4000 points.")
    }
    let steps = max(2, min(160, Int(distance / 6)))
    move(to: from)
    guard
      let down = CGEvent(
        mouseEventSource: CGEventSource(stateID: .hidSystemState),
        mouseType: .leftMouseDown,
        mouseCursorPosition: from,
        mouseButton: .left
      )
    else {
      throw ComputerUseFailure("internal_error", "Could not create the drag start event.")
    }
    down.post(tap: .cghidEventTap)
    for step in 1...steps {
      let fraction = Double(step) / Double(steps)
      let point = CGPoint(
        x: from.x + (to.x - from.x) * fraction,
        y: from.y + (to.y - from.y) * fraction
      )
      CGEvent(
        mouseEventSource: CGEventSource(stateID: .hidSystemState),
        mouseType: .leftMouseDragged,
        mouseCursorPosition: point,
        mouseButton: .left
      )?.post(tap: .cghidEventTap)
      usleep(4_000)
    }
    CGEvent(
      mouseEventSource: CGEventSource(stateID: .hidSystemState),
      mouseType: .leftMouseUp,
      mouseCursorPosition: to,
      mouseButton: .left
    )?.post(tap: .cghidEventTap)
  }

  public static func scroll(at point: CGPoint, deltaX: Double, deltaY: Double) throws {
    move(to: point)
    let x = Int32(clamping: Int(deltaX.rounded()))
    let y = Int32(clamping: Int(deltaY.rounded()))
    guard x != 0 || y != 0 else { return }
    guard
      let event = CGEvent(
        scrollWheelEvent2Source: CGEventSource(stateID: .hidSystemState),
        units: .pixel,
        wheelCount: 2,
        wheel1: y,
        wheel2: x,
        wheel3: 0
      )
    else {
      throw ComputerUseFailure("internal_error", "Could not create a scroll event.")
    }
    event.location = point
    event.post(tap: .cghidEventTap)
  }

  public enum TypeSegment: Equatable, Sendable {
    case unicode([UniChar])
    case returnKey
    case tabKey
  }

  public static func typeSegments(for text: String, maxCodeUnits: Int = 20) -> [TypeSegment] {
    let limit = max(2, maxCodeUnits)
    var segments: [TypeSegment] = []
    var chunk: [UniChar] = []
    func flush() {
      guard !chunk.isEmpty else { return }
      segments.append(.unicode(chunk))
      chunk.removeAll(keepingCapacity: true)
    }
    for character in text {
      switch character {
      case "\n", "\r\n":
        flush()
        segments.append(.returnKey)
      case "\t":
        flush()
        segments.append(.tabKey)
      default:
        let units = character.utf16
        if chunk.count + units.count > limit { flush() }
        if units.count <= limit {
          chunk.append(contentsOf: units)
        } else {
          // A single grapheme can exceed the event budget. Keep each surrogate pair intact.
          for scalar in character.unicodeScalars {
            if chunk.count + scalar.utf16.count > limit { flush() }
            chunk.append(contentsOf: scalar.utf16)
          }
        }
      }
    }
    flush()
    return segments
  }

  static func keyboardPoster(
    for app: NSRunningApplication,
    frontmost: @escaping () -> NSRunningApplication? = { NSWorkspace.shared.frontmostApplication },
    send: @escaping (CGEvent, pid_t) -> Void = { $0.postToPid($1) }
  ) throws -> (CGEvent) throws -> Void {
    try SensitiveApps.check(frontmost()?.bundleIdentifier)
    try activate(app)
    return { event in
      try SensitiveApps.validateProcess(app, current: frontmost())
      // Focus can change between the check and delivery. Never route keys globally.
      send(event, app.processIdentifier)
    }
  }

  static func press(_ parsed: ParsedKey, post: (CGEvent) throws -> Void) throws {
    let source = CGEventSource(stateID: .hidSystemState)
    var active: CGEventFlags = []
    for code in parsed.modifierKeyCodes {
      active.insert(flag(for: code))
      guard let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true) else {
        throw ComputerUseFailure("internal_error", "Could not create a modifier key event.")
      }
      event.flags = active
      try post(event)
    }
    guard
      let down = CGEvent(keyboardEventSource: source, virtualKey: parsed.keyCode, keyDown: true),
      let up = CGEvent(keyboardEventSource: source, virtualKey: parsed.keyCode, keyDown: false)
    else {
      throw ComputerUseFailure("internal_error", "Could not create a keyboard event.")
    }
    down.flags = parsed.flags
    try post(down)
    up.flags = parsed.flags
    try post(up)
    for code in parsed.modifierKeyCodes.reversed() {
      active.remove(flag(for: code))
      guard let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false)
      else {
        throw ComputerUseFailure("internal_error", "Could not create a modifier release event.")
      }
      event.flags = active
      try post(event)
    }
  }

  static func type(_ text: String, post: (CGEvent) throws -> Void) throws {
    for segment in typeSegments(for: text) {
      switch segment {
      case .returnKey:
        try press(try KeyParser.parse("Return"), post: post)
      case .tabKey:
        try press(try KeyParser.parse("Tab"), post: post)
      case let .unicode(chunk):
        let source = CGEventSource(stateID: .hidSystemState)
        guard
          let down = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true),
          let up = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false)
        else {
          throw ComputerUseFailure("internal_error", "Could not create a Unicode keyboard event.")
        }
        down.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: chunk)
        try post(down)
        try post(up)
        usleep(2_000)
      }
    }
  }

  private struct MouseDefinition {
    let down: CGEventType
    let up: CGEventType
    let button: CGMouseButton
  }

  private static func mouseDefinition(_ button: String) throws -> MouseDefinition {
    switch button {
    case "left": return MouseDefinition(down: .leftMouseDown, up: .leftMouseUp, button: .left)
    case "right": return MouseDefinition(down: .rightMouseDown, up: .rightMouseUp, button: .right)
    case "middle": return MouseDefinition(down: .otherMouseDown, up: .otherMouseUp, button: .center)
    default:
      throw ComputerUseFailure("invalid_argument", "Unknown mouse button '\(button)'.")
    }
  }

  private static func flag(for code: CGKeyCode) -> CGEventFlags {
    switch code {
    case 55: return .maskCommand
    case 56: return .maskShift
    case 58: return .maskAlternate
    case 59: return .maskControl
    default: return []
    }
  }
}
