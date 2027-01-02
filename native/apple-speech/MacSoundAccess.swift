import Foundation

enum Access: String {
  case granted, denied, undecided
}

/// Whether macOS lets the app hear other apps. There is no public way to ask: a tap is made either
/// way, and delivers silence when it is not allowed. Where the private one is missing, macOS asks
/// by itself when the tap starts.
enum MacSoundAccess {
  private typealias Preflight = @convention(c) (CFString, CFDictionary?) -> Int
  private typealias Request = @convention(c) (
    CFString, CFDictionary?, @escaping @convention(block) (Bool) -> Void
  ) -> Void
  private static let service = "kTCCServiceAudioCapture" as CFString

  private static func function<Function>(_ name: String, as type: Function.Type) -> Function? {
    let path = "/System/Library/PrivateFrameworks/TCC.framework/Versions/A/TCC"
    guard let library = dlopen(path, RTLD_NOW), let symbol = dlsym(library, name) else { return nil }
    return unsafeBitCast(symbol, to: type)
  }

  static var status: Access {
    guard let preflight = function("TCCAccessPreflight", as: Preflight.self) else { return .granted }
    return switch preflight(service, nil) {
    case 0: .granted
    case 1: .denied
    default: .undecided
    }
  }

  /// Asks the person, if they were not asked before.
  static func request() async -> Bool {
    if status != .undecided { return status == .granted }
    guard let request = function("TCCAccessRequest", as: Request.self) else { return true }
    return await withCheckedContinuation { answer in
      request(service, nil) { answer.resume(returning: $0) }
    }
  }
}
