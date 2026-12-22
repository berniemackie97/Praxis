import CoreGraphics
import Foundation

public struct ParsedKey: Equatable, Sendable {
  public let keyCode: CGKeyCode
  public let flags: CGEventFlags
  public let modifierKeyCodes: [CGKeyCode]
  public let canonicalName: String

  public init(
    keyCode: CGKeyCode,
    flags: CGEventFlags,
    modifierKeyCodes: [CGKeyCode],
    canonicalName: String
  ) {
    self.keyCode = keyCode
    self.flags = flags
    self.modifierKeyCodes = modifierKeyCodes
    self.canonicalName = canonicalName
  }
}

public enum KeyParser {
  private static let keyCodes: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
    "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
    "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26,
    "-": 27, "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35,
    "return": 36, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43,
    "/": 44, "n": 45, "m": 46, ".": 47, "tab": 48, "space": 49, "`": 50,
    "backspace": 51, "escape": 53, "capslock": 57,
    "f17": 64, "kp_decimal": 65, "kp_multiply": 67, "kp_plus": 69, "kp_clear": 71,
    "volumeup": 72, "volumedown": 73, "mute": 74, "kp_divide": 75, "kp_enter": 76,
    "kp_minus": 78, "f18": 79, "f19": 80, "kp_equal": 81,
    "kp_0": 82, "kp_1": 83, "kp_2": 84, "kp_3": 85, "kp_4": 86, "kp_5": 87,
    "kp_6": 88, "kp_7": 89, "kp_8": 91, "kp_9": 92,
    "f5": 96, "f6": 97, "f7": 98, "f3": 99, "f8": 100, "f9": 101, "f11": 103,
    "f13": 105, "f16": 106, "f14": 107, "f10": 109, "f12": 111, "f15": 113,
    "help": 114, "home": 115, "pageup": 116, "forwarddelete": 117, "f4": 118,
    "end": 119, "f2": 120, "pagedown": 121, "f1": 122, "left": 123, "right": 124,
    "down": 125, "up": 126,
  ]

  private static let aliases: [String: String] = [
    "enter": "return", "esc": "escape", "del": "forwarddelete", "delete": "forwarddelete",
    "prior": "pageup", "next": "pagedown", "pgup": "pageup", "pgdn": "pagedown",
    "arrowup": "up", "arrowdown": "down", "arrowleft": "left", "arrowright": "right",
    "kp_insert": "help", "kp_delete": "kp_decimal", "cmd": "super", "command": "super",
    "control": "ctrl", "option": "alt", "opt": "alt", "meta": "super", "hyper": "super",
    "spacebar": "space", "back_space": "backspace", "page_up": "pageup",
    "page_down": "pagedown", "caps_lock": "capslock",
    "kp_add": "kp_plus", "kp_subtract": "kp_minus",
    "minus": "-", "equal": "=", "plus": "+", "underscore": "_",
    "bracketleft": "[", "bracketright": "]", "braceleft": "{", "braceright": "}",
    "backslash": "\\", "bar": "|", "semicolon": ";", "colon": ":",
    "apostrophe": "'", "quotedbl": "\"", "comma": ",", "period": ".", "slash": "/",
    "less": "<", "greater": ">", "question": "?", "grave": "`", "asciitilde": "~",
    "exclam": "!", "at": "@", "numbersign": "#", "dollar": "$", "percent": "%",
    "asciicircum": "^", "ampersand": "&", "asterisk": "*", "parenleft": "(", "parenright": ")",
  ]

  private static let shiftedSymbols: [Character: (String, CGEventFlags)] = [
    "!": ("1", .maskShift), "@": ("2", .maskShift), "#": ("3", .maskShift),
    "$": ("4", .maskShift), "%": ("5", .maskShift), "^": ("6", .maskShift),
    "&": ("7", .maskShift), "*": ("8", .maskShift), "(": ("9", .maskShift),
    ")": ("0", .maskShift), "_": ("-", .maskShift), "+": ("=", .maskShift),
    "{": ("[", .maskShift), "}": ("]", .maskShift), ":": (";", .maskShift),
    "\"": ("'", .maskShift), "<": (",", .maskShift), ">": (".", .maskShift),
    "?": ("/", .maskShift), "~": ("`", .maskShift), "|": ("\\", .maskShift),
  ]

  private static func modifier(_ name: String) throws -> (CGEventFlags, CGKeyCode) {
    switch name {
    case "ctrl": return (.maskControl, 59)
    case "shift": return (.maskShift, 56)
    case "alt": return (.maskAlternate, 58)
    case "super": return (.maskCommand, 55)
    default:
      throw ComputerUseFailure(
        "invalid_argument",
        "Unknown modifier '\(name)'. Use ctrl, shift, alt or super."
      )
    }
  }

  public static func parse(_ input: String) throws -> ParsedKey {
    let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else {
      throw ComputerUseFailure("invalid_argument", "The key is empty.")
    }
    let modifierParts: [String]
    let rawKey: String
    if trimmed == "+" {
      modifierParts = []
      rawKey = "+"
    } else if trimmed.hasSuffix("++") {
      let prefix = String(trimmed.dropLast(2))
      modifierParts = prefix.split(separator: "+", omittingEmptySubsequences: false).map(String.init)
      rawKey = "+"
    } else {
      let parts = trimmed.split(separator: "+", omittingEmptySubsequences: false).map(String.init)
      guard let last = parts.last, !last.isEmpty else {
        throw ComputerUseFailure("invalid_argument", "The key combination ends with '+'.")
      }
      modifierParts = Array(parts.dropLast())
      rawKey = last
    }

    var flags: CGEventFlags = []
    var modifierCodes: [CGKeyCode] = []
    for raw in modifierParts {
      let lowered = raw.lowercased()
      guard !lowered.isEmpty else {
        throw ComputerUseFailure("invalid_argument", "The key combination has an empty modifier.")
      }
      let name = aliases[lowered] ?? lowered
      let (flag, code) = try modifier(name)
      if !flags.contains(flag) {
        flags.insert(flag)
        modifierCodes.append(code)
      }
    }

    var lookup = aliases[rawKey.lowercased()] ?? rawKey
    if lookup.count == 1, let character = lookup.first {
      if let shifted = shiftedSymbols[character] {
        lookup = shifted.0
        flags.insert(shifted.1)
      } else if character.isUppercase {
        lookup = String(character).lowercased()
        flags.insert(.maskShift)
      } else {
        lookup = String(character).lowercased()
      }
    } else {
      lookup = lookup.lowercased()
    }

    if lookup == "shift" || lookup == "ctrl" || lookup == "alt" || lookup == "super" {
      throw ComputerUseFailure(
        "invalid_argument",
        "A modifier alone is not a key press. Add the key it modifies, such as '\(lookup)+a'."
      )
    }
    guard let code = keyCodes[lookup] else {
      throw ComputerUseFailure(
        "invalid_argument",
        "Unknown key '\(rawKey)'. Use an xdotool-style name such as 'a', 'Return', 'Up' or 'KP_0'."
      )
    }
    if flags.contains(.maskShift), !modifierCodes.contains(56) {
      modifierCodes.append(56)
    }
    return ParsedKey(
      keyCode: code,
      flags: flags,
      modifierKeyCodes: modifierCodes,
      canonicalName: lookup
    )
  }
}
