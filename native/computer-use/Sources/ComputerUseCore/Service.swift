import AppKit
import ApplicationServices
import Foundation

public struct ComputerUseAppInfo: Codable, Sendable {
  public let name: String
  public let bundleIdentifier: String
  public let path: String
  public let pid: Int?
  public let running: Bool
  public let active: Bool
  public let lastUsedAt: String?
  public let useCount: Int
}

public struct ComputerUseWindowInfo: Codable, Sendable {
  public let title: String
  public let frame: AXFrame
  public let scaleFactor: Double
}

public struct ComputerUsePermissions: Codable, Sendable {
  public let accessibility: Bool
  public let screenRecording: Bool
}

private struct StatePayload: Codable {
  let app: ComputerUseAppInfo
  let window: ComputerUseWindowInfo
  let permissions: ComputerUsePermissions
  let rootIndex: String?
  let nodes: [AXNodeRecord]
  let truncated: Bool
  let screenshot: ScreenshotPayload?
}

private struct ScreenshotPayload: Codable {
  let mimeType: String
  let data: String
  let width: Int
  let height: Int
}

private struct ListAppsPayload: Codable {
  let apps: [ComputerUseAppInfo]
}

private struct ActionPayload: Codable {
  let app: ComputerUseAppInfo?
  let action: String
  let elementIndex: String?
  let dispatch: String?
  let characters: Int?
  let message: String
}

/// One agent thread's view of one app. Keying by thread keeps two threads from
/// overwriting each other's element maps while they drive the same app.
public struct SessionKey: Hashable, Sendable {
  public let threadId: String
  public let pid: pid_t

  public init(threadId: String, pid: pid_t) {
    self.threadId = threadId
    self.pid = pid
  }
}

/// Bounded LRU session store that prunes dead entries before evicting live ones.
public final class BoundedSessionCache<Key: Hashable, Value> {
  private struct Entry {
    var value: Value
    var lastUsed: UInt64
  }

  private let capacity: Int
  private var entries: [Key: Entry] = [:]
  private var tick: UInt64 = 0

  public init(capacity: Int = 4) {
    self.capacity = max(1, capacity)
  }

  public var count: Int { entries.count }

  public func get(_ key: Key, isAlive: (Value) -> Bool) -> Value? {
    guard var entry = entries[key] else { return nil }
    guard isAlive(entry.value) else {
      entries.removeValue(forKey: key)
      return nil
    }
    tick += 1
    entry.lastUsed = tick
    entries[key] = entry
    return entry.value
  }

  public func insert(_ value: Value, for key: Key, isAlive: (Value) -> Bool) {
    entries.removeValue(forKey: key)
    entries = entries.filter { isAlive($0.value.value) }
    while entries.count >= capacity,
      let oldest = entries.min(by: { $0.value.lastUsed < $1.value.lastUsed })
    {
      entries.removeValue(forKey: oldest.key)
    }
    tick += 1
    entries[key] = Entry(value: value, lastUsed: tick)
  }
}

private final class AppSession {
  let key: SessionKey
  let running: NSRunningApplication
  let application: AXUIElement
  var window: AXUIElement
  var windowFrame: CGRect
  var windowTitle: String
  var scale: CGFloat
  var screenshotSize: CGSize
  var elements: [String: AXUIElement]
  var lastUsed: Date

  init(
    key: SessionKey,
    running: NSRunningApplication,
    application: AXUIElement,
    window: AXUIElement,
    windowFrame: CGRect,
    windowTitle: String,
    scale: CGFloat
  ) {
    self.key = key
    self.running = running
    self.application = application
    self.window = window
    self.windowFrame = windowFrame
    self.windowTitle = windowTitle
    self.scale = scale
    self.screenshotSize = .zero
    self.elements = [:]
    self.lastUsed = Date()
  }
}

public struct DisplayBounds: Equatable, Sendable {
  public let cocoaFrame: CGRect
  public let scaleFactor: CGFloat

