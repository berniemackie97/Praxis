// t3-apple-speech ears <app-pid>
// Hears the microphone and everything this Mac plays on one clock, so the second can be taken out
// of the first, and turns other apps down on request.
//   stdout: repeated [512 Float32 microphone][512 Float32 Mac] at 16 kHz
//   stdin:  "duck 0.02" turns other apps down to 2%, "duck 1" brings them back
// It ends when its input closes, and with status 4 when a device changed and it must be restarted.

import AVFoundation
import CoreAudio
import Foundation

// Everything that changes is touched on one queue only.
@available(macOS 26, *)
final class VoiceEars: @unchecked Sendable {
  struct Failure: LocalizedError {
    let step: String
    let status: OSStatus
    /// macOS did not let it hear other apps, which it asks for apart from the microphone.
    var isMacSound = false
    var errorDescription: String? { "\(step) failed (\(status))." }
  }

  private static let frame = 512
  private static let system = AudioObjectID(kAudioObjectSystemObject)

  private let app: pid_t
  private let audio = DispatchQueue(label: "voice-ears.audio", qos: .userInteractive)
  private let output = DispatchQueue(label: "voice-ears.output")
  /// Turning apps down looks through every process, which must not hold up the sound.
  private let control = DispatchQueue(label: "voice-ears.control")
  private var everything = AudioObjectID(kAudioObjectUnknown)
  private var others = AudioObjectID(kAudioObjectUnknown)
  private var othersDescription = CATapDescription()
  private var device = AudioObjectID(kAudioObjectUnknown)
  private var callback: AudioDeviceIOProcID?
  private var source = AVAudioFormat()
  private var target = AVAudioFormat()
  private var converter: AVAudioConverter?

  // Only touched on `audio`.
  private var muted = false
  private var gain: Float = 1
  private var wanted: Float = 1
  private var microphone: [Float] = []
  private var played: [Float] = []
  // The turned-down copy leaves the speakers later than the original would have, and the Mac's
  // side of the recording has to wait just as long.
  private var waiting = [Float](repeating: 0, count: 16_384)
  private var waitingAt = 0
  private var outputLag: Int?
  /// Speakers that also have a microphone, as many headsets do, come before the chosen one.
  private var microphoneAt = 0

  init(app: pid_t) { self.app = app }

