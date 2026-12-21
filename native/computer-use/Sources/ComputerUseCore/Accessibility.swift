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

  public static func application(pid: pid_t) -> AXUIElement {
    let element = AXUIElementCreateApplication(pid)
    _ = AXUIElementSetMessagingTimeout(element, 2.0)
    return element
  }

  public static func copyAttribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    let result = AXUIElementCopyAttributeValue(element, name as CFString, &value)
    return result == .success ? value : nil
  }

  /**
   * Decodes the CFArray returned by `AXUIElementCopyMultipleAttributeValues`.
   * Unsupported or missing attributes arrive as `CFNull` or `AXValue(.axError)` and are omitted.
   */
  public static func decodeAttributeValues(
    _ raw: CFArray,
    names: [String]
  ) -> [String: CFTypeRef] {
    var values: [String: CFTypeRef] = [:]
    for index in 0..<min(CFArrayGetCount(raw), names.count) {
      guard let pointer = CFArrayGetValueAtIndex(raw, index) else { continue }
      let value = unsafeBitCast(pointer, to: CFTypeRef.self)
      if CFGetTypeID(value) == CFNullGetTypeID() { continue }
      if CFGetTypeID(value) == AXValueGetTypeID() {
        let axValue = unsafeBitCast(value, to: AXValue.self)
        if AXValueGetType(axValue) == .axError { continue }
      }
      values[names[index]] = value
    }
    return values
  }

  /**
   * Reads several attributes in one AX round trip. Unsupported attributes are absent
   * from the result; falls back to single reads only when the target does not implement batching.
   */
  public static func attributeValues(
    _ element: AXUIElement,
    _ names: [String],
    deadline: Deadline? = nil
  ) -> [String: CFTypeRef] {
    guard !names.isEmpty else { return [:] }
    var raw: CFArray?
    let result = AXUIElementCopyMultipleAttributeValues(
      element,
      names as CFArray,
      AXCopyMultipleAttributeOptions(rawValue: 0),
      &raw
    )
    if result == .success, let raw {
      return decodeAttributeValues(raw, names: names)
    }
    if result == .notImplemented {
      var values: [String: CFTypeRef] = [:]
      for name in names {
        if deadline?.hasPassed() == true { break }
        if let value = copyAttribute(element, name) {
          values[name] = value
        }
      }
      return values
    }
    return [:]
  }

  public static func isValid(_ element: AXUIElement) -> Bool {
    _ = AXUIElementSetMessagingTimeout(element, 2.0)
    var value: CFTypeRef?
    let result = AXUIElementCopyAttributeValue(element, kAXRoleAttribute as CFString, &value)
    return result != .invalidUIElement && result != .cannotComplete
  }

  public static func string(from value: CFTypeRef?) -> String? {
    guard let value else { return nil }
    if let string = value as? String { return string }
    if let number = value as? NSNumber { return number.stringValue }
    if let attributed = value as? NSAttributedString { return attributed.string }
    return nil
  }

  public static func bool(from value: CFTypeRef?) -> Bool? {
    (value as? NSNumber)?.boolValue
  }

  public static func stringAttribute(_ element: AXUIElement, _ name: String) -> String? {
    string(from: copyAttribute(element, name))
  }

  public static func boolAttribute(_ element: AXUIElement, _ name: String) -> Bool? {
    bool(from: copyAttribute(element, name))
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
      let item = unsafeBitCast(raw, to: CFTypeRef.self)
      guard CFGetTypeID(item) == AXUIElementGetTypeID() else { continue }
      result.append(unsafeBitCast(item, to: AXUIElement.self))
    }
    return result
  }

  /** Very large containers expose a visible subset; prefer it so the cap keeps what is on screen. */
  public static func selectChildren<T>(
    raw: [T],
    visible: [T],
    cap: Int = 100
  ) -> (children: [T], truncated: Bool) {
    let selected =
      raw.count > cap && !visible.isEmpty && visible.count < raw.count
      ? Array(visible.prefix(cap))
      : Array(raw.prefix(cap))
    return (selected, raw.count > selected.count)
  }

  /** Navigation order wins over the raw child array, as in the reference's AX traversal. */
  public static func children(in values: [String: CFTypeRef]) -> [AXUIElement] {
    let ordered = elementArray(values["AXChildrenInNavigationOrder"])
    return ordered.isEmpty ? elementArray(values[kAXChildrenAttribute as String]) : ordered
  }

  public static func children(_ element: AXUIElement) -> [AXUIElement] {
    children(in: attributeValues(element, ["AXChildrenInNavigationOrder", kAXChildrenAttribute as String]))
  }

  public static func actionNames(_ element: AXUIElement) -> [String] {
    var names: CFArray?
    guard AXUIElementCopyActionNames(element, &names) == .success, let names else { return [] }
    return (names as? [String]) ?? []
  }

  public static func customActionNames(
    from value: CFTypeRef?,
    deadline: Deadline? = nil
  ) -> [String] {
    var names: [String] = []
    for action in elementArray(value) {
      if deadline?.hasPassed() == true { break }
      let timeout = Float(min(2.0, max(0.05, deadline?.remaining() ?? 2.0)))
      _ = AXUIElementSetMessagingTimeout(action, timeout)
      if let name =
        stringAttribute(action, kAXDescriptionAttribute as String)
        ?? stringAttribute(action, kAXTitleAttribute as String)
      {
        names.append(name)
      }
    }
    return names
  }

  public static func customActionNames(_ element: AXUIElement) -> [String] {
    customActionNames(from: copyAttribute(element, "AXCustomActions"))
  }

  public static func allActionNames(_ element: AXUIElement) -> [String] {
    Array(Set(actionNames(element) + customActionNames(element))).sorted()
  }

  public static func sortedActionNames(
    _ actions: [String],
    customActions: CFTypeRef?,
    deadline: Deadline? = nil
  ) -> [String] {
    Array(Set(actions + customActionNames(from: customActions, deadline: deadline))).sorted()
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

  public static func setSelectedRange(_ element: AXUIElement, _ range: NSRange) -> AXError {
    var value = CFRange(location: range.location, length: range.length)
    guard let axValue = AXValueCreate(.cfRange, &value) else { return .failure }
    return AXUIElementSetAttributeValue(
      element,
      kAXSelectedTextRangeAttribute as CFString,
      axValue
    )
  }

  public static func frame(position: CFTypeRef?, size: CFTypeRef?) -> CGRect? {
    guard let position, let size,
      CFGetTypeID(position) == AXValueGetTypeID(),
      CFGetTypeID(size) == AXValueGetTypeID()
    else { return nil }
    var point = CGPoint.zero
    var dimensions = CGSize.zero
    let positionValue = unsafeBitCast(position, to: AXValue.self)
    let sizeValue = unsafeBitCast(size, to: AXValue.self)
    guard AXValueGetValue(positionValue, .cgPoint, &point),
      AXValueGetValue(sizeValue, .cgSize, &dimensions)
    else { return nil }
    return CGRect(origin: point, size: dimensions)
  }

  public static func frame(_ element: AXUIElement) -> CGRect? {
    let values = attributeValues(element, [kAXPositionAttribute as String, kAXSizeAttribute as String])
    return frame(
      position: values[kAXPositionAttribute as String],
      size: values[kAXSizeAttribute as String]
    )
  }

  public static func keyWindow(_ application: AXUIElement) -> AXUIElement? {
    let window =
      element(copyAttribute(application, kAXFocusedWindowAttribute as String))
      ?? element(copyAttribute(application, kAXMainWindowAttribute as String))
      ?? elementArray(copyAttribute(application, kAXWindowsAttribute as String)).first
    if let window {
      _ = AXUIElementSetMessagingTimeout(window, 2.0)
    }
    return window
  }

  public static func snapshot(
    window: AXUIElement,
    maxNodes: Int,
    maxDepth: Int,
    maxBytes: Int,
    maxSeconds: Double = 8
  ) -> AXSnapshot {
    var nodes: [AXNodeRecord] = []
    var elements: [String: AXUIElement] = [:]
    var bytes = 0
    var truncated = false
    let deadline = Deadline(seconds: maxSeconds)

    func visit(_ element: AXUIElement, path: String, depth: Int) {
      if nodes.count >= maxNodes || bytes >= maxBytes || deadline.hasPassed() {
        truncated = true
        return
      }
      // Children inherit no timeout; cap each element's AX IPC to the smaller of 2s and the remaining budget.
      let callTimeout = Float(min(2.0, max(0.05, deadline.remaining())))
      _ = AXUIElementSetMessagingTimeout(element, callTimeout)
      let values = attributeValues(
        element,
        [
          kAXRoleAttribute as String,
          kAXSubroleAttribute as String,
          kAXTitleAttribute as String,
          kAXDescriptionAttribute as String,
          kAXPlaceholderValueAttribute as String,
          kAXValueAttribute as String,
          kAXEnabledAttribute as String,
          kAXFocusedAttribute as String,
          kAXSelectedAttribute as String,
          kAXPositionAttribute as String,
          kAXSizeAttribute as String,
          kAXChildrenAttribute as String,
          "AXChildrenInNavigationOrder",
          "AXVisibleChildren",
          "AXCustomActions",
        ],
        deadline: deadline
      )
      let role = string(from: values[kAXRoleAttribute as String]) ?? "AXUnknown"
      let subrole = string(from: values[kAXSubroleAttribute as String])
      let title = string(from: values[kAXTitleAttribute as String])
      let description = string(from: values[kAXDescriptionAttribute as String])
      let placeholder = string(from: values[kAXPlaceholderValueAttribute as String])
      let secure =
        role == (kAXTextFieldRole as String)
        && subrole == (kAXSecureTextFieldSubrole as String)
      let rawValue = secure ? nil : string(from: values[kAXValueAttribute as String])
      let valueText = rawValue.map { String($0.prefix(2_000)) }
      let enabled = bool(from: values[kAXEnabledAttribute as String])
      let focused = bool(from: values[kAXFocusedAttribute as String])
      let selected = bool(from: values[kAXSelectedAttribute as String])
      let actions: [String]
      if deadline.hasPassed() {
        truncated = true
        actions = []
      } else {
        let actionTimeout = Float(min(2.0, max(0.05, deadline.remaining())))
        _ = AXUIElementSetMessagingTimeout(element, actionTimeout)
        actions = sortedActionNames(
          actionNames(element),
          customActions: values["AXCustomActions"],
          deadline: deadline
        )
      }
      let frameValue = frame(
        position: values[kAXPositionAttribute as String],
        size: values[kAXSizeAttribute as String]
      ).map {
        AXFrame(
          x: Double($0.origin.x),
          y: Double($0.origin.y),
          width: Double($0.size.width),
          height: Double($0.size.height)
        )
      }

      let rawChildren = children(in: values)
      let visibleChildren = elementArray(values["AXVisibleChildren"])
      let selection = selectChildren(raw: rawChildren, visible: visibleChildren, cap: 100)
      let childElements = selection.children
      if selection.truncated { truncated = true }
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
        if nodes.count >= maxNodes || bytes >= maxBytes || deadline.hasPassed() {
          truncated = true
          break
        }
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