  public init(cocoaFrame: CGRect, scaleFactor: CGFloat) {
    self.cocoaFrame = cocoaFrame
    self.scaleFactor = scaleFactor
  }
}

public enum DisplayScale {
  public static func backingScaleFactor(
    for quartzFrame: CGRect,
    screens: [DisplayBounds],
    fallback: CGFloat = 2
  ) -> CGFloat {
    guard let primary = screens.first else { return fallback }
    let cocoaRect = CGRect(
      x: quartzFrame.origin.x,
      y: primary.cocoaFrame.height - quartzFrame.maxY,
      width: quartzFrame.width,
      height: quartzFrame.height
    )
    let center = CGPoint(x: cocoaRect.midX, y: cocoaRect.midY)
    var best: (scale: CGFloat, area: CGFloat)?
    for screen in screens {
      let intersection = screen.cocoaFrame.intersection(cocoaRect)
      if !intersection.isNull, !intersection.isEmpty {
        let area = intersection.width * intersection.height
        if best == nil || area > best!.area {
          best = (screen.scaleFactor, area)
        }
      }
    }
    if let best { return best.scale }
    if let containing = screens.first(where: { $0.cocoaFrame.contains(center) }) {
      return containing.scaleFactor
    }
    return fallback
  }

  static func currentScale(for quartzFrame: CGRect) -> CGFloat {
    let screens = NSScreen.screens.map {
      DisplayBounds(cocoaFrame: $0.frame, scaleFactor: $0.backingScaleFactor)
    }
    return backingScaleFactor(
      for: quartzFrame,
      screens: screens,
      fallback: NSScreen.main?.backingScaleFactor ?? 2
    )
  }
}

public enum CoordinateMapper {
  public static func screenPoint(
    windowFrame: CGRect,
    screenshotSize: CGSize,
    x: Double,
    y: Double
  ) throws -> CGPoint {
    guard screenshotSize.width > 0, screenshotSize.height > 0 else {
      throw ComputerUseFailure(
        "stale_element",
        "No screenshot is available for coordinate mapping. Call get_app_state first."
      )
    }
    guard windowFrame.width > 0, windowFrame.height > 0 else {
      throw ComputerUseFailure(
        "window_unavailable",
        "The app's key window has no on-screen bounds. Call get_app_state again."
      )
    }
    guard x >= 0, y >= 0, x <= screenshotSize.width, y <= screenshotSize.height else {
      throw ComputerUseFailure(
        "invalid_coordinates",
        "The point is outside the last screenshot (\(Int(screenshotSize.width))x\(Int(screenshotSize.height)))."
      )
    }
    let scaleX = windowFrame.width / screenshotSize.width
    let scaleY = windowFrame.height / screenshotSize.height
    return CGPoint(
      x: windowFrame.origin.x + x * scaleX,
      y: windowFrame.origin.y + y * scaleY
    )
  }
}

public final class ComputerUseService {
  private let sessions = BoundedSessionCache<SessionKey, AppSession>(capacity: 4)
  private let accessibilityTrusted: () -> Bool
  private let screenLocked: () -> Bool

  public init(
    accessibilityTrusted: @escaping () -> Bool = Accessibility.trusted,
    screenLocked: @escaping () -> Bool = ScreenLock.current
  ) {
    self.accessibilityTrusted = accessibilityTrusted
    self.screenLocked = screenLocked
  }

  public func run() async {
    while let line = readLine(strippingNewline: true) {
      if line.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
      let response = await handle(line: line)
      emit(response)
      if response.ok, case let .object(object)? = response.result,
        object["shutdown"] == .bool(true)
      {
        return
      }
    }
  }

  func handle(line: String) async -> HelperResponse {
    let request: HelperRequest
    do {
      request = try JSONDecoder().decode(HelperRequest.self, from: Data(line.utf8))
    } catch {
      return .failure(
        id: 0,
        error: HelperError(code: "invalid_argument", message: "Malformed request: \(error)")
      )
    }
    do {
      let result = try await dispatch(request)
      return .success(id: request.id, result: result)
    } catch let failure as ComputerUseFailure {
      return .failure(id: request.id, error: failure.error)
    } catch {
      return .failure(
        id: request.id,
        error: HelperError(
          code: "internal_error",
          message: "The native helper failed: \(error.localizedDescription)"
        )
      )
    }
  }

