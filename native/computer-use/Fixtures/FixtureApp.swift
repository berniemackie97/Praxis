import AppKit

private let stateURL: URL = {
  if let configured = ProcessInfo.processInfo.environment["T3_FIXTURE_STATE"], !configured.isEmpty {
    return URL(fileURLWithPath: configured)
  }
  return URL(fileURLWithPath: NSTemporaryDirectory())
    .appendingPathComponent("t3-computer-use-fixture-state.json")
}()

final class DragView: NSView {
  var onDrag: ((NSPoint, NSPoint) -> Void)?
  private var start: NSPoint?

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    setAccessibilityElement(true)
    setAccessibilityRole(.group)
    setAccessibilityLabel("Drag Target")
  }

  required init?(coder: NSCoder) {
    super.init(coder: coder)
    setAccessibilityElement(true)
    setAccessibilityRole(.group)
    setAccessibilityLabel("Drag Target")
  }

  override var acceptsFirstResponder: Bool { true }

  override func draw(_ dirtyRect: NSRect) {
    NSColor(calibratedRed: 0.16, green: 0.35, blue: 0.55, alpha: 1).setFill()
    bounds.fill()
    let label = "Drag here" as NSString
    label.draw(
      at: NSPoint(x: 12, y: bounds.midY - 8),
      withAttributes: [.foregroundColor: NSColor.white, .font: NSFont.systemFont(ofSize: 14)]
    )
  }

  override func mouseDown(with event: NSEvent) {
    start = convert(event.locationInWindow, from: nil)
  }

  override func mouseDragged(with event: NSEvent) {
    guard start != nil else { return }
    needsDisplay = true
  }

  override func mouseUp(with event: NSEvent) {
    guard let start else { return }
    let end = convert(event.locationInWindow, from: nil)
    self.start = nil
    setAccessibilityLabel(
      "Drag Target last \(Int(start.x)),\(Int(start.y)) to \(Int(end.x)),\(Int(end.y))"
    )
    onDrag?(start, end)
  }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSTextFieldDelegate, NSTextViewDelegate {
  private var window: NSWindow!
  private var button: NSButton!
  private var field: NSTextField!
  private var textView: NSTextView!
  private var scrollView: NSScrollView!
  private var status: NSTextField!
  private var selectionLabel: NSTextField!
  private var scrollLabel: NSTextField!
  private var buttonPresses = 0
  private var drags: [[String: Double]] = []

  func applicationDidFinishLaunching(_ notification: Notification) {
    installMenu()
    let frame = NSRect(x: 120, y: 120, width: 860, height: 640)
    window = NSWindow(
      contentRect: frame,
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    window.title = "Computer Use Fixture"
    let content = NSView(frame: NSRect(origin: .zero, size: frame.size))
    window.contentView = content

    button = NSButton(title: "Press Me", target: self, action: #selector(pressButton))
    button.frame = NSRect(x: 40, y: 570, width: 180, height: 32)
    button.bezelStyle = .rounded
    content.addSubview(button)

    field = NSTextField(frame: NSRect(x: 40, y: 520, width: 420, height: 28))
    field.stringValue = "Alpha beta gamma. Alpha beta gamma."
    field.delegate = self
    field.placeholderString = "Fixture text"
    content.addSubview(field)

    scrollView = NSScrollView(frame: NSRect(x: 40, y: 230, width: 420, height: 260))
    scrollView.hasVerticalScroller = true
    scrollView.borderType = .bezelBorder
    textView = NSTextView(frame: NSRect(x: 0, y: 0, width: 400, height: 2_400))
    textView.string = (1...80).map { "Line \($0): the quick brown fox jumps over the lazy dog." }
      .joined(separator: "\n")
    textView.isVerticallyResizable = true
    textView.isHorizontallyResizable = false
    textView.autoresizingMask = [.width]
    textView.textContainer?.widthTracksTextView = true
    textView.textContainer?.containerSize = NSSize(
      width: 400,
      height: CGFloat.greatestFiniteMagnitude
    )
    textView.delegate = self
    scrollView.documentView = textView
    scrollView.contentView.postsBoundsChangedNotifications = true
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(scrolled),
      name: NSView.boundsDidChangeNotification,
      object: scrollView.contentView
    )
    content.addSubview(scrollView)

    let drag = DragView(frame: NSRect(x: 500, y: 230, width: 300, height: 260))
    drag.onDrag = { [weak self] start, end in
      self?.drags.append([
        "fromX": start.x, "fromY": start.y, "toX": end.x, "toY": end.y,
      ])
      self?.writeState()
    }
    content.addSubview(drag)

    status = NSTextField(labelWithString: "ready")
    status.frame = NSRect(x: 40, y: 180, width: 760, height: 24)
    content.addSubview(status)

    selectionLabel = NSTextField(labelWithString: "selection:0:0")
    selectionLabel.frame = NSRect(x: 40, y: 150, width: 760, height: 24)
    content.addSubview(selectionLabel)

    scrollLabel = NSTextField(labelWithString: "scroll:0")
    scrollLabel.frame = NSRect(x: 40, y: 120, width: 760, height: 24)
    content.addSubview(scrollLabel)

    window.makeKeyAndOrderFront(nil)
    window.center()
    NSApp.activate(ignoringOtherApps: true)
    writeState()
  }

  private func installMenu() {
    let mainMenu = NSMenu()
    let appItem = NSMenuItem()
    mainMenu.addItem(appItem)
    let appMenu = NSMenu()
    appItem.submenu = appMenu
    appMenu.addItem(
      withTitle: "Quit",
      action: #selector(NSApplication.terminate(_:)),
      keyEquivalent: "q"
    )

    let editItem = NSMenuItem()
    mainMenu.addItem(editItem)
    let editMenu = NSMenu(title: "Edit")
    editItem.submenu = editMenu
    editMenu.addItem(
      withTitle: "Select All",
      action: #selector(NSText.selectAll(_:)),
      keyEquivalent: "a"
    )
    editMenu.addItem(
      withTitle: "Copy",
      action: #selector(NSText.copy(_:)),
      keyEquivalent: "c"
    )
    editMenu.addItem(
      withTitle: "Paste",
      action: #selector(NSText.paste(_:)),
      keyEquivalent: "v"
    )
    NSApp.mainMenu = mainMenu
  }

  @objc private func pressButton() {
    buttonPresses += 1
    button.title = "Press Me (\(buttonPresses))"
    status.stringValue = "button pressed \(buttonPresses)"
    writeState()
  }

  @objc private func scrolled() {
    scrollLabel.stringValue = "scroll:\(Int(scrollView.contentView.bounds.origin.y))"
    writeState()
  }

  func controlTextDidChange(_ notification: Notification) {
    writeState()
  }

  func textViewDidChangeSelection(_ notification: Notification) {
    let range = textView.selectedRange()
    selectionLabel.stringValue = "selection:\(range.location):\(range.length)"
    writeState()
  }

  private func selection() -> [String: Int] {
    let range = textView.selectedRange()
    return ["location": range.location, "length": range.length]
  }

  private func writeState() {
    let state: [String: Any] = [
      "buttonPresses": buttonPresses,
      "buttonTitle": button.title,
      "fieldValue": field.stringValue,
      "textViewValue": textView.string,
      "textViewSelection": selection(),
      "scrollOriginX": scrollView.contentView.bounds.origin.x,
      "scrollOriginY": scrollView.contentView.bounds.origin.y,
      "drags": drags,
    ]
    guard let data = try? JSONSerialization.data(withJSONObject: state, options: [.sortedKeys])
    else { return }
    try? data.write(to: stateURL, options: .atomic)
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
