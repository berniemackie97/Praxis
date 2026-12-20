import Foundation

public enum SelectionMode: String, Sendable {
  case text
  case cursorBefore = "cursor_before"
  case cursorAfter = "cursor_after"
}

public enum TextSelection {
  public static func resolve(
    value: String,
    target: String,
    prefix: String?,
    suffix: String?,
    mode: SelectionMode
  ) throws -> NSRange {
    guard !target.isEmpty else {
      throw ComputerUseFailure("invalid_argument", "The target text is empty.")
    }
    let source = value as NSString
    var matches: [NSRange] = []
    var cursor = 0
    while cursor < source.length {
      let found = source.range(
        of: target,
        options: [],
        range: NSRange(location: cursor, length: source.length - cursor)
      )
      if found.location == NSNotFound { break }
      matches.append(found)
      cursor = found.location + max(found.length, 1)
    }
    guard !matches.isEmpty else {
      throw ComputerUseFailure(
        "text_not_found",
        "The target text does not appear in the element's current value."
      )
    }

    let contextual = matches.filter { match in
      if let prefix, !prefix.isEmpty {
        let available = min(prefix.utf16.count, match.location)
        let start = match.location - available
        let before = source.substring(with: NSRange(location: start, length: available))
        if !before.hasSuffix(prefix) { return false }
      }
      if let suffix, !suffix.isEmpty {
        let start = match.location + match.length
        let available = min(suffix.utf16.count, source.length - start)
        let after = source.substring(with: NSRange(location: start, length: available))
        if !after.hasPrefix(suffix) { return false }
      }
      return true
    }

    guard contextual.count == 1 else {
      if contextual.isEmpty {
        throw ComputerUseFailure(
          "text_not_found",
          "The target text appears, but not with the supplied prefix or suffix."
        )
      }
      throw ComputerUseFailure(
        "ambiguous_text",
        "The target text appears \(contextual.count) times. Pass prefix or suffix text to choose one."
      )
    }
    let match = contextual[0]
    switch mode {
    case .text:
      return match
    case .cursorBefore:
      return NSRange(location: match.location, length: 0)
    case .cursorAfter:
      return NSRange(location: match.location + match.length, length: 0)
    }
  }

  public static func contains(_ range: NSRange, in value: String) -> Bool {
    let length = (value as NSString).length
    return range.location >= 0 && range.length >= 0 && range.location + range.length <= length
  }
}