  private func dispatch(_ request: HelperRequest) async throws -> JSONValue {
    let params = request.params ?? .object([:])
    switch request.op {
    case "ping":
      return .object([
        "version": .string("1"),
        "platform": .string("macOS"),
        "accessibility": .bool(accessibilityTrusted()),
        "screenRecording": .bool(Screenshot.hasPermission()),
      ])
    case "list_apps":
      return try JSONBridge.value(ListAppsPayload(apps: listApps()))
    case "get_app_state":
      return try await getAppState(params)
    case "click":
      return try click(params)
    case "perform_secondary_action":
      return try performSecondaryAction(params)
    case "set_value":
      return try setValue(params)
    case "select_text":
      return try selectText(params)
    case "scroll":
      return try scroll(params)
    case "drag":
      return try drag(params)
    case "press_key":
      return try pressKey(params)
    case "type_text":
      return try typeText(params)
    case "shutdown":
      return .object(["shutdown": .bool(true)])
    default:
      throw ComputerUseFailure("invalid_argument", "Unknown operation '\(request.op)'.")
    }
  }

  private func listApps() -> [ComputerUseAppInfo] {
    let running = NSWorkspace.shared.runningApplications
      .filter { $0.activationPolicy != .prohibited && $0.bundleIdentifier != nil }
      .prefix(200)
      .map(appInfo)
    return running.sorted {
      if $0.active != $1.active { return $0.active }
      return $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending
    }
  }

  private func appInfo(_ app: NSRunningApplication) -> ComputerUseAppInfo {
    ComputerUseAppInfo(
      name: app.localizedName ?? app.bundleIdentifier ?? "Unknown",
      bundleIdentifier: app.bundleIdentifier ?? "",
      path: app.bundleURL?.path ?? app.executableURL?.path ?? "",
      pid: Int(app.processIdentifier),
      running: !app.isTerminated,
      active: app.isActive,
      lastUsedAt: nil,
      useCount: 0
    )
  }

  private func allowed(_ app: NSRunningApplication) throws -> NSRunningApplication {
    try SensitiveApps.check(app.bundleIdentifier)
    return app
  }

  private func resolveApp(_ query: String, launch: Bool) async throws -> NSRunningApplication {
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else {
      throw ComputerUseFailure("invalid_argument", "The app name is empty.")
    }

    var candidateURL: URL?
    var bundleIdentifier: String?
    if trimmed.contains("/") {
      let url = URL(fileURLWithPath: trimmed)
      guard FileManager.default.fileExists(atPath: url.path) else {
        throw ComputerUseFailure("app_not_found", "No app exists at \(trimmed).")
      }
      candidateURL = url
      bundleIdentifier = Bundle(url: url)?.bundleIdentifier
    } else if trimmed.contains("."), !trimmed.contains(" "), !trimmed.hasSuffix(".app") {
      bundleIdentifier = trimmed
      candidateURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: trimmed)
    } else {
      let name = trimmed.hasSuffix(".app") ? String(trimmed.dropLast(4)) : trimmed
      let matches = NSWorkspace.shared.runningApplications.filter {
        $0.activationPolicy != .prohibited
          && ($0.localizedName?.caseInsensitiveCompare(name) == .orderedSame)
      }
      if matches.count > 1 {
        let active = matches.filter(\.isActive)
        if active.count == 1 { return try allowed(active[0]) }
        throw ComputerUseFailure(
          "app_ambiguous",
          "Several running apps are named \(name). Pass a bundle identifier or full app path."
        )
      }
      if let match = matches.first { return try allowed(match) }
      for directory in [
        "/Applications", "/System/Applications", "/System/Applications/Utilities",
        NSHomeDirectory() + "/Applications",
      ] {
        let url = URL(fileURLWithPath: directory).appendingPathComponent("\(name).app")
        if FileManager.default.fileExists(atPath: url.path) {
          candidateURL = url
          bundleIdentifier = Bundle(url: url)?.bundleIdentifier
          break
        }
      }
    }

