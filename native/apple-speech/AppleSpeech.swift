// t3-apple-speech available                      -> {"value":"en-US,fr-FR,..."}
// t3-apple-speech prepare <locale>               -> {"value":"en-US"}  (resolved locale)
// t3-apple-speech transcribe <locale> <wav-path> -> {"value":"..."}    (transcript)
// t3-apple-speech listen <locale>                -> one {"value":"..."} or {"error":"..."} line per line of input
// t3-apple-speech ears <app-pid>                 -> sound, see VoiceEars.swift
// t3-apple-speech access                         -> {"value":"<microphone>,<mac-sound>"}, without asking
// t3-apple-speech allow microphone|mac-sound     -> the same, once macOS has asked the person
// Exit codes are consumed by AppleSpeech.ts; failures print one message line to stderr.

import AVFoundation
import Foundation

private enum ExitCode: Int32 {
  case failure = 1
  case unsupportedLocale = 2
  case unavailable = 3
  case microphoneDenied = 5
  case macSoundDenied = 6
  case usage = 64
}

@main
struct AppleSpeech {
  static func main() async {
    let arguments = Array(CommandLine.arguments.dropFirst())
    do {
      switch (arguments.first, arguments.count) {
      case ("available", 1):
        try write(try await AppleSpeechEngine.supportedLocales().joined(separator: ","))
      case ("prepare", 2):
        try write(try await AppleSpeechEngine.prepare(arguments[1]))
      case ("transcribe", 3):
        try write(try await AppleSpeechEngine.transcribe(arguments[1], file: URL(fileURLWithPath: arguments[2])))
      case ("listen", 2):
        try await listen(arguments[1])
      case ("ears", 2):
        guard let app = pid_t(arguments[1]) else { fail(.usage, "Expected a process id.") }
        guard await AVCaptureDevice.requestAccess(for: .audio) else {
          fail(.microphoneDenied, "The microphone is not allowed.")
        }
        // Without it macOS plays along and delivers silence.
        guard await MacSoundAccess.request() else {
          fail(.macSoundDenied, "The sound of other apps is not allowed.")
        }
        do { try await VoiceEars(app: app).run() } catch let failure as VoiceEars.Failure where failure.isMacSound {
          fail(.macSoundDenied, failure.localizedDescription)
        }
      case ("access", 1):
        try writeAccess()
      case ("allow", 2):
        if arguments[1] == "microphone" {
          _ = await AVCaptureDevice.requestAccess(for: .audio)
        } else {
          _ = await MacSoundAccess.request()
        }
        try writeAccess()
      default:
        fail(.usage, "Unknown command.")
      }
    } catch let failure as AppleSpeechEngine.Failure {
      switch failure {
      case .unsupportedLocale: fail(.unsupportedLocale, failure.localizedDescription)
      case .unavailable: fail(.unavailable, failure.localizedDescription)
      case .unknownAssetStatus: fail(.failure, failure.localizedDescription)
      }
    } catch {
      fail(.failure, error.localizedDescription)
    }
  }

  /// Keeps the speech model warm: each input line is base64 16 kHz mono Int16 sound.
  private static func listen(_ identifier: String) async throws {
    let locale = try await AppleSpeechEngine.prepare(identifier)
    _ = try? await AppleSpeechEngine.transcribe(locale, samples: Data(count: 32_000))
    try writeLine(["value": ""])
    while let line = readLine() {
      do {
        try writeLine([
          "value": try await AppleSpeechEngine.transcribe(
            locale, samples: Data(base64Encoded: line) ?? Data())
        ])
      } catch { try writeLine(["error": error.localizedDescription]) }
    }
  }

  private static func writeLine(_ answer: [String: String]) throws {
    try FileHandle.standardOutput.write(
      contentsOf: JSONSerialization.data(withJSONObject: answer) + Data("\n".utf8))
  }

  private static func write(_ value: String) throws {
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: ["value": value]))
  }

  private static func writeAccess() throws {
    let microphone: Access =
      switch AVCaptureDevice.authorizationStatus(for: .audio) {
      case .authorized: .granted
      case .notDetermined: .undecided
      default: .denied
      }
    try write("\(microphone.rawValue),\(MacSoundAccess.status.rawValue)")
  }

  private static func fail(_ code: ExitCode, _ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(code.rawValue)
  }
}