  /// Everything handed to the system below keeps this alive, for as long as the process.
  func run() async throws -> Never {
    let speakers: AudioObjectID = try Self.read(
      Self.system, kAudioHardwarePropertyDefaultOutputDevice, "Finding the speakers")
    let input: AudioObjectID = try Self.read(
      Self.system, kAudioHardwarePropertyDefaultInputDevice, "Finding the microphone")
    let speakersID = try Self.identifier(speakers)
    let inputID = try Self.identifier(input)

    let ownProcess = Self.audioObjects(of: [getpid()])
    let everythingDescription = CATapDescription(stereoGlobalTapButExcludeProcesses: ownProcess)
    everythingDescription.isPrivate = true
    everythingDescription.muteBehavior = .unmuted
    everything = try Self.tap(everythingDescription)
    othersDescription = CATapDescription(stereoGlobalTapButExcludeProcesses: appProcesses())
    othersDescription.isPrivate = true
    othersDescription.muteBehavior = .unmuted
    others = try Self.tap(othersDescription)

    var devices: [[String: Any]] = [[kAudioSubDeviceUIDKey: speakersID]]
    if inputID != speakersID {
      microphoneAt = Self.inputBuffers(of: speakers)
      devices.append([
        kAudioSubDeviceUIDKey: inputID, kAudioSubDeviceDriftCompensationKey: true,
      ])
    }
    let description: [String: Any] = [
      kAudioAggregateDeviceNameKey: "Praxis voice",
      kAudioAggregateDeviceUIDKey: "praxis.voice.\(getpid())",
      kAudioAggregateDeviceMainSubDeviceKey: speakersID,
      kAudioAggregateDeviceIsPrivateKey: true,
      kAudioAggregateDeviceIsStackedKey: false,
      kAudioAggregateDeviceTapAutoStartKey: true,
      kAudioAggregateDeviceSubDeviceListKey: devices,
      kAudioAggregateDeviceTapListKey: [everythingDescription, othersDescription].map {
        [
          kAudioSubTapUIDKey: $0.uuid.uuidString, kAudioSubTapDriftCompensationKey: true,
        ] as [String: Any]
      },
    ]
    try Self.check(
      AudioHardwareCreateAggregateDevice(description as CFDictionary, &device),
      "Joining microphone and speakers")
    let rate: Float64 = try Self.read(
      device, kAudioDevicePropertyNominalSampleRate, "Reading the sample rate")
    guard let source = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 2),
      let target = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 2),
      let converter = AVAudioConverter(from: source, to: target)
    else { throw Failure(step: "Preparing the sound format", status: 0) }
    converter.channelMap = [0, 1]
    self.source = source
    self.target = target
    self.converter = converter

    signal(SIGPIPE, SIG_IGN)
    try Self.check(
      AudioDeviceCreateIOProcIDWithBlock(&callback, device, audio) {
        _, input, inputTime, output, outputTime in
        self.hear(input, at: inputTime, play: output, at: outputTime)
      }, "Listening")
    try Self.check(AudioDeviceStart(device, callback), "Starting the microphone")

    for selector in [
      kAudioHardwarePropertyDefaultOutputDevice, kAudioHardwarePropertyDefaultInputDevice,
    ] {
      var address = Self.address(selector)
      AudioObjectAddPropertyListenerBlock(Self.system, &address, audio) { _, _ in
        self.stop(4)
      }
    }
    // A headset changes its rate, and not the device, when its microphone comes on.
    var rateAddress = Self.address(kAudioDevicePropertyNominalSampleRate)
    AudioObjectAddPropertyListenerBlock(device, &rateAddress, audio) { _, _ in
      let now: Float64? = try? Self.read(
        self.device, kAudioDevicePropertyNominalSampleRate, "Reading the sample rate")
      if let now, now != rate { self.stop(4) }
    }
    DispatchQueue.global().async {
      while let line = readLine() {
        let words = line.split(separator: " ")
        if words.count == 2, words[0] == "duck", let gain = Float(words[1]) {
          self.control.async { self.duck(to: gain) }
        }
      }
      // After what was asked before, and never while a sound is being handled.
      self.control.async { self.audio.sync { self.stop(0) } }
    }
    // `dispatchMain` would trap here: an async `main` already runs on the main queue.
    await withUnsafeContinuation { (_: UnsafeContinuation<Never, Never>) in }
  }

  private func hear(
    _ input: UnsafePointer<AudioBufferList>, at inputTime: UnsafePointer<AudioTimeStamp>,
    play output: UnsafeMutablePointer<AudioBufferList>, at outputTime: UnsafePointer<AudioTimeStamp>
  ) {
    let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
    let speakers = UnsafeMutableAudioBufferListPointer(output)
    for buffer in speakers { memset(buffer.mData, 0, Int(buffer.mDataByteSize)) }
    // The taps come last, in the order they were listed.
    guard buffers.count >= microphoneAt + 3, let all = Channel(buffers[buffers.count - 2]),
      let rest = Channel(buffers[buffers.count - 1]), let voice = Channel(buffers[microphoneAt]),
      all.count > 0, all.count == rest.count, voice.count >= all.count,
      let heard = AVAudioPCMBuffer(
        pcmFormat: source, frameCapacity: AVAudioFrameCount(all.count)),
      let channels = heard.floatChannelData
    else { return }
    let lag =
      outputLag
      ?? max(
        0,
        min(
          waiting.count - 1,
          Int(outputTime.pointee.mSampleTime - inputTime.pointee.mSampleTime)))
    outputLag = lag
    heard.frameLength = AVAudioFrameCount(all.count)
    let left = speakers.first.flatMap { Channel($0) }
    // Some devices take each side in a buffer of its own.
    let right = left?.channels == 1 && speakers.count > 1 ? Channel(speakers[1]) : nil
    for i in 0..<all.count {
      gain += (wanted - gain) * 0.0005
      if wanted == 1, gain > 0.99 { gain = 1 }
      let (l, r) = (rest.samples[i * rest.channels], rest.samples[i * rest.channels + rest.channels - 1])
      let restNow = muted ? 0.5 * (l + r) : 0
      let allNow =
        0.5 * (all.samples[i * all.channels] + all.samples[i * all.channels + all.channels - 1])
      channels[0][i] = voice.samples[i * voice.channels]
      channels[1][i] =
        allNow - restNow + waiting[(waitingAt + waiting.count - lag) % waiting.count]
      waiting[waitingAt] = restNow * gain
      waitingAt = (waitingAt + 1) % waiting.count
      if muted, let left, i < left.count {
        left.samples[i * left.channels] = l * gain
        if left.channels > 1 { left.samples[i * left.channels + 1] = r * gain }
        if let right, i < right.count { right.samples[i * right.channels] = r * gain }
      }
    }
    send(heard)
  }

  private func send(_ heard: AVAudioPCMBuffer) {
    let capacity = AVAudioFrameCount(Double(heard.frameLength) * 16_000 / source.sampleRate) + 64
    guard let converter, let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity),
      let channels = out.floatChannelData
    else { return }
    var given = false
    converter.convert(to: out, error: nil) { _, status in
      status.pointee = given ? .noDataNow : .haveData
      defer { given = true }
      return given ? nil : heard
    }
    let count = Int(out.frameLength)
    microphone += UnsafeBufferPointer(start: channels[0], count: count)
    played += UnsafeBufferPointer(start: channels[1], count: count)
    while microphone.count >= Self.frame {
      var data = Data(capacity: 2 * Self.frame * MemoryLayout<Float>.size)
      microphone[0..<Self.frame].withUnsafeBytes { data.append(contentsOf: $0) }
      played[0..<Self.frame].withUnsafeBytes { data.append(contentsOf: $0) }
      microphone.removeFirst(Self.frame)
      played.removeFirst(Self.frame)
      output.async {
        do { try FileHandle.standardOutput.write(contentsOf: data) } catch {
          self.audio.async { self.stop(0) }
        }
      }
    }
  }

  // Only on `control`, as is the description of the other apps.
  private var ducked = false
  private func duck(to gain: Float) {
    ducked = gain < 1
    if ducked { mute(true) }
    audio.async { self.wanted = gain }
    if !ducked {
      // Once they are back at full level in the copy.
      control.asyncAfter(deadline: .now() + 0.25) { if !self.ducked { self.mute(false) } }
    }
  }

  /// Muted apps are only heard through the turned-down copy.
  private func mute(_ on: Bool) {
    othersDescription.muteBehavior = on ? .muted : .unmuted
    if on { othersDescription.processes = appProcesses() }
    var address = Self.address(kAudioTapPropertyDescription)
    var description: CATapDescription? = othersDescription
    let status = withUnsafeMutablePointer(to: &description) {
      AudioObjectSetPropertyData(
        others, &address, 0, nil, UInt32(MemoryLayout<CATapDescription?>.size), $0)
    }
    if status == noErr { audio.async { self.muted = on } }
  }

  private func stop(_ code: Int32) -> Never {
    if let callback {
      AudioDeviceStop(device, callback)
      AudioDeviceDestroyIOProcID(device, callback)
    }
    // Leaving the taps would leave other apps muted.
    AudioHardwareDestroyAggregateDevice(device)
    AudioHardwareDestroyProcessTap(others)
    AudioHardwareDestroyProcessTap(everything)
    exit(code)
  }

  /// This process, the app and everything the app started: the app's voice must not be turned down.
  private func appProcesses() -> [AudioObjectID] {
    var parents: [pid_t: pid_t] = [:]
    var pids = [pid_t](repeating: 0, count: 8_192)
    let count = Int(proc_listallpids(&pids, Int32(pids.count * MemoryLayout<pid_t>.size)))
    for pid in pids.prefix(max(0, count)) {
      var info = proc_bsdshortinfo()
      let size = Int32(MemoryLayout<proc_bsdshortinfo>.size)
      if proc_pidinfo(pid, PROC_PIDT_SHORTBSDINFO, 0, &info, size) == size {
        parents[pid] = pid_t(info.pbsi_ppid)
      }
    }
    let family = parents.keys.filter { pid in
      var at: pid_t? = pid
      for _ in 0..<8 {
        guard let current = at, current > 1 else { return false }
        if current == app { return true }
        at = parents[current]
      }
      return false
    }
    return Self.audioObjects(of: Array(Set(family + [app, getpid()])))
  }

  private struct Channel {
    let samples: UnsafeMutablePointer<Float>
    let channels: Int
    let count: Int
    init?(_ buffer: AudioBuffer) {
      guard let data = buffer.mData, buffer.mNumberChannels > 0 else { return nil }
      samples = data.assumingMemoryBound(to: Float.self)
      channels = Int(buffer.mNumberChannels)
      count = Int(buffer.mDataByteSize) / MemoryLayout<Float>.size / channels
    }
  }

  private static func address(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(
      mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal,
      mElement: kAudioObjectPropertyElementMain)
  }

  private static func check(_ status: OSStatus, _ step: String) throws {
    if status != noErr { throw Failure(step: step, status: status) }
  }

  private static func read<Value: Numeric & BitwiseCopyable>(
    _ object: AudioObjectID, _ selector: AudioObjectPropertySelector, _ step: String
  ) throws -> Value {
    var address = address(selector)
    var value = Value.zero
    var size = UInt32(MemoryLayout<Value>.size)
    try check(AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value), step)
    return value
  }

  private static func identifier(_ device: AudioObjectID) throws -> String {
    var address = address(kAudioDevicePropertyDeviceUID)
    var value: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    try check(
      AudioObjectGetPropertyData(device, &address, 0, nil, &size, &value), "Naming a sound device")
    return value.map { $0.takeRetainedValue() as String } ?? ""
  }

  private static func inputBuffers(of device: AudioObjectID) -> Int {
    var address = AudioObjectPropertyAddress(
      mSelector: kAudioDevicePropertyStreamConfiguration, mScope: kAudioObjectPropertyScopeInput,
      mElement: kAudioObjectPropertyElementMain)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(device, &address, 0, nil, &size) == noErr, size > 0
    else { return 0 }
    let list = UnsafeMutableRawPointer.allocate(
      byteCount: Int(size), alignment: MemoryLayout<AudioBufferList>.alignment)
    defer { list.deallocate() }
    guard AudioObjectGetPropertyData(device, &address, 0, nil, &size, list) == noErr
    else { return 0 }
    return Int(list.assumingMemoryBound(to: AudioBufferList.self).pointee.mNumberBuffers)
  }

  private static func tap(_ description: CATapDescription) throws -> AudioObjectID {
    var tap = AudioObjectID(kAudioObjectUnknown)
    let status = AudioHardwareCreateProcessTap(description, &tap)
    if status != noErr {
      throw Failure(step: "Hearing what the Mac plays", status: status, isMacSound: true)
    }
    return tap
  }

  private static func audioObjects(of pids: [pid_t]) -> [AudioObjectID] {
    pids.compactMap { pid in
      var address = address(kAudioHardwarePropertyTranslatePIDToProcessObject)
      var pid = pid
      var object = AudioObjectID(kAudioObjectUnknown)
      var size = UInt32(MemoryLayout<AudioObjectID>.size)
      let status = AudioObjectGetPropertyData(
        system, &address, UInt32(MemoryLayout<pid_t>.size), &pid, &size, &object)
      return status == noErr && object != kAudioObjectUnknown ? object : nil
    }
  }
}