    if let bundleIdentifier {
      let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundleIdentifier)
      if let active = running.first(where: \.isActive) { return try allowed(active) }
      if let first = running.first { return try allowed(first) }
    }
    guard launch else {
      throw ComputerUseFailure(
        "app_not_running",
        "\(trimmed) is not running. Call get_app_state first to start an app session."
      )
    }
    guard let candidateURL else {
      throw ComputerUseFailure(
        "app_not_found",
        "No installed app matches \(trimmed). Pass a full .app path or bundle identifier."
      )
    }
    let launchURL = try SensitiveApps.launchURL(candidate: candidateURL, expected: bundleIdentifier)
    let launched: NSRunningApplication
    do {
      let configuration = NSWorkspace.OpenConfiguration()
      configuration.activates = true
      launched = try await NSWorkspace.shared.openApplication(
        at: launchURL, configuration: configuration
      )
    } catch {
      throw ComputerUseFailure(
        "app_launch_failed",
        "Could not start \(candidateURL.lastPathComponent): \(error.localizedDescription)"
      )
    }
    return try allowed(launched)
  }

  private func requireAccessibility() throws {
    guard accessibilityTrusted() else {
      throw ComputerUseFailure(
        "permission_denied",
        "Accessibility permission is required to read or control another app.",
        remediation:
          "Enable Accessibility for the T3 Code host in System Settings > Privacy & Security > Accessibility."
      )
    }
  }

  private func requireUsableSession() throws {
    try requireAccessibility()
    guard !screenLocked() else {
      throw ComputerUseFailure(
        "screen_locked",
        "The Mac is locked. Unlock it before reading or controlling another app."
      )
    }
  }

  private func refreshWindow(for session: AppSession) throws {
    guard let window = Accessibility.keyWindow(session.application) else {
      throw ComputerUseFailure(
        "window_unavailable",
        "\(session.running.localizedName ?? "The app") has no key window. Bring a window forward and retry."
      )
    }
    let frame = Accessibility.frame(window) ?? .zero
    session.window = window
    session.windowFrame = frame
    session.windowTitle = Accessibility.stringAttribute(window, kAXTitleAttribute as String) ?? ""
    session.scale = DisplayScale.currentScale(for: frame)
  }

  private func session(
    for app: NSRunningApplication,
    threadId: String,
    refreshWindow shouldRefresh: Bool = false
  ) throws -> AppSession {
    try requireUsableSession()
    let key = SessionKey(threadId: threadId, pid: app.processIdentifier)
    try SensitiveApps.validateProcess(
      app, current: NSRunningApplication(processIdentifier: key.pid)
    )
    if let existing = sessions.get(key, isAlive: { !$0.running.isTerminated && $0.running == app }) {
      if shouldRefresh {
        try refreshWindow(for: existing)
      }
      existing.lastUsed = Date()
      return existing
    }
    let axApplication = Accessibility.application(pid: key.pid)
    guard let window = Accessibility.keyWindow(axApplication) else {
      throw ComputerUseFailure(
        "window_unavailable",
        "\(app.localizedName ?? "The app") has no key window. Bring a window forward and retry."
      )
    }
    let frame = Accessibility.frame(window) ?? .zero
    let scale = DisplayScale.currentScale(for: frame)
    let session = AppSession(
      key: key,
      running: app,
      application: axApplication,
      window: window,
      windowFrame: frame,
      windowTitle: Accessibility.stringAttribute(window, kAXTitleAttribute as String) ?? "",
      scale: scale
    )
    sessions.insert(session, for: key, isAlive: { !$0.running.isTerminated })
    return session
  }

  private func threadId(_ params: JSONValue) -> String {
    params["threadId"]?.stringValue ?? ""
  }

  private func getAppState(_ params: JSONValue) async throws -> JSONValue {
    guard let query = params["app"]?.stringValue else {
      throw ComputerUseFailure("invalid_argument", "get_app_state needs an app.")
    }
    try requireUsableSession()
    let app = try await resolveApp(query, launch: true)
    let session = try session(for: app, threadId: threadId(params), refreshWindow: true)
    session.screenshotSize = .zero
    let snapshot = Accessibility.snapshot(
      window: session.window,
      maxNodes: 2_500,
      maxDepth: 20,
      maxBytes: 524_288
    )
    session.elements = snapshot.elements
    session.lastUsed = Date()

    let permissions = ComputerUsePermissions(
      accessibility: accessibilityTrusted(),
      screenRecording: Screenshot.hasPermission()
    )
    var screenshot: ScreenshotPayload?
    if permissions.screenRecording {
      guard
        let windowID = Screenshot.windowID(
          pid: app.processIdentifier,
          matching: session.windowFrame
        )
      else {
        throw ComputerUseFailure(
          "window_unavailable",
          "The app's key window is not in the window server's on-screen list."
        )
      }
      let captured = try await Screenshot.capture(
        windowID: windowID,
        frame: session.windowFrame,
        scale: session.scale,
        maxBytes: 8_388_608
      )
      session.screenshotSize = CGSize(width: captured.width, height: captured.height)
      screenshot = ScreenshotPayload(
        mimeType: "image/png",
        data: captured.data.base64EncodedString(),
        width: captured.width,
        height: captured.height
      )
    }

    return try JSONBridge.value(
      StatePayload(
        app: appInfo(app),
        window: ComputerUseWindowInfo(
          title: session.windowTitle,
          frame: AXFrame(
            x: Double(session.windowFrame.origin.x),
            y: Double(session.windowFrame.origin.y),
            width: Double(session.windowFrame.size.width),
            height: Double(session.windowFrame.size.height)
          ),
          scaleFactor: Double(session.scale)
        ),
        permissions: permissions,
        rootIndex: snapshot.rootIndex,
        nodes: snapshot.nodes,
        truncated: snapshot.truncated,
        screenshot: screenshot
      )
    )
  }

  private func element(_ index: String, in session: AppSession) throws -> AXUIElement {
    guard let element = session.elements[index] else {
      throw ComputerUseFailure(
        "stale_element",
        "Element \(index) is not in the latest state. Call get_app_state again."
      )
    }
    guard Accessibility.isValid(element) else {
      throw ComputerUseFailure(
        "stale_element",
        "Element \(index) is no longer valid. Call get_app_state again."
      )
    }
    return element
  }

  private func screenPoint(session: AppSession, x: Double, y: Double) throws -> CGPoint {
    try CoordinateMapper.screenPoint(
      windowFrame: session.windowFrame,
      screenshotSize: session.screenshotSize,
      x: x,
      y: y
    )
  }

  /** A mouse click must land on screen; ask the app to scroll the element into view first. */
  private func revealIfNeeded(_ element: AXUIElement, in session: AppSession) throws {
    let windowFrame = Accessibility.frame(session.window) ?? session.windowFrame
    guard let frame = Accessibility.frame(element),
      Interaction.needsReveal(frame: frame, windowFrame: windowFrame)
    else { return }
    let scrollToVisible = "AXScrollToVisible"
    if Accessibility.actionNames(element).contains(scrollToVisible) {
      _ = Accessibility.perform(element, action: scrollToVisible)
    }
  }

  private func center(_ element: AXUIElement) throws -> CGPoint {
    guard let frame = Accessibility.frame(element), frame.width > 0, frame.height > 0 else {
      throw ComputerUseFailure(
        "action_not_supported",
        "The element has no on-screen frame to target."
      )
    }
    return CGPoint(x: frame.midX, y: frame.midY)
  }

  private func actionPayload(
    app: NSRunningApplication,
    action: String,
    elementIndex: String? = nil,
    dispatch: String? = nil,
    characters: Int? = nil,
    message: String
  ) -> ActionPayload {
    ActionPayload(
      app: appInfo(app),
      action: action,
      elementIndex: elementIndex,
      dispatch: dispatch,
      characters: characters,
      message: message
    )
  }

  private func click(_ params: JSONValue) throws -> JSONValue {
    try requireUsableSession()
    let app = try runningApp(params)
    let session = try session(for: app, threadId: threadId(params))
    let button = params["mouseButton"]?.stringValue ?? "left"
    let count = params["clickCount"]?.intValue ?? 1
    guard count >= 1, count <= 3 else {
      throw ComputerUseFailure("invalid_argument", "clickCount must be between 1 and 3.")
    }
    var dispatch = "mouse"
    let point: CGPoint
    if let index = params["elementIndex"]?.stringValue {
      let target = try element(index, in: session)
      if button == "left", count == 1, Accessibility.actionNames(target).contains(kAXPressAction as String) {
        let result = Accessibility.perform(target, action: kAXPressAction as String)
        guard result == .success else {
          throw ComputerUseFailure(
            "action_not_supported",
            "The element refused AXPress (AXError \(result.rawValue))."
          )
        }
        dispatch = "accessibility"
        point = (try? center(target)) ?? .zero
      } else {
        try revealIfNeeded(target, in: session)
        point = try center(target)
        try Input.activate(app)
        try Input.click(at: point, button: button, count: count)
      }
      return try JSONBridge.value(
        actionPayload(
          app: app,
          action: "click",
          elementIndex: index,
          dispatch: dispatch,
          message: dispatch == "accessibility"
            ? "Pressed element \(index) through Accessibility."
            : "Clicked element \(index) at its center."
        )
      )
    }
    guard let x = params["x"]?.doubleValue, let y = params["y"]?.doubleValue else {
      throw ComputerUseFailure("invalid_argument", "click needs elementIndex or x and y.")
    }
    point = try screenPoint(session: session, x: x, y: y)
    try Input.activate(app)
    try Input.click(at: point, button: button, count: count)
    return try JSONBridge.value(
      actionPayload(
        app: app,
        action: "click",
        dispatch: "mouse",
        message: "Clicked at the requested screenshot point."
      )
    )
  }

  private func performSecondaryAction(_ params: JSONValue) throws -> JSONValue {
    try requireUsableSession()
    let app = try runningApp(params)
    let session = try session(for: app, threadId: threadId(params))
    guard let index = params["elementIndex"]?.stringValue,
      let action = params["action"]?.stringValue
    else {
      throw ComputerUseFailure(
        "invalid_argument",
        "perform_secondary_action needs elementIndex and action."
      )
    }
    let target = try element(index, in: session)
    let result = Accessibility.performSecondary(target, action: action)
    guard result == .success else {
      throw ComputerUseFailure(
        "action_not_supported",
        "The element does not expose '\(action)' (AXError \(result.rawValue))."
      )
    }
    return try JSONBridge.value(
      actionPayload(
        app: app,
        action: "perform_secondary_action",
        elementIndex: index,
        dispatch: "accessibility",
        message: "Performed \(action) on element \(index)."
      )
    )
  }

  private func setValue(_ params: JSONValue) throws -> JSONValue {
    try requireUsableSession()
    let app = try runningApp(params)
    let session = try session(for: app, threadId: threadId(params))
    guard let index = params["elementIndex"]?.stringValue,
      let value = params["value"]?.stringValue
    else {
      throw ComputerUseFailure("invalid_argument", "set_value needs elementIndex and value.")
    }
    guard value.count <= 16_000 else {
      throw ComputerUseFailure("invalid_argument", "value exceeds the 16000-character limit.")
    }
    let target = try element(index, in: session)
    guard Accessibility.isSettable(target, kAXValueAttribute as String) else {
      throw ComputerUseFailure(
        "value_not_settable",
        "Element \(index) does not allow its value to be set."
      )
    }
    let result = Accessibility.setValue(target, value)
    guard result == .success else {
      throw ComputerUseFailure(
        "value_not_settable",
        "The element refused the new value (AXError \(result.rawValue))."
      )
    }
    return try JSONBridge.value(
      actionPayload(
        app: app,
        action: "set_value",
        elementIndex: index,
        dispatch: "accessibility",
        message: "Set the value of element \(index)."
      )
    )
  }

  private func selectText(_ params: JSONValue) throws -> JSONValue {
    try requireUsableSession()
    let app = try runningApp(params)
    let session = try session(for: app, threadId: threadId(params))
    guard let index = params["elementIndex"]?.stringValue,
      let targetText = params["text"]?.stringValue
    else {
      throw ComputerUseFailure("invalid_argument", "select_text needs elementIndex and text.")
    }
    let target = try element(index, in: session)
    guard let value = Accessibility.value(target) else {
      throw ComputerUseFailure(
        "action_not_supported",
        "Element \(index) exposes no text value to select within."
      )
    }
    let rawSelection = params["selection"]?.stringValue ?? "text"
    guard let mode = SelectionMode(rawValue: rawSelection) else {
      throw ComputerUseFailure(
        "invalid_argument",
        "selection must be text, cursor_before or cursor_after."
      )
    }
    let range = try TextSelection.resolve(
      value: value,
      target: targetText,
      prefix: params["prefix"]?.stringValue,
      suffix: params["suffix"]?.stringValue,
      mode: mode
    )
    Accessibility.setFocused(target)
    let result = Accessibility.setSelectedRange(target, range)
    guard result == .success else {
      throw ComputerUseFailure(
        "action_not_supported",
        "The element refused the selection range (AXError \(result.rawValue))."
      )
    }
    return try JSONBridge.value(
      actionPayload(
        app: app,
        action: "select_text",
        elementIndex: index,
        dispatch: "accessibility",
        message: mode == .text
          ? "Selected the requested text in element \(index)."
          : "Placed the text cursor in element \(index)."
      )
    )
  }

  private func scroll(_ params: JSONValue) throws -> JSONValue {
    try requireUsableSession()
    let app = try runningApp(params)
    let session = try session(for: app, threadId: threadId(params))
    guard let index = params["elementIndex"]?.stringValue,
      let direction = params["direction"]?.stringValue
    else {
      throw ComputerUseFailure(
        "invalid_argument",
        "scroll needs elementIndex and direction."
      )
    }
    let pages = params["pages"]?.doubleValue ?? 1
    guard pages >= 0.01, pages <= 20 else {
      throw ComputerUseFailure("invalid_argument", "pages must be between 0.01 and 20.")
    }
    let target = try element(index, in: session)
    guard let frame = Accessibility.frame(target) else {
      throw ComputerUseFailure("action_not_supported", "Element \(index) has no on-screen frame.")
    }
    let vertical = direction == "up" || direction == "down"
    let span = vertical ? frame.height : frame.width
    let pixels = min(max(span * pages, 1), 10_000)
    var deltaX = 0.0
    var deltaY = 0.0
    switch direction {
    case "up": deltaY = pixels
    case "down": deltaY = -pixels
    case "left": deltaX = pixels
    case "right": deltaX = -pixels
    default:
      throw ComputerUseFailure(
        "invalid_argument",
        "direction must be up, down, left or right."
      )
    }
    try Input.activate(app)
    try Input.scroll(at: CGPoint(x: frame.midX, y: frame.midY), deltaX: deltaX, deltaY: deltaY)
    return try JSONBridge.value(
      actionPayload(
        app: app,
        action: "scroll",
        elementIndex: index,
        dispatch: "mouse",
        message: "Scrolled \(direction) by \(pages) page(s)."
      )
    )
  }

  private func drag(_ params: JSONValue) throws -> JSONValue {
    try requireUsableSession()
    let app = try runningApp(params)
    let session = try session(for: app, threadId: threadId(params))
    guard let fromX = params["fromX"]?.doubleValue,
      let fromY = params["fromY"]?.doubleValue,
      let toX = params["toX"]?.doubleValue,
      let toY = params["toY"]?.doubleValue
    else {
      throw ComputerUseFailure(
        "invalid_argument",
        "drag needs fromX, fromY, toX and toY."
      )
    }
    let from = try screenPoint(session: session, x: fromX, y: fromY)
    let to = try screenPoint(session: session, x: toX, y: toY)
    try Input.activate(app)
    try Input.drag(from: from, to: to)
    return try JSONBridge.value(
      actionPayload(
        app: app,
        action: "drag",
        dispatch: "mouse",
        message: "Dragged between the requested screenshot points."
      )
    )
  }

  private func pressKey(_ params: JSONValue) throws -> JSONValue {
    try requireUsableSession()
    let app = try runningApp(params)
    guard let key = params["key"]?.stringValue else {
      throw ComputerUseFailure("invalid_argument", "press_key needs key.")
    }
    let parsed = try KeyParser.parse(key)
    try Input.press(parsed, post: Input.keyboardPoster(for: app))
    return try JSONBridge.value(
      actionPayload(
        app: app,
        action: "press_key",
        dispatch: "keyboard",
        message: "Pressed \(parsed.canonicalName)."
      )
    )
  }

  private func typeText(_ params: JSONValue) throws -> JSONValue {
    try requireUsableSession()
    let app = try runningApp(params)
    guard let text = params["text"]?.stringValue else {
      throw ComputerUseFailure("invalid_argument", "type_text needs text.")
    }
    guard text.count <= 4_000 else {
      throw ComputerUseFailure("invalid_argument", "text exceeds the 4000-character limit.")
    }
    try Input.type(text, post: Input.keyboardPoster(for: app))
    return try JSONBridge.value(
      actionPayload(
        app: app,
        action: "type_text",
        dispatch: "keyboard",
        characters: text.count,
        message: "Typed \(text.count) character(s)."
      )
    )
  }

  private func runningApp(_ params: JSONValue) throws -> NSRunningApplication {
    guard let query = params["app"]?.stringValue else {
      throw ComputerUseFailure("invalid_argument", "The app is required.")
    }
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    var bundleIdentifier: String?
    if trimmed.contains("/") {
      bundleIdentifier = Bundle(url: URL(fileURLWithPath: trimmed))?.bundleIdentifier
    } else if trimmed.contains("."), !trimmed.contains(" ") {
      bundleIdentifier = trimmed
    }
    try SensitiveApps.check(bundleIdentifier)
    if let bundleIdentifier {
      if let active = NSRunningApplication.runningApplications(withBundleIdentifier: bundleIdentifier)
        .first(where: \.isActive)
      {
        return try allowed(active)
      }
      if let first = NSRunningApplication.runningApplications(withBundleIdentifier: bundleIdentifier)
        .first
      {
        return try allowed(first)
      }
    }
    let matches = NSWorkspace.shared.runningApplications.filter {
      $0.activationPolicy != .prohibited
        && ($0.localizedName?.caseInsensitiveCompare(trimmed) == .orderedSame
          || $0.bundleIdentifier == trimmed
          || $0.bundleURL?.path == trimmed)
    }
    if matches.count > 1 {
      if let active = matches.first(where: \.isActive) { return try allowed(active) }
      throw ComputerUseFailure(
        "app_ambiguous",
        "Several running apps match \(trimmed). Pass a bundle identifier or full app path."
      )
    }
    guard let app = matches.first else {
      throw ComputerUseFailure(
        "app_not_running",
        "\(trimmed) is not running. Call get_app_state first."
      )
    }
    return try allowed(app)
  }

  private func emit(_ response: HelperResponse) {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    guard let data = try? encoder.encode(response),
      let text = String(data: data, encoding: .utf8)
    else { return }
    print(text)
    fflush(stdout)
  }
}
