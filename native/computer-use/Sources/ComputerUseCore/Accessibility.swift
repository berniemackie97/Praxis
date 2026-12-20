import AppKit
@preconcurrency import ApplicationServices
import Foundation

public struct AXFrame: Codable, Equatable, Sendable {
  public let x: Double
  public let y: Double
  public let width: Double
  public let height: Double
}

public struct AXNodeRecord: Codable, Sendable {
  public let index: String
  public let role: String
  public let subrole: String?
  public let title: String?
  public let description: String?
  public let value: String?
  public let placeholder: String?
  public let enabled: Bool?
  public let focused: Bool?
  public let selected: Bool?
  public let actions: [String]
  public let children: [String]
  public let frame: AXFrame?
}

public struct AXSnapshot {
  public let rootIndex: String?
  public let nodes: [AXNodeRecord]
  public let elements: [String: AXUIElement]
  public let truncated: Bool
}

public enum Accessibility {
  public static func trusted() -> Bool {
    AXIsProcessTrusted()
  }

  public static func requestTrust() -> Bool {
    let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
    return AXIsProcessTrustedWithOptions(options)
  }

  public static func application(pid: pid_t) -> AXUIElement {
    AXUIElementCreateApplication(pid)
  }

  public static func copyAttribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    let result = AXUIElementCopyAttributeValue(element, name as CFString, &value)
    return result == .success ? value : nil
  }

  public static func stringAttribute(_ element: AXUIElement, _ name: String) -> String? {
    guard let value = copyAttribute(element, name) else { return nil }
    if let string = value as? String { return string }
    if let number = value as? NSNumber { return number.stringValue }
    if let attributed = value as? NSAttributedString { return attributed.string }
    return nil
  }

  public static func boolAttribute(_ element: AXUIElement, _ name: String) -> Bool? {
    (copyAttribute(element, name) as? NSNumber)?.boolValue
  }

  public static func element(_ value: CFTypeRef?) -> AXUIElement? {
    guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return unsafeBitCast(value, to: AXUIElement.self)
  }

  public static func elementArray(_ value: CFTypeRef?) -> [AXUIElement] {
    guard let value, CFGetTypeID(value) == CFArrayGetTypeID() else { return [] }
    let array = unsafeBitCast(value, to: CFArray.self)
    var result: [AXUIElement] = []
    result.reserveCapacity(CFArrayGetCount(array))
    for index in 0..<CFArrayGetCount(array) {
      guard let raw = CFArrayGetValueAtIndex(array, index) else { continue }
      result.append(unsafeBitCast(raw, to: AXUIElement.self))
    }
    return result
  }

  public static func children(_ element: AXUIElement) -> [AXUIElement] {
    if let ordered = copyAttribute(element, "AXChildrenInNavigationOrder"), !elementArray(ordered).isEmpty {
      return elementArray(ordered)
    }
    return elementArray(copyAttribute(element, kAXChildrenAttribute as String))
  }

  public static func actionNames(_ element: AXUIElement) -> [String] {
    var names: CFArray?
    guard AXUIElementCopyActionNames(element, &names) == .success, let names else { return [] }
    return (names as? [String]) ?? []
  }

  public static func customActionNames(_ element: AXUIElement) -> [String] {
    elementArray(copyAttribute(element, "AXCustomActions")).compactMap { action in
      stringAttribute(action, kAXDescriptionAttribute as String)
        ?? stringAttribute(action, kAXTitleAttribute as String)
    }
  }

  public static func allActionNames(_ element: AXUIElement) -> [String] {
    Array(Set(actionNames(element) + customActionNames(element))).sorted()
  }

  public static func perform(_ element: AXUIElement, action: String) -> AXError {
    AXUIElementPerformAction(element, action as CFString)
  }

  public static func performSecondary(_ element: AXUIElement, action: String) -> AXError {
    if actionNames(element).contains(action) {
      return perform(element, action: action)
    }
    for custom in elementArray(copyAttribute(element, "AXCustomActions")) {
      let name =
        stringAttribute(custom, kAXDescriptionAttribute as String)
        ?? stringAttribute(custom, kAXTitleAttribute as String)
      if name == action {
        return perform(custom, action: kAXPressAction as String)
      }
    }
    return .actionUnsupported
  }

  public static func isSettable(_ element: AXUIElement, _ name: String) -> Bool {
    var settable = DarwinBoolean(false)
    let result = AXUIElementIsAttributeSettable(element, name as CFString, &settable)
    return result == .success && settable.boolValue
  }

  public static func setValue(_ element: AXUIElement, _ value: String) -> AXError {
    AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, value as CFString)
  }

  public static func setFocused(_ element: AXUIElement) {
    _ = AXUIElementSetAttributeValue(element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
  }

  public static func value(_ element: AXUIElement) -> String? {
    stringAttribute(element, kAXValueAttribute as String)
  }

  public static func selectedRange(_ element: AXUIElement) -> NSRange? {
    guard let raw = copyAttribute(element, kAXSelectedTextRangeAttribute as String),
      CFGetTypeID(raw) == AXValueGetTypeID()
    else { return nil }
    let value = unsafeBitCast(raw, to: AXValue.self)
    var range = CFRange()
    guard AXValueGetValue(value, .cfRange, &range) else { return nil }
    return NSRange(location: range.location, length: range.length)
  }

  public static func setSelectedRange(_ element: AXUIElement, _ range: NSRange) -> AXError {
    var value = CFRange(location: range.location, length: range.length)
    guard let axValue = AXValueCreate(.cfRange, &value) else { return .failure }
    return AXUIElementSetAttributeValue(
      element,
      kAXSelectedTextRangeAttribute as CFString,
      axValue
    )
  }

  public static func frame(_ element: AXUIElement) -> CGRect? {
    guard let positionRaw = copyAttribute(element, kAXPositionAttribute as String),
      let sizeRaw = copyAttribute(element, kAXSizeAttribute as String),
      CFGetTypeID(positionRaw) == AXValueGetTypeID(),
      CFGetTypeID(sizeRaw) == AXValueGetTypeID()
    else { return nil }
    var point = CGPoint.zero
    var size = CGSize.zero
    let position = unsafeBitCast(positionRaw, to: AXValue.self)
    let dimensions = unsafeBitCast(sizeRaw, to: AXValue.self)
    guard AXValueGetValue(position, .cgPoint, &point),
      AXValueGetValue(dimensions, .cgSize, &size)
    else { return nil }
    return CGRect(origin: point, size: size)
  }

  public static func keyWindow(_ application: AXUIElement) -> AXUIElement? {
    if let focused = element(copyAttribute(application, kAXFocusedWindowAttribute as String)) {
      return focused
    }
    if let main = element(copyAttribute(application, kAXMainWindowAttribute as String)) {
      return main
    }
    return elementArray(copyAttribute(application, kAXWindowsAttribute as String)).first
  }

  public static func snapshot(
    window: AXUIElement,
    maxNodes: Int,
    maxDepth: Int,
    maxBytes: Int
  ) -> AXSnapshot {
    var nodes: [AXNodeRecord] = []
    var elements: [String: AXUIElement] = [:]
    var bytes = 0
    var truncated = false

    func visit(_ element: AXUIElement, path: String, depth: Int) {
      if nodes.count >= maxNodes || bytes >= maxBytes {
        truncated = true
        return
      }
      let role = stringAttribute(element, kAXRoleAttribute as String) ?? "AXUnknown"
      let subrole = stringAttribute(element, kAXSubroleAttribute as String)
      let title = stringAttribute(element, kAXTitleAttribute as String)
      let description = stringAttribute(element, kAXDescriptionAttribute as String)
      let placeholder = stringAttribute(element, kAXPlaceholderValueAttribute as String)
      let secure =
        role == (kAXTextFieldRole as String)
        && subrole == (kAXSecureTextFieldSubrole as String)
      let rawValue = secure ? nil : value(element)
      let valueText = rawValue.map { String($0.prefix(2_000)) }
      let enabled = boolAttribute(element, kAXEnabledAttribute as String)
      let focused = boolAttribute(element, kAXFocusedAttribute as String)
      let selected = boolAttribute(element, kAXSelectedAttribute as String)
      let actions = allActionNames(element)
      let frameValue = frame(element).map {
        AXFrame(
          x: Double($0.origin.x),
          y: Double($0.origin.y),
          width: Double($0.size.width),
          height: Double($0.size.height)
        )
      }

      let rawChildren = children(element)
      let childElements = rawChildren.prefix(100)
      if rawChildren.count > childElements.count { truncated = true }
      var childPaths: [String] = []
      childPaths.reserveCapacity(childElements.count)
      for (index, _) in childElements.enumerated() {
        childPaths.append("\(path).\(index)")
      }

      let record = AXNodeRecord(
        index: path,
        role: role,
        subrole: subrole,
        title: title.map { String($0.prefix(500)) },
        description: description.map { String($0.prefix(500)) },
        value: valueText,
        placeholder: placeholder.map { String($0.prefix(500)) },
        enabled: enabled,
        focused: focused,
        selected: selected,
        actions: actions,
        children: childPaths,
        frame: frameValue
      )
      nodes.append(record)
      elements[path] = element
      bytes += estimatedBytes(record)

      if depth >= maxDepth {
        if !childElements.isEmpty { truncated = true }
        return
      }
      for (index, child) in childElements.enumerated() {
        visit(child, path: "\(path).\(index)", depth: depth + 1)
      }
    }

    visit(window, path: "0", depth: 0)
    return AXSnapshot(
      rootIndex: nodes.isEmpty ? nil : "0",
      nodes: nodes,
      elements: elements,
      truncated: truncated
    )
  }

  private static func estimatedBytes(_ node: AXNodeRecord) -> Int {
    var total = node.index.utf8.count + node.role.utf8.count + 64
    for text in [node.subrole, node.title, node.description, node.value, node.placeholder] {
      total += text?.utf8.count ?? 0
    }
    total += node.actions.reduce(0) { $0 + $1.utf8.count + 4 }
    total += node.children.reduce(0) { $0 + $1.utf8.count + 4 }
    return total
  }
}
