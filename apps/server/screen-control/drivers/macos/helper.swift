// SPDX-License-Identifier: AGPL-3.0-only
// Noyau macOS screen helper: JSON lines in, answers out, over the socket of "Noyau Screen Helper.app".
// Reply: one JSON line {"id", "ok", "result" | "error", "code"?, "bytes"?}; when "bytes" > 0 that many raw bytes follow it.
// Events (no id): {"event":"ready"|"input"|"refused", ...}. Needs Screen Recording and Accessibility.
// There is one build (build.sh) and it serves the Noyau service only: nothing here, no option and no variable, changes who
// is served, because whoever starts the app gets a program that holds its permissions.
import AppKit
import ApplicationServices
import Carbon.HIToolbox
import CoreGraphics
import Foundation
import IOKit.pwr_mgt
import ScreenCaptureKit
import Security
import UserNotifications
import VideoToolbox

// Events this helper posts carry this value, so its own input is never reported as the person's.
// The source this was built from (build.sh writes it): an installed app older than Noyau is told apart by it.
let buildId = Bundle.main.object(forInfoDictionaryKey: "NoyauSourceHash") as? String ?? ""
let marker: Int64 = 0x4E6F7961 // "Noya"
let source = CGEventSource(stateID: .combinedSessionState)
let writeQueue = DispatchQueue(label: "noyau.write")
let stateQueue = DispatchQueue(label: "noyau.state")
let invertWheel = ProcessInfo.processInfo.environment["NOYAU_MAC_WHEEL_INVERT"] == "1"

struct Failure: Error { let message: String; let code: String }

// ---------- clients ----------
// One connection: its own write order, so that a picture is never cut by an event.
final class Client {
    let input: Int32, output: Int32
    // What this connection left on the screen, let go of when it leaves: keys or a button it pressed, the banner it showed.
    var pressedInput = false, showsBanner = false
    // The screen this connection is watching: it ends with the connection.
    var screen: ScreenStream?
    private let writing = DispatchQueue(label: "noyau.write")
    init(input: Int32, output: Int32) { self.input = input; self.output = output }
    private func writeAll(_ data: Data) {
        data.withUnsafeBytes { raw in
            var sent = 0
            while sent < raw.count {
                let count = write(output, raw.baseAddress! + sent, raw.count - sent)
                if count <= 0 { return }
                sent += count
            }
        }
    }
    func send(_ object: [String: Any], bytes: Data? = nil) {
        var line = object
        if let bytes { line["bytes"] = bytes.count }
        guard var json = try? JSONSerialization.data(withJSONObject: line) else { return }
        json.append(10)
        writing.sync {
            writeAll(json)
            if let bytes { writeAll(bytes) }
        }
    }
}
let inputCommands: Set<String> = ["move", "button", "wheel", "scroll", "press", "type", "paste"]
let clientsLock = NSLock()
var clients: [ObjectIdentifier: Client] = [:]
var lastClientLeft = Date()
func emit(_ event: [String: Any]) {
    clientsLock.lock(); let all = Array(clients.values); clientsLock.unlock()
    for client in all { client.send(event) }
}

// ---------- screen geometry (the agent works in pixels, events in points) ----------
// Read at each use: the main screen can change (external screen unplugged, lid closed) and size, scale, clicks and capture must follow the same one.
var mainDisplay: CGDirectDisplayID { CGMainDisplayID() }
func activeDisplays() -> [CGDirectDisplayID] {
    var ids = [CGDirectDisplayID](repeating: 0, count: 16)
    var count: UInt32 = 0
    guard CGGetActiveDisplayList(16, &ids, &count) == .success, count > 0 else { return [mainDisplay] }
    return Array(ids.prefix(Int(count)))
}
// The whole desktop, every screen: global points, from the top left of the main screen, so negative for one above or left.
func displayBounds() -> CGRect { activeDisplays().map { CGDisplayBounds($0) }.reduce(CGRect.null) { $0.union($1) } }
// One scale for the whole desktop, the main screen's: another screen's picture is resampled to it.
func scaleFactor() -> CGFloat {
    let points = CGDisplayBounds(mainDisplay).width
    guard points > 0, let mode = CGDisplayCopyDisplayMode(mainDisplay) else { return 1 }
    return CGFloat(mode.pixelWidth) / points
}
func pixels(_ points: CGFloat) -> Int { Int((points * scaleFactor()).rounded()) }
func toPoints(_ px: Double) -> CGFloat { CGFloat(px) / scaleFactor() }
// The agent's pixels start at the top left of the whole desktop: places (not sizes) move by its origin.
func pointX(_ px: Double) -> CGFloat { displayBounds().minX + toPoints(px) }
func pointY(_ px: Double) -> CGFloat { displayBounds().minY + toPoints(px) }
func pixelX(_ point: CGFloat) -> Int { pixels(point - displayBounds().minX) }
func pixelY(_ point: CGFloat) -> Int { pixels(point - displayBounds().minY) }

// ---------- permissions ----------
func accessibilityTrusted() -> Bool { AXIsProcessTrusted() }
// Opens the system's own permission dialogs and puts this program in their lists: only when the person asks for it.
func askPermissions() {
    _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt" as CFString: true] as CFDictionary)
    if !CGPreflightScreenCaptureAccess() { _ = CGRequestScreenCaptureAccess() }
}
func screenAllowed() -> Bool { CGPreflightScreenCaptureAccess() }
// macOS silently drops posted events without the permission: an input that does nothing must not be reported as done.
func requireInput() throws {
    if !accessibilityTrusted() { throw Failure(message: "Accessibility is switched off for Noyau Screen Helper, so nothing was done. Run ask \"Switch Accessibility back on for Noyau Screen Helper\" and wait.", code: "permission-accessibility") }
}

// Recording permission switched off during the session: tell the core as the person's stop, once.
var screenWasAllowed = false
func watchScreenPermission() {
    screenWasAllowed = screenAllowed()
    Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
        let now = screenAllowed()
        if screenWasAllowed && !now { emit(["event": "screenLost"]); reportInput("stop") }
        screenWasAllowed = now
    }
}

// The system's own questions (permissions, passwords, "downloaded from the internet"): only the person answers them.
let consentPrograms: Set<String> = ["com.apple.UserNotificationCenter", "com.apple.accessibility.universalAccessAuthWarn", "com.apple.SecurityAgent",
                                    "com.apple.LocalAuthentication.UIAgent", "com.apple.coreservices.uiagent"]
func isConsentProgram(_ pid: pid_t) -> Bool {
    consentPrograms.contains(NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? "")
}
let consentRefusal = Failure(message: "macOS is asking the person something in a system dialog: nothing was done, and never answer it. Bring your own window to the front with focus, or run ask \"Answer the dialog of macOS on the screen\" and wait.", code: "consent")
// A person signed in to Noyau may click the permission windows from the live view; passwords and Touch ID stay at the computer.
let personClickPrograms: Set<String> = ["com.apple.UserNotificationCenter", "com.apple.accessibility.universalAccessAuthWarn"]
let passwordPrograms: Set<String> = ["com.apple.SecurityAgent", "com.apple.LocalAuthentication.UIAgent"]
let passwordRefusal = Failure(message: "macOS is asking for a password or Touch ID: nothing was done.", code: "consent-password")
// nil: this click may go on.
func clickRefusal(bundle: String, byPerson: Bool) -> Failure? {
    if !consentPrograms.contains(bundle) || (byPerson && personClickPrograms.contains(bundle)) { return nil }
    return byPerson && passwordPrograms.contains(bundle) ? passwordRefusal : consentRefusal
}
// Keys go to the front application, or to a panel that took the keyboard without becoming it.
func requireNoConsentForKeys() throws {
    if let front = frontApplication(), isConsentProgram(front.processIdentifier) { throw consentRefusal }
    var focused: CFTypeRef?
    guard AXUIElementCopyAttributeValue(AXUIElementCreateSystemWide(), kAXFocusedApplicationAttribute as CFString, &focused) == .success, let element = focused else { return }
    var pid: pid_t = 0
    AXUIElementGetPid(element as! AXUIElement, &pid)
    if isConsentProgram(pid) { throw consentRefusal }
}
// A click goes to the window the system names at the pointer.
@MainActor func requireNoConsentUnderPointer(byPerson: Bool) throws {
    let point = pointerPoints()
    let primaryHeight = Double(CGDisplayBounds(CGMainDisplayID()).height)
    let number = NSWindow.windowNumber(at: NSPoint(x: Double(point.x), y: primaryHeight - Double(point.y)), belowWindowWithWindowNumber: 0)
    if number == 0 { return }
    guard let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] else { throw Failure(message: "The window list could not be read.", code: "unreadable") }
    if let window = info.first(where: { ($0[kCGWindowNumber as String] as? Int) == number }), let pid = window[kCGWindowOwnerPID as String] as? Int32,
       let refusal = clickRefusal(bundle: NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? "", byPerson: byPerson) { throw refusal }
}

// ---------- capture ----------
var cachedDisplays: [SCDisplay] = []
func capture(x: Double, y: Double, width: Double, height: Double, whole: Bool) async throws -> (Data, Int, Int) {
    guard screenAllowed() else {
        throw Failure(message: "Allow Screen Recording for Noyau Screen Helper: System Settings > Privacy & Security > Screen & System Audio Recording, then reopen it.", code: "permission-screen")
    }
    // A sleeping or unplugged display gives an old or black picture: refuse it, and look the displays up again after it comes back.
    guard CGDisplayIsActive(mainDisplay) != 0, CGDisplayIsAsleep(mainDisplay) == 0 else { cachedDisplays = []; throw Failure(message: "The screen is asleep or disconnected.", code: "no-display") }
    let active = activeDisplays()
    if Set(cachedDisplays.map { $0.displayID }) != Set(active) || cachedDisplays.contains(where: { $0.width != Int(CGDisplayBounds($0.displayID).width) }) { cachedDisplays = [] }
    if cachedDisplays.isEmpty {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        cachedDisplays = content.displays.filter { active.contains($0.displayID) }
    }
    if cachedDisplays.isEmpty { throw Failure(message: "No screen to capture.", code: "no-display") }
    let scale = scaleFactor()
    let widthPx = whole ? pixels(displayBounds().width) : max(1, Int(width.rounded()))
    let heightPx = whole ? pixels(displayBounds().height) : max(1, Int(height.rounded()))
    let wanted = whole ? displayBounds() : CGRect(x: pointX(x), y: pointY(y), width: toPoints(width), height: toPoints(height))
    // Each screen gives its part of the wanted rectangle; what no screen covers stays black.
    var parts: [(image: CGImage, place: CGRect)] = []
    for display in cachedDisplays {
        let bounds = CGDisplayBounds(display.displayID)
        let shared = bounds.intersection(wanted)
        if shared.isNull || shared.width < 0.5 || shared.height < 0.5 { continue }
        let config = SCStreamConfiguration()
        config.pixelFormat = kCVPixelFormatType_32BGRA
        config.showsCursor = false
        config.sourceRect = shared.offsetBy(dx: -bounds.minX, dy: -bounds.minY)
        config.width = max(1, Int((shared.width * scale).rounded()))
        config.height = max(1, Int((shared.height * scale).rounded()))
        let filter = SCContentFilter(display: display, excludingWindows: [])
        do {
            let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
            parts.append((image, CGRect(x: ((shared.minX - wanted.minX) * scale).rounded(), y: ((shared.minY - wanted.minY) * scale).rounded(), width: CGFloat(config.width), height: CGFloat(config.height))))
        } catch { cachedDisplays = []; throw error }
    }
    let bytesPerRow = widthPx * 4
    var data = Data(count: bytesPerRow * heightPx)
    let drawn = data.withUnsafeMutableBytes { raw -> Bool in
        guard let context = CGContext(data: raw.baseAddress, width: widthPx, height: heightPx, bitsPerComponent: 8, bytesPerRow: bytesPerRow,
                                      space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { return false }
        // Core Graphics counts rows from the bottom.
        for part in parts { context.draw(part.image, in: CGRect(x: part.place.minX, y: CGFloat(heightPx) - part.place.maxY, width: part.place.width, height: part.place.height)) }
        return true
    }
    if !drawn { throw Failure(message: "The screen picture could not be read.", code: "capture") }
    return (data, widthPx, heightPx)
}

// ---------- the screen as a video ----------
// The owner watching from the Noyau page: the main display as H.264, pushed on the connection that asked, one event per
// picture. Pictures are not encoded while the viewer lags behind, so the delay does not grow with a slow link.
let maxPicturesAhead = 6

// The lengths of the encoder's units become the start codes a browser reads without a description of the stream.
func annexB(_ data: Data, parameterSets: [Data]) -> Data {
    let start = Data([0, 0, 0, 1])
    var out = Data()
    for set in parameterSets { out.append(start); out.append(set) }
    var offset = data.startIndex
    while offset + 4 <= data.endIndex {
        let length = data[offset..<offset + 4].reduce(0) { $0 << 8 | Int($1) }
        offset += 4
        if length <= 0 || offset + length > data.endIndex { break }
        out.append(start)
        out.append(data[offset..<offset + length])
        offset += length
    }
    return out
}
// The name a browser gives this stream: profile, constraints and level of its first parameter set.
func codecName(_ sps: Data) -> String {
    let bytes = [UInt8](sps.prefix(4))
    return bytes.count == 4 ? String(format: "avc1.%02x%02x%02x", bytes[1], bytes[2], bytes[3]) : "avc1.42002a"
}
// The video is never larger than the screen, and its sides are even.
func videoSize(width: Int, height: Int, limit: Int) -> (Int, Int) {
    let target = min(width, max(320, limit))
    let scaled = Int((Double(height) * Double(target) / Double(max(1, width))).rounded())
    return (target / 2 * 2, max(2, scaled / 2 * 2))
}

final class ScreenStream: NSObject, SCStreamOutput, SCStreamDelegate {
    private weak var client: Client?
    private let queue = DispatchQueue(label: "noyau.screen")
    private var stream: SCStream?
    private var encoder: VTCompressionSession?
    private var last: CVPixelBuffer?
    private var sent = 0, acknowledged = 0
    private var wantsKey = true, isBehind = false, isStopped = false
    private var width = 0, height = 0
    private var awake = IOPMAssertionID(0)

    init(client: Client) { self.client = client; super.init() }

    func start(maxWidth: Int, bitrate: Int) async throws -> [String: Any] {
        guard screenAllowed() else {
            throw Failure(message: "Allow Screen Recording for Noyau Screen Helper: System Settings > Privacy & Security > Screen & System Audio Recording, then reopen it.", code: "permission-screen")
        }
        // A sleeping display is woken, and kept awake while someone watches.
        var woken = IOPMAssertionID(0)
        IOPMAssertionDeclareUserActivity("Noyau remote screen" as CFString, kIOPMUserActiveLocal, &woken)
        IOPMAssertionCreateWithName(kIOPMAssertionTypePreventUserIdleDisplaySleep as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn), "Noyau remote screen" as CFString, &awake)
        var found: SCDisplay?
        for attempt in 0..<10 {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            found = content.displays.first { $0.displayID == mainDisplay }
            if found != nil && CGDisplayIsAsleep(mainDisplay) == 0 { break }
            if attempt == 9 { found = nil } else { try await Task.sleep(nanoseconds: 300_000_000) }
        }
        guard let display = found else { throw Failure(message: "No screen to capture.", code: "no-display") }
        let bounds = CGDisplayBounds(display.displayID)
        let full = (pixels(bounds.width), pixels(bounds.height))
        (width, height) = videoSize(width: full.0, height: full.1, limit: maxWidth)
        try makeEncoder(bitrate: max(500_000, min(40_000_000, bitrate)))
        let config = SCStreamConfiguration()
        config.width = width
        config.height = height
        config.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
        config.minimumFrameInterval = CMTime(value: 1, timescale: 60)
        config.queueDepth = 5
        config.showsCursor = true
        let stream = SCStream(filter: SCContentFilter(display: display, excludingWindows: []), configuration: config, delegate: self)
        try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        try await stream.startCapture()
        let isLate = queue.sync { () -> Bool in if isStopped { return true }; self.stream = stream; return false }
        if isLate { try? await stream.stopCapture(); throw Failure(message: "The screen was closed while it was opening.", code: "closed") }
        // Where the video sits among the pixels the other commands speak in, and how large that part is.
        return ["width": width, "height": height, "originX": pixelX(bounds.minX), "originY": pixelY(bounds.minY), "screenWidth": full.0, "screenHeight": full.1]
    }

    private func makeEncoder(bitrate: Int) throws {
        var session: VTCompressionSession?
        let spec = [kVTVideoEncoderSpecification_EnableLowLatencyRateControl: true] as CFDictionary
        let status = VTCompressionSessionCreate(allocator: nil, width: Int32(width), height: Int32(height), codecType: kCMVideoCodecType_H264, encoderSpecification: spec,
                                                imageBufferAttributes: nil, compressedDataAllocator: nil, outputCallback: nil, refcon: nil, compressionSessionOut: &session)
        guard status == noErr, let session else { throw Failure(message: "This Mac could not start its video encoder.", code: "encoder") }
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_RealTime, value: kCFBooleanTrue)
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_AllowFrameReordering, value: kCFBooleanFalse)
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_AverageBitRate, value: bitrate as CFNumber)
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_ExpectedFrameRate, value: 60 as CFNumber)
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_MaxKeyFrameInterval, value: 100_000 as CFNumber)
        encoder = session
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, !isStopped,
              let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let raw = attachments.first?[.status] as? Int, SCFrameStatus(rawValue: raw) == .complete,
              let picture = CMSampleBufferGetImageBuffer(sample) else { return }
        last = picture
        encode()
    }

    // On the queue. The newest picture waits for room, so the last state of a screen that stops moving is always sent.
    private func encode() {
        guard let encoder, let picture = last, !isStopped else { return }
        if sent - acknowledged >= maxPicturesAhead { isBehind = true; return }
        isBehind = false
        sent += 1
        let number = sent
        let properties = wantsKey ? [kVTEncodeFrameOptionKey_ForceKeyFrame: true] as CFDictionary : nil
        wantsKey = false
        let time = CMTime(value: CMTimeValue(DispatchTime.now().uptimeNanoseconds / 1000), timescale: 1_000_000)
        VTCompressionSessionEncodeFrame(encoder, imageBuffer: picture, presentationTimeStamp: time, duration: .invalid, frameProperties: properties, infoFlagsOut: nil) { [weak self] status, _, encoded in
            guard let self else { return }
            guard status == noErr, let encoded else { self.queue.async { self.acknowledged += 1; self.wantsKey = true }; return }
            self.deliver(encoded, number: number)
        }
    }

    private func deliver(_ sample: CMSampleBuffer, number: Int) {
        guard let client, let block = CMSampleBufferGetDataBuffer(sample) else { return }
        var bytes = Data(count: CMBlockBufferGetDataLength(block))
        let copied = bytes.withUnsafeMutableBytes { CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: $0.count, destination: $0.baseAddress!) }
        guard copied == kCMBlockBufferNoErr else { return }
        let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[CFString: Any]]
        let isKey = (attachments?.first?[kCMSampleAttachmentKey_NotSync] as? Bool) != true
        var sets: [Data] = []
        if isKey, let format = CMSampleBufferGetFormatDescription(sample) {
            var index = 0, count = 1
            while index < count {
                var pointer: UnsafePointer<UInt8>?
                var size = 0
                if CMVideoFormatDescriptionGetH264ParameterSetAtIndex(format, parameterSetIndex: index, parameterSetPointerOut: &pointer, parameterSetSizeOut: &size, parameterSetCountOut: &count, nalUnitHeaderLengthOut: nil) != noErr { break }
                if let pointer { sets.append(Data(bytes: pointer, count: size)) }
                index += 1
            }
        }
        var event: [String: Any] = ["event": "picture", "number": number, "key": isKey]
        if let first = sets.first { event["codec"] = codecName(first) }
        client.send(event, bytes: annexB(bytes, parameterSets: sets))
    }

    func acknowledge(_ number: Int) {
        queue.async {
            self.acknowledged = max(self.acknowledged, min(number, self.sent))
            if self.isBehind { self.encode() }
        }
    }

    // A viewer that lost its place asks to start again from a whole picture.
    func refresh() {
        queue.async { self.wantsKey = true; self.acknowledged = self.sent; self.encode() }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        emit(["event": "screenLost"])
        stop()
    }

    func stop() {
        queue.async {
            if self.isStopped { return }
            self.isStopped = true
            let stream = self.stream
            self.stream = nil
            if let encoder = self.encoder { VTCompressionSessionInvalidate(encoder) }
            self.encoder = nil
            self.last = nil
            if self.awake != 0 { IOPMAssertionRelease(self.awake); self.awake = 0 }
            if let stream { Task { try? await stream.stopCapture() } }
        }
    }
}

// ---------- input ----------
var heldKeys = Set<CGKeyCode>()
var heldButtons = Set<String>()
var lastPoint = CGPoint.zero
var lastClick = (time: Date.distantPast, point: CGPoint.zero, count: 0)

// When this helper last posted each kind of event: the polling watcher tells the person's from its own by it.
var ownPosts: [CGEventType: Date] = [:]
func stamp(_ event: CGEvent?) -> CGEvent? {
    if let event { ownPosts[event.type] = Date() }
    event?.setIntegerValueField(.eventSourceUserData, value: marker)
    return event
}

func pointerPoints() -> CGPoint { CGEvent(source: nil)?.location ?? lastPoint }

func movePointer(x: Double, y: Double) {
    let target = CGPoint(x: pointX(x), y: pointY(y))
    let dragging = heldButtons.contains("left") ? CGEventType.leftMouseDragged : heldButtons.contains("right") ? .rightMouseDragged : heldButtons.contains("middle") ? .otherMouseDragged : .mouseMoved
    let button: CGMouseButton = heldButtons.contains("right") ? .right : heldButtons.contains("middle") ? .center : .left
    stamp(CGEvent(mouseEventSource: source, mouseType: dragging, mouseCursorPosition: target, mouseButton: button))?.post(tap: .cghidEventTap)
    lastPoint = target
}

func mouseButton(_ name: String, down: Bool, flags: CGEventFlags = []) throws {
    let types: [String: (CGEventType, CGEventType, CGMouseButton)] = [
        "left": (.leftMouseDown, .leftMouseUp, .left), "right": (.rightMouseDown, .rightMouseUp, .right), "middle": (.otherMouseDown, .otherMouseUp, .center),
    ]
    guard let (downType, upType, button) = types[name] else { throw Failure(message: "Unknown mouse button.", code: "bad-request") }
    let point = pointerPoints()
    guard let event = stamp(CGEvent(mouseEventSource: source, mouseType: down ? downType : upType, mouseCursorPosition: point, mouseButton: button)) else { return }
    if down {
        let near = hypot(point.x - lastClick.point.x, point.y - lastClick.point.y) < 6
        let count = (near && Date().timeIntervalSince(lastClick.time) < NSEvent.doubleClickInterval) ? lastClick.count + 1 : 1
        lastClick = (Date(), point, count)
        heldButtons.insert(name)
    } else {
        heldButtons.remove(name)
    }
    event.setIntegerValueField(.mouseEventClickState, value: Int64(lastClick.count))
    if !flags.isEmpty { event.flags = flags }
    event.post(tap: .cghidEventTap)
}

func wheel(_ direction: String) {
    let lines: Int32 = (direction == "up" ? 3 : -3) * (invertWheel ? -1 : 1)
    stamp(CGEvent(scrollWheelEvent2Source: source, units: .line, wheelCount: 1, wheel1: lines, wheel2: 0, wheel3: 0))?.post(tap: .cghidEventTap)
}

// A trackpad or a finger scrolls by pixels, both ways: what is positive moves the content down and right, as on a Mac.
func scroll(dx: Double, dy: Double) {
    let clamp = { (value: Double) -> Int32 in Int32(max(-2000, min(2000, value.isFinite ? value.rounded() : 0))) }
    stamp(CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: clamp(dy), wheel2: clamp(dx), wheel3: 0))?.post(tap: .cghidEventTap)
}

// US ANSI virtual key codes; modifiers by name. A virtual code is a place on the keyboard, not a letter: letters are looked
// up in the layout in use first (on a French keyboard the US place of A writes Q, and Command+A would quit), and this table
// only serves what the layout does not write (digits of a French keyboard, letters of a Cyrillic or Greek one).
let named: [String: CGKeyCode] = [
    "Enter": 36, "Tab": 48, "Escape": 53, "Backspace": 51, "Delete": 117, "Space": 49, "Insert": 114,
    "ArrowLeft": 123, "ArrowRight": 124, "ArrowDown": 125, "ArrowUp": 126, "Home": 115, "End": 119, "PageUp": 116, "PageDown": 121,
    "F1": 122, "F2": 120, "F3": 99, "F4": 118, "F5": 96, "F6": 97, "F7": 98, "F8": 100, "F9": 101, "F10": 109, "F11": 103, "F12": 111,
]
let letters: [Character: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
    "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33,
    "i": 34, "p": 35, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "`": 50,
]
// Control and Option keep their meaning; Meta is Command, as agents write it for the Super key elsewhere.
let modifierKeys: [String: (CGKeyCode, CGEventFlags)] = [
    "Control": (59, .maskControl), "Shift": (56, .maskShift), "Alt": (58, .maskAlternate), "Meta": (55, .maskCommand),
]
let aliases = ["Return": "Enter", "Esc": "Escape", "Del": "Delete", "Ctrl": "Control", "Super": "Meta", "Cmd": "Meta", "Command": "Meta",
               "Option": "Alt", "Left": "ArrowLeft", "Up": "ArrowUp", "Right": "ArrowRight", "Down": "ArrowDown"]

// What a key writes in a layout; isCommand: as a shortcut reads it (some layouts switch to QWERTY with Command held).
func written(_ layout: UnsafePointer<UCKeyboardLayout>, _ code: UInt16, isShift: Bool, isCommand: Bool) -> String {
    var deadKeys: UInt32 = 0
    var length = 0
    var units = [UniChar](repeating: 0, count: 4)
    let modifiers = UInt32(((isShift ? shiftKey : 0) | (isCommand ? cmdKey : 0)) >> 8)
    let status = UCKeyTranslate(layout, code, UInt16(kUCKeyActionDisplay), modifiers, UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask), &deadKeys, units.count, &length, &units)
    return status == noErr ? String(utf16CodeUnits: units, count: length) : ""
}
// Main thread only, as the input source functions require.
func layoutKey(_ character: String, isCommand: Bool) -> (code: CGKeyCode, needsShift: Bool)? {
    let wanted = character.lowercased()
    for source in [TISCopyCurrentKeyboardLayoutInputSource(), TISCopyCurrentASCIICapableKeyboardLayoutInputSource()] {
        guard let input = source?.takeRetainedValue(), let property = TISGetInputSourceProperty(input, kTISPropertyUnicodeKeyLayoutData) else { continue }
        let data = Unmanaged<CFData>.fromOpaque(property).takeUnretainedValue() as Data
        let found: (CGKeyCode, Bool)? = data.withUnsafeBytes { raw in
            guard let layout = raw.bindMemory(to: UCKeyboardLayout.self).baseAddress else { return nil }
            // The keypad (65 and above) writes digits too, but shortcuts are bound to the main block.
            for isShift in [false, true] {
                // A digit that needs Shift keeps its US place: Command+1 is bound to the key, not to the character.
                if isShift, Int(wanted) != nil { return nil }
                for code in UInt16(0)..<UInt16(65) where written(layout, code, isShift: isShift, isCommand: isCommand).lowercased() == wanted { return (CGKeyCode(code), isShift) }
            }
            return nil
        }
        if let found { return (code: found.0, needsShift: found.1) }
    }
    return nil
}
// The key and the Shift that a one-character name stands for.
func keyFor(_ character: String, isCommand: Bool) -> (code: CGKeyCode, needsShift: Bool)? {
    layoutKey(character, isCommand: isCommand) ?? letters[Character(character.lowercased())].map { (code: $0, needsShift: false) }
}

func keyEvent(_ code: CGKeyCode, down: Bool, flags: CGEventFlags) -> CGEvent? {
    let event = stamp(CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down))
    // A real arrow key carries these two: without them Safari does not take Command+Left as Back.
    let isArrow = (123...126).contains(code)
    event?.flags = isArrow ? flags.union([.maskNumericPad, .maskSecondaryFn]) : flags
    return event
}

func press(_ combo: String) throws {
    var parts: [String] = combo == "+" || combo.hasSuffix("++") ? Array(combo.dropLast().split(separator: "+").map(String.init)) + ["+"] : combo.split(separator: "+", omittingEmptySubsequences: false).map(String.init)
    parts = parts.map { aliases[$0] ?? $0 }
    guard let last = parts.popLast(), !last.isEmpty else { throw Failure(message: "Unknown key.", code: "bad-request") }
    if last == "PrintScreen" || last == "Print" || last == "PrtSc" { throw Failure(message: "A Mac has no PrintScreen key: the screen is already captured by the driver.", code: "bad-request") }
    var flags = CGEventFlags()
    var modifiers: [CGKeyCode] = []
    for name in parts {
        guard let (code, flag) = modifierKeys[name] else { throw Failure(message: "Unknown key. Use Enter, Tab, Escape, ArrowDown, F5, Meta+a...", code: "bad-request") }
        modifiers.append(code)
        flags.insert(flag)
    }
    var code: CGKeyCode?
    var unicode: String?
    if let value = named[last] { code = value }
    else if let value = modifierKeys[last] { code = value.0; flags.insert(value.1) }
    else if last.count == 1, let found = keyFor(last, isCommand: parts.contains("Meta")) {
        code = found.code
        if found.needsShift || (parts.isEmpty && last.uppercased() == last && last.lowercased() != last) { flags.insert(.maskShift) }
    }
    else if last.count == 1 { unicode = last }
    else { throw Failure(message: "Unknown key. Use Enter, Tab, Escape, ArrowDown, F5, Meta+a...", code: "bad-request") }
    defer { for code in modifiers { heldKeys.remove(code) } }
    var held = CGEventFlags()
    for (index, modifier) in modifiers.enumerated() {
        held.insert(modifierKeys.values.first { $0.0 == modifier }!.1)
        keyEvent(modifier, down: true, flags: held)?.post(tap: .cghidEventTap)
        heldKeys.insert(modifiers[index])
    }
    defer { for modifier in modifiers.reversed() { keyEvent(modifier, down: false, flags: [])?.post(tap: .cghidEventTap) } }
    if let code {
        keyEvent(code, down: true, flags: flags)?.post(tap: .cghidEventTap)
        // A modifier pressed alone is released without its own flag, else the system goes on believing it is held.
        keyEvent(code, down: false, flags: modifierKeys[last] == nil ? flags : [])?.post(tap: .cghidEventTap)
    } else if let unicode { typeText(unicode, flags: flags) }
}

// One character as a Unicode keystroke: independent of the keyboard layout.
func typeText(_ text: String, flags: CGEventFlags = []) {
    let units = Array(text.utf16)
    for down in [true, false] {
        guard let event = stamp(CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)) else { continue }
        event.flags = flags
        event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
        event.post(tap: .cghidEventTap)
    }
}

func releaseAll() {
    for code in heldKeys { keyEvent(code, down: false, flags: [])?.post(tap: .cghidEventTap) }
    heldKeys.removeAll()
    for name in heldButtons { try? mouseButton(name, down: false) }
    heldButtons.removeAll()
}

// ---------- accessibility ----------
func attribute(_ element: AXUIElement, _ name: String) -> AnyObject? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value as AnyObject? : nil
}
func text(_ element: AXUIElement, _ name: String) -> String? { attribute(element, name) as? String }
func frame(_ element: AXUIElement) -> CGRect? {
    guard let position = attribute(element, kAXPositionAttribute), let size = attribute(element, kAXSizeAttribute) else { return nil }
    var point = CGPoint.zero, extent = CGSize.zero
    guard AXValueGetValue(position as! AXValue, .cgPoint, &point), AXValueGetValue(size as! AXValue, .cgSize, &extent) else { return nil }
    return CGRect(origin: point, size: extent)
}
func pixelRect(_ rect: CGRect) -> [String: Any] {
    ["x": pixelX(rect.minX), "y": pixelY(rect.minY), "width": pixels(rect.width), "height": pixels(rect.height)]
}
func frontApplication() -> NSRunningApplication? { NSWorkspace.shared.frontmostApplication }
// Who the keys go to: a panel that does not activate (Spotlight, the quick search of a password manager) holds the keyboard
// while another application stays in front. The deny list and the password check must see the panel.
func keyboardApplication() -> NSRunningApplication? {
    var focused: CFTypeRef?
    if AXUIElementCopyAttributeValue(AXUIElementCreateSystemWide(), kAXFocusedApplicationAttribute as CFString, &focused) == .success, let element = focused {
        var pid: pid_t = 0
        AXUIElementGetPid(element as! AXUIElement, &pid)
        if let app = NSRunningApplication(processIdentifier: pid) { return app }
    }
    return frontApplication()
}
func appElement(_ app: NSRunningApplication) -> AXUIElement {
    let element = AXUIElementCreateApplication(app.processIdentifier)
    // Chrome and Electron only build their page tree when an assistive tool asks.
    AXUIElementSetAttributeValue(element, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    AXUIElementSetAttributeValue(element, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
    return element
}

// Unknown is not "no": an AX error that does not mean "nothing is focused" throws, so the core asks the person.
func isPasswordFocused() throws -> Bool {
    guard accessibilityTrusted() else { throw Failure(message: "Accessibility is not allowed, so the focused field cannot be checked.", code: "permission-accessibility") }
    guard let app = keyboardApplication() else { throw Failure(message: "No front application could be found to check the focused field.", code: "unreadable") }
    var value: CFTypeRef?
    // appElement: Chrome and Electron name the focused field of a page only once their tree is asked for.
    let status = AXUIElementCopyAttributeValue(appElement(app), kAXFocusedUIElementAttribute as CFString, &value)
    if status == .noValue || status == .attributeUnsupported { return false }
    guard status == .success, let focused = value else { throw Failure(message: "The focused field could not be read (accessibility error \(status.rawValue)).", code: "unreadable") }
    let element = focused as! AXUIElement
    let subrole = text(element, kAXSubroleAttribute), role = text(element, kAXRoleAttribute)
    if subrole == nil && role == nil { throw Failure(message: "The role of the focused field could not be read.", code: "unreadable") }
    return subrole == "AXSecureTextField" || role == "AXSecureTextField"
}

let controlRoles: [String: (String, String)] = [
    "AXButton": ("button", ""), "AXLink": ("a", ""), "AXTextField": ("input", "text"), "AXTextArea": ("input", "text"), "AXSecureTextField": ("input", "password"),
    "AXCheckBox": ("input", "checkbox"), "AXRadioButton": ("input", "radio"), "AXPopUpButton": ("select", ""), "AXComboBox": ("select", ""),
    "AXMenuItem": ("menuitem", ""), "AXMenuBarItem": ("menuitem", ""), "AXTab": ("tab", ""), "AXSlider": ("input", "range"), "AXIncrementor": ("input", "number"),
    "AXDisclosureTriangle": ("button", ""), "AXSwitch": ("input", "checkbox"),
]
let textRoles: Set<String> = ["AXStaticText", "AXHeading"]

// A box that a page makes editable without giving it a role (a reply box of YouTube) is a place to type too.
func controlKind(_ role: String, isInPage: Bool, isEditableBox: () -> Bool) -> (String, String)? {
    if let known = controlRoles[role] { return known }
    return role == "AXGroup" && isInPage && isEditableBox() ? ("input", "text") : nil
}
// What a text box holds never names it.
func controlLabel(_ type: String, _ name: String, _ value: () -> String) -> String {
    String((type == "text" || type == "password" || !name.isEmpty ? name : value()).prefix(200))
}
// The box itself, not what it holds: browsers name the outermost editable element on itself and on all inside it.
func isEditableBox(_ element: AXUIElement) -> Bool {
    for name in ["AXHighestEditableAncestor", "AXEditableAncestor"] {
        var found: CFTypeRef?
        if AXUIElementCopyAttributeValue(element, name as CFString, &found) == .success, let ancestor = found, CFGetTypeID(ancestor) == AXUIElementGetTypeID() { return CFEqual(ancestor, element) }
    }
    var settable: DarwinBoolean = false
    return AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable) == .success && settable.boolValue
}

let maxControls = 2000
let maxNodes = 20000
// menuRoots: the menu bar and the open menus, which are not part of the window's tree.
func readTree(root: AXUIElement?, title: String, menuRoots: [(AXUIElement, Bool)] = []) -> [String: Any] {
    var queue: [(AXUIElement, Bool)] = (root.map { [($0, false)] } ?? []) + menuRoots
    // The elements that descend from a web page.
    var webNodes = Set<CFHashCode>()
    var cursor = 0
    var texts: [String] = []
    var controls: [[String: Any]] = []
    var url = ""
    var isPartial = false
    let deadline = Date().addingTimeInterval(6)
    while cursor < queue.count {
        if cursor >= maxNodes || controls.count >= maxControls || Date() >= deadline { isPartial = true; break }
        let (node, parentInMenu) = queue[cursor]; cursor += 1
        let role = text(node, kAXRoleAttribute) ?? ""
        let inMenu = parentInMenu || role == "AXMenu"
        if url.isEmpty, role == "AXWebArea", let address = attribute(node, kAXURLAttribute) { url = (address as? URL)?.absoluteString ?? "\(address)" }
        if url.isEmpty, role == "AXWindow" || role == "AXWebArea", let doc = text(node, kAXDocumentAttribute) { url = doc }
        let label = text(node, kAXTitleAttribute).flatMap { $0.isEmpty ? nil : $0 } ?? text(node, kAXDescriptionAttribute).flatMap { $0.isEmpty ? nil : $0 } ?? text(node, kAXPlaceholderValueAttribute) ?? ""
        if textRoles.contains(role) {
            if let value = text(node, kAXValueAttribute) ?? Optional(label), !value.isEmpty { texts.append(value) }
        } else if let (tag, type) = controlKind(role, isInPage: webNodes.contains(CFHash(node)), isEditableBox: { isEditableBox(node) }) {
            // What a document or a message box holds is what the window says (a password field has its own role).
            if role == "AXTextArea", let value = text(node, kAXValueAttribute), !value.isEmpty, text(node, kAXSubroleAttribute) != "AXSecureTextField" { texts.append(String(value.prefix(20000))) }
            let hidden = (attribute(node, "AXHidden") as? Bool) == true
            if let box = frame(node), box.width > 0, box.height > 0, !hidden {
                var entry: [String: Any] = ["tag": tag, "type": type, "label": controlLabel(type, label, { text(node, kAXValueAttribute) ?? "" })]
                entry.merge(pixelRect(box)) { $1 }
                // x, y are the centre of the control; width and height are its size.
                entry["x"] = pixelX(box.midX); entry["y"] = pixelY(box.midY)
                if inMenu && role == "AXMenuItem" { entry["inMenu"] = true }
                if role == "AXCheckBox" || role == "AXRadioButton" || role == "AXSwitch", let value = attribute(node, kAXValueAttribute) as? NSNumber { entry["checked"] = value.intValue != 0 }
                controls.append(entry)
            }
        }
        // A closed menu of the menu bar still has its entries in the tree: only an open one is read.
        if role == "AXMenuBarItem" { continue }
        // Chrome keeps the entries of a closed web drop-down in its tree: an open one is a menu of the system, read apart.
        let isWeb = role == "AXWebArea" || webNodes.contains(CFHash(node))
        if isWeb && role == "AXPopUpButton" { continue }
        var children: CFTypeRef?
        let status = AXUIElementCopyAttributeValue(node, kAXChildrenAttribute as CFString, &children)
        if status == .cannotComplete { isPartial = true }
        if status == .success, let list = children as? [AXUIElement] {
            if isWeb { for child in list { webNodes.insert(CFHash(child)) } }
            queue.append(contentsOf: list.map { ($0, inMenu) })
        }
    }
    var seen = Set<String>()
    let unique = texts.filter { seen.insert($0).inserted }
    var result: [String: Any] = ["title": title, "url": url, "text": String(unique.joined(separator: "\n").prefix(20000)), "controls": controls]
    if isPartial { result["isPartial"] = true; result["note"] = "Part of this window could not be read." }
    else if controls.isEmpty && unique.isEmpty { result["note"] = "This application shows no accessibility tree: use screenshots." }
    return result
}

func elements(_ element: AXUIElement, _ name: String) -> [AXUIElement] { (attribute(element, name) as? [AXUIElement]) ?? [] }
func menuBarItems(_ app: NSRunningApplication) -> [AXUIElement] {
    guard let bar = attribute(appElement(app), "AXMenuBar") else { return [] }
    return elements(bar as! AXUIElement, kAXChildrenAttribute)
}
func menuRoots(_ app: NSRunningApplication) -> [(AXUIElement, Bool)] {
    var roots: [(AXUIElement, Bool)] = []
    for item in menuBarItems(app) {
        roots.append((item, false))
        if (attribute(item, "AXSelected") as? Bool) == true { roots.append(contentsOf: elements(item, kAXChildrenAttribute).map { ($0, true) }) }
    }
    // Context menus hang from the application itself.
    roots.append(contentsOf: elements(appElement(app), kAXChildrenAttribute).filter { text($0, kAXRoleAttribute) == "AXMenu" }.map { ($0, true) })
    return roots
}

func frontWindowElement(of app: NSRunningApplication) -> AXUIElement? {
    let element = appElement(app)
    if let window = attribute(element, kAXFocusedWindowAttribute) ?? attribute(element, kAXMainWindowAttribute) { return (window as! AXUIElement) }
    return (attribute(element, kAXWindowsAttribute) as? [AXUIElement])?.first
}

func readPage() -> [String: Any] {
    guard accessibilityTrusted() else { return ["note": "Allow Accessibility for Noyau Screen Helper to read pages: use screenshots."] }
    guard let app = keyboardApplication() else { return ["note": "No window in front: use screenshots."] }
    let window = frontWindowElement(of: app)
    let menus = menuRoots(app)
    if window == nil && menus.isEmpty { return ["note": "No window in front: use screenshots."] }
    var page = readTree(root: window, title: window.flatMap { text($0, kAXTitleAttribute) } ?? "", menuRoots: menus)
    if let list = browserOpenListWindow(app) {
        page["hasOpenList"] = true
        // The entries of the browser's own list are marked, so choosing one by name is not taken for a click behind the list.
        page["controls"] = ((page["controls"] as? [[String: Any]]) ?? []) + listEntries(list)
    }
    return page
}

func isBrowser(_ app: NSRunningApplication) -> Bool {
    guard let name = app.localizedName?.lowercased() else { return false }
    // "arc" is a whole name: it is also inside "Search" and "Archive Utility".
    return name == "arc" || browserWords.contains { name.contains($0) }
}

// A list of the browser itself (earlier entries of a field, addresses) is open over the page: a window of the browser above layer 0 that holds a list (AXList, AXTable, AXMenu, AXOutline). AXExpanded on the focused field is not used: a page's own combobox says it too, and Escape would then go to the page. A tooltip or a permission bubble has no list, so it is left alone. Conservative: when the popup is not in the browser's accessibility windows, nothing is flagged.
let listRoles: Set<String> = ["AXList", "AXTable", "AXMenu", "AXOutline"]
func browserOpenListWindow(_ app: NSRunningApplication) -> AXUIElement? {
    guard isBrowser(app) else { return nil }
    let windows = (attribute(appElement(app), kAXWindowsAttribute) as? [AXUIElement]) ?? []
    for popup in browserPopupWindows(app) {
        guard let boundsDict = popup[kCGWindowBounds as String] as? NSDictionary, let bounds = CGRect(dictionaryRepresentation: boundsDict) else { continue }
        for candidate in windows {
            guard let box = frame(candidate), abs(box.minX - bounds.minX) < 3, abs(box.minY - bounds.minY) < 3, abs(box.width - bounds.width) < 3, abs(box.height - bounds.height) < 3 else { continue }
            if containsRole(candidate, in: listRoles) { return candidate }
        }
    }
    return nil
}

func listEntries(_ window: AXUIElement) -> [[String: Any]] {
    var queue: [AXUIElement] = [window]
    var cursor = 0
    var entries: [[String: Any]] = []
    while cursor < queue.count && cursor < 300 && entries.count < 50 {
        let node = queue[cursor]; cursor += 1
        let role = text(node, kAXRoleAttribute) ?? ""
        if role == "AXRow" || role == "AXMenuItem", let box = frame(node), box.width > 0, box.height > 0 {
            let label = text(node, kAXTitleAttribute).flatMap { $0.isEmpty ? nil : $0 } ?? firstText(node) ?? ""
            if !label.isEmpty {
                entries.append(["tag": "option", "type": "", "label": String(label.prefix(200)), "x": pixelX(box.midX), "y": pixelY(box.midY), "width": pixels(box.width), "height": pixels(box.height), "inBrowserList": true])
            }
        }
        if let children = attribute(node, kAXChildrenAttribute) as? [AXUIElement] { queue.append(contentsOf: children) }
    }
    return entries
}

func firstText(_ root: AXUIElement) -> String? {
    var queue: [AXUIElement] = [root]
    var cursor = 0
    while cursor < queue.count && cursor < 40 {
        let node = queue[cursor]; cursor += 1
        if text(node, kAXRoleAttribute) == "AXStaticText", let value = text(node, kAXValueAttribute) ?? text(node, kAXTitleAttribute), !value.isEmpty { return value }
        if let children = attribute(node, kAXChildrenAttribute) as? [AXUIElement] { queue.append(contentsOf: children) }
    }
    return nil
}

func containsRole(_ root: AXUIElement, in roles: Set<String>) -> Bool {
    var queue: [AXUIElement] = [root]
    var cursor = 0
    while cursor < queue.count && cursor < 300 {
        let node = queue[cursor]; cursor += 1
        if let role = text(node, kAXRoleAttribute), roles.contains(role) { return true }
        if let children = attribute(node, kAXChildrenAttribute) as? [AXUIElement] { queue.append(contentsOf: children) }
    }
    return false
}

func browserPopupWindows(_ app: NSRunningApplication) -> [[String: Any]] {
    let info = (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]) ?? []
    return info.filter { window in
        guard (window[kCGWindowOwnerPID as String] as? Int32) == app.processIdentifier, let layer = window[kCGWindowLayer as String] as? Int, layer > 0,
              (window[kCGWindowAlpha as String] as? Double ?? 1) > 0,
              let boundsDict = window[kCGWindowBounds as String] as? NSDictionary, let bounds = CGRect(dictionaryRepresentation: boundsDict) else { return false }
        return bounds.width > 40 && bounds.height > 20
    }
}

let browserWords = ["chrom", "firefox", "safari", "edge", "brave", "vivaldi", "opera"]
func browserApps() -> [NSRunningApplication] {
    NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && isBrowser($0) }
}

func browserWindows() -> [[String: Any]] {
    guard accessibilityTrusted() else { return [] }
    var found: [[String: Any]] = []
    let frontPid = frontApplication()?.processIdentifier
    for app in browserApps() {
        let element = appElement(app)
        let main = attribute(element, kAXFocusedWindowAttribute)
        for window in (attribute(element, kAXWindowsAttribute) as? [AXUIElement]) ?? [] {
            guard let box = frame(window), box.width > 0 else { continue }
            var url = text(window, kAXDocumentAttribute) ?? ""
            if url.isEmpty {
                var queue: [AXUIElement] = [window]; var cursor = 0
                while cursor < queue.count && cursor < 2500 {
                    let node = queue[cursor]; cursor += 1
                    if text(node, kAXRoleAttribute) == "AXWebArea", let address = attribute(node, kAXURLAttribute) { url = (address as? URL)?.absoluteString ?? "\(address)"; break }
                    if let children = attribute(node, kAXChildrenAttribute) as? [AXUIElement] { queue.append(contentsOf: children) }
                }
            }
            var entry: [String: Any] = ["title": text(window, kAXTitleAttribute) ?? "", "url": url, "active": app.processIdentifier == frontPid && main != nil && CFEqual(main, window)]
            entry.merge(pixelRect(box)) { $1 }
            found.append(entry)
        }
    }
    return found
}

func readPageOf(title: String) -> [String: Any] {
    guard accessibilityTrusted() else { return ["note": "Allow Accessibility for Noyau Screen Helper to read pages: use screenshots."] }
    for app in browserApps() {
        for window in (attribute(appElement(app), kAXWindowsAttribute) as? [AXUIElement]) ?? [] where text(window, kAXTitleAttribute) == title {
            return readTree(root: window, title: title)
        }
    }
    return ["note": "That window is not open any more: list the windows again."]
}

func valueAt(x: Double, y: Double) -> String {
    var element: AXUIElement?
    guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(pointX(x)), Float(pointY(y)), &element) == .success, let found = element else { return "" }
    for name in [kAXValueAttribute, kAXTitleAttribute, kAXDescriptionAttribute] {
        if let value = attribute(found, name) as? String, !value.isEmpty { return value }
    }
    return ""
}

// ---------- the whole document ----------
// A web page from its first line to its last, also what is scrolled out of view, in the order of the page and with what comes
// twice: the reply of the Linux reader (page-reader.py), line by line. Each line says what it is, so that words a person wrote
// are never taken for a button of the site. What a field holds is never told. When in doubt, hasGap.
// isEditableRoot: a box the person types in, whatever its role. isInEditable: something inside one.
// isDialog: a window the page opens over itself: what is in it is said apart from the page behind.
struct PageNode { var role = "", subrole = "", name = "", value: String? = nil, href = "", frame: CGRect? = nil, isHidden = false, isEditableRoot = false, isInEditable = false, isDialog = false }
// A call that failed is not an empty answer: what it would have said is lost.
func isLostAnswer(_ status: AXError) -> Bool { status != .success && status != .noValue && status != .attributeUnsupported }
// The first attribute that names an element. nil: none did and one of them failed, so the name is lost.
func pickName(_ answers: [(value: String?, isLost: Bool)]) -> String? {
    if let found = answers.compactMap({ $0.value }).first(where: { !$0.isEmpty }) { return found }
    return answers.contains { $0.isLost } ? nil : ""
}
struct OutOfRoom: Error {}
let maxDocumentCharacters = 200000, maxDocumentNodes = 60000, maxDocumentDepth = 100
let controlKinds: [String: String] = ["AXButton": "button", "AXMenuButton": "button", "AXDisclosureTriangle": "button", "AXCheckBox": "input", "AXRadioButton": "input",
                                      "AXSwitch": "input", "AXSlider": "input", "AXIncrementor": "input", "AXPopUpButton": "select", "AXMenuItem": "menuitem"]
let fieldRoles: Set<String> = ["AXTextField", "AXTextArea", "AXSecureTextField", "AXComboBox"]
func hasLetter(_ value: String) -> Bool { value.unicodeScalars.contains { $0.properties.isAlphabetic } }

struct DocumentWalk<Node> {
    // nil: the element did not answer.
    let read: (Node) -> PageNode?
    // isWhole is false when some child may be missing.
    let children: (Node) -> (nodes: [Node], isWhole: Bool)
    // A frame in screen points -> the box of the reply.
    let box: (CGRect) -> [String: Any]
    let viewport: CGRect
    let deadline: Date
    var lines: [[String: Any]] = [], links: [[String: Any]] = [], fields: [[String: Any]] = []
    var parts = "", seen = 0, size = 0
    var dialogs = 0, inDialog = 0
    var isTruncated = false, hasGap = false

    mutating func endLine(_ kind: String = "text", _ place: [String: Any]? = nil) {
        let line = parts.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        if !line.isEmpty {
            var entry: [String: Any] = ["text": line, "kind": kind]
            if let place { entry["box"] = place }
            if inDialog > 0 { entry["inDialog"] = true }
            lines.append(entry)
            size += line.count
        }
        parts = ""
    }
    mutating func add(_ text: String) {
        for (index, part) in text.split(separator: "\n", omittingEmptySubsequences: false).enumerated() {
            if index > 0 { endLine() }
            parts += part
            // One huge text must not pass the limit.
            if parts.count > maxDocumentCharacters { parts = String(parts.prefix(maxDocumentCharacters)); isTruncated = true }
        }
    }
    mutating func alone(_ text: String, _ kind: String, _ place: [String: Any]? = nil) {
        endLine()
        parts = text
        endLine(kind, place)
    }
    mutating func count() throws {
        seen += 1
        if seen > maxDocumentNodes || size > maxDocumentCharacters || Date() > deadline { throw OutOfRoom() }
    }
    mutating func kids(_ node: Node) -> [(Node, PageNode)] {
        let (nodes, isWhole) = children(node)
        if !isWhole { hasGap = true }
        return nodes.compactMap { child in
            guard let info = read(child) else { hasGap = true; return nil }
            return (child, info)
        }
    }
    // The words an element shows: the name of a link or a button that has none of its own, so never what the person typed.
    // isHeld reads a box's own content instead, only to say whether it is filled.
    mutating func words(_ node: Node, _ depth: Int = 0, isHeld: Bool = false) throws -> String {
        if depth > 8 { return "" }
        var found = ""
        for (child, info) in kids(node) where !info.isHidden {
            try count()
            if !isHeld {
                if info.isEditableRoot { continue }
                // Inside a box whose edge was not seen.
                if info.isInEditable { hasGap = true; continue }
            }
            if info.role == "AXStaticText" { found += info.value ?? info.name }
            else if fieldRoles.contains(info.role) { continue }
            else {
                let inner = try words(child, depth + 1, isHeld: isHeld)
                found += inner.isEmpty ? info.name : inner
            }
        }
        return found
    }
    // Where an element is, only while it shows whole.
    func shownBox(_ frame: CGRect?) -> [String: Any]? {
        guard let frame, frame.width > 0, frame.height > 0, viewport.insetBy(dx: -1, dy: -1).contains(frame) else { return nil }
        return box(frame)
    }
    // Whether something the person can write in is inside. Too deep to know counts as inside.
    mutating func holdsBox(_ node: Node, _ depth: Int = 0) throws -> Bool {
        if depth > 8 { return true }
        if Date() > deadline { throw OutOfRoom() }
        for (child, info) in kids(node) where !info.isHidden {
            if fieldRoles.contains(info.role) || info.isEditableRoot || info.isInEditable { return true }
            if try holdsBox(child, depth + 1) { return true }
        }
        return false
    }
    mutating func walk(_ node: Node, _ info: PageNode, _ depth: Int = 0, inSentence: Bool = false) throws {
        try count()
        if depth > maxDocumentDepth { hasGap = true; return }
        if info.isHidden { return }
        if info.isDialog { endLine(); dialogs += 1; inDialog += 1 }
        defer { if info.isDialog { endLine(); inDialog -= 1 } }
        if fieldRoles.contains(info.role) || info.isEditableRoot {
            let isSecret = info.role == "AXSecureTextField" || info.subrole == "AXSecureTextField"
            var filled: Any = NSNull()
            var label = info.name
            if !isSecret {
                // A box without a text role may hold its words as children: they are looked at, never told.
                var held = info.value
                if info.isEditableRoot && (held ?? "").isEmpty { held = try words(node, isHeld: true) }
                if let held { filled = !held.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
                // A box without a text role may be named with what it holds.
                let oneSpaced = { (value: String) in value.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ") }
                if !fieldRoles.contains(info.role), let held, !oneSpaced(held).isEmpty, oneSpaced(label).contains(oneSpaced(held)) { label = "" }
            }
            var field: [String: Any] = ["label": String(label.prefix(120)), "isFilled": filled]
            // In a window over the page a field is found by its place.
            if inDialog > 0 {
                field["inDialog"] = true
                if let place = shownBox(info.frame) { field["box"] = place }
            }
            fields.append(field)
            alone(label, "field")
            return
        }
        // Inside a box whose edge was not seen: it may be what the person has typed.
        if info.isInEditable { hasGap = true; return }
        var info = info
        // A link or a button around a box is named with what the box holds: it is read part by part instead.
        if !info.name.isEmpty, info.role == "AXLink" || controlKinds[info.role] != nil, try holdsBox(node) {
            if info.role == "AXLink" { links.append(["label": "", "href": info.href]) }
            info.role = "AXGroup"
            info.name = ""
        }
        if info.role == "AXLink" {
            let text = try (info.name.isEmpty ? words(node) : info.name).trimmingCharacters(in: .whitespacesAndNewlines)
            links.append(["label": String(text.prefix(120)), "href": info.href])
            if inSentence { add(text) } else { alone(text, "link") }
            return
        }
        if var kind = controlKinds[info.role] {
            if info.subrole == "AXTabButton" { kind = "tab" }
            var place: [String: Any]? = nil
            if kind == "button" { place = shownBox(info.frame) }
            alone(try info.name.isEmpty ? words(node) : info.name, kind, place)
            return
        }
        if info.role == "AXStaticText" { add(info.value ?? info.name); return }
        let found = kids(node)
        if found.isEmpty { add(info.name); return }
        // Emphasis, code and the like are groups of their own and stay in their sentence.
        let isBlock = !info.subrole.hasSuffix("StyleGroup")
        var sentence = inSentence
        if isBlock {
            endLine()
            // A link among words belongs to their line; beside a date or other links it stands alone.
            sentence = found.contains { $0.1.role == "AXStaticText" && hasLetter($0.1.value ?? $0.1.name) }
        }
        for (child, childInfo) in found { try walk(child, childInfo, depth + 1, inSentence: sentence) }
        if isBlock { endLine() }
    }
    mutating func page(_ root: Node) {
        do {
            let found = kids(root)
            for (child, info) in found { try walk(child, info) }
        } catch { isTruncated = true }
        endLine()
        // A page that shows nothing was not read: the browser may still be building its tree.
        if lines.isEmpty { hasGap = true }
    }
}
// ---------- end of the whole document ----------
// The same walk over the accessibility tree of the front window.
let documentSeconds: TimeInterval = 12
func readDocument() -> [String: Any] {
    func noPage(_ note: String) -> [String: Any] { ["note": note, "hasGap": true] }
    guard accessibilityTrusted() else { return noPage("Allow Accessibility for Noyau Screen Helper to read pages: use screenshots.") }
    guard let app = keyboardApplication(), let window = frontWindowElement(of: app), let shown = frame(window) else { return noPage("No window in front: use screenshots.") }
    let deadline = Date().addingTimeInterval(documentSeconds)
    // The web page that shows, and the tabs of the window itself: nothing inside a page is looked at here.
    var queue: [(AXUIElement, CGRect)] = [(window, shown)], cursor = 0, tabs = 0
    var page: (element: AXUIElement, visible: CGRect, url: String)? = nil
    func address(_ element: AXUIElement) -> String {
        guard let value = attribute(element, kAXURLAttribute) else { return "" }
        return (value as? URL)?.absoluteString ?? (value as? String) ?? ""
    }
    var isSearched = true
    while cursor < queue.count {
        if cursor >= 4000 || Date() >= deadline { isSearched = false; break }
        let (node, around) = queue[cursor]; cursor += 1
        if text(node, kAXRoleAttribute) == "AXWebArea" {
            let visible = (frame(node) ?? .zero).intersection(around).intersection(shown)
            if !visible.isEmpty && visible.width * visible.height > (page.map { $0.visible.width * $0.visible.height } ?? 0) { page = (node, visible, address(node)) }
            continue
        }
        if text(node, kAXSubroleAttribute) == "AXTabButton" { tabs += 1 }
        let box = frame(node).flatMap { $0.isEmpty ? nil : $0 } ?? around
        queue.append(contentsOf: elements(node, kAXChildrenAttribute).map { ($0, box) })
    }
    guard let page, !page.url.isEmpty else { return noPage("The window in front shows no web page that can be read.") }
    var walk = DocumentWalk<AXUIElement>(read: pageNode, children: pageChildren, box: pixelRect, viewport: page.visible, deadline: deadline)
    walk.page(page.element)
    // A page that went elsewhere meanwhile was read in two halves.
    let hasGap = walk.hasGap || address(page.element) != page.url
    return ["title": text(window, kAXTitleAttribute) ?? "", "url": page.url, "lines": walk.lines, "links": walk.links, "fields": walk.fields, "dialogs": walk.dialogs,
            // Unknown with no tab seen: some browsers hide the bar of a single tab.
            "tabs": isSearched && tabs > 0 ? tabs as Any : NSNull(), "isTruncated": walk.isTruncated, "hasGap": hasGap]
}
func stringAnswer(_ element: AXUIElement, _ name: String) -> (value: String?, isLost: Bool) {
    var value: CFTypeRef?
    let status = AXUIElementCopyAttributeValue(element, name as CFString, &value)
    return (value as? String, isLostAnswer(status))
}
// nil: something this element says could not be read, so the page has a gap.
func pageNode(_ element: AXUIElement) -> PageNode? {
    var value: CFTypeRef?
    let status = AXUIElementCopyAttributeValue(element, kAXRoleAttribute as CFString, &value)
    guard status == .success, let role = value as? String else { return nil }
    let subrole = stringAnswer(element, kAXSubroleAttribute)
    // Unknown subrole: it may be a password field.
    if subrole.isLost { return nil }
    var node = PageNode(role: role, subrole: subrole.value ?? "")
    // Browsers name the outermost editable element of a box, on itself and on all it holds.
    for name in ["AXHighestEditableAncestor", "AXEditableAncestor"] {
        var found: CFTypeRef?
        let status = AXUIElementCopyAttributeValue(element, name as CFString, &found)
        if isLostAnswer(status) { return nil }
        guard status == .success, let ancestor = found, CFGetTypeID(ancestor) == AXUIElementGetTypeID() else { continue }
        if CFEqual(ancestor, element) { node.isEditableRoot = true } else { node.isInEditable = true }
        break
    }
    // For a browser that names no ancestor: a group whose value can be written is a box too.
    var settable: DarwinBoolean = false
    if role == "AXGroup", AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable) == .success, settable.boolValue { node.isEditableRoot = true }
    node.isHidden = (attribute(element, "AXHidden") as? Bool) == true
    let isSecret = role == "AXSecureTextField" || node.subrole == "AXSecureTextField"
    // A password is not even asked for.
    if !isSecret, role == "AXStaticText" || fieldRoles.contains(role) || node.isEditableRoot {
        let held = stringAnswer(element, kAXValueAttribute)
        if role == "AXStaticText" && held.isLost { return nil }
        node.value = held.value
    }
    if role != "AXStaticText" || node.value == nil {
        let named = pickName([kAXTitleAttribute, kAXDescriptionAttribute, kAXPlaceholderValueAttribute].map { stringAnswer(element, $0) })
        // A lost author or "Reply" moves the end of a comment.
        if named == nil && (role == "AXLink" || controlKinds[role] != nil) { return nil }
        node.name = named ?? ""
    }
    if role == "AXLink" {
        var address: CFTypeRef?
        if isLostAnswer(AXUIElementCopyAttributeValue(element, kAXURLAttribute as CFString, &address)) { return nil }
        if let url = address as? URL, webAddress(url.absoluteString) != nil { node.href = url.absoluteString }
    }
    node.isDialog = node.subrole == "AXApplicationDialog" || node.subrole == "AXApplicationAlertDialog"
    if controlKinds[role] == "button" || fieldRoles.contains(role) || node.isEditableRoot { node.frame = frame(element) }
    return node
}
func pageChildren(_ element: AXUIElement) -> (nodes: [AXUIElement], isWhole: Bool) {
    var value: CFTypeRef?
    let status = AXUIElementCopyAttributeValue(element, kAXChildrenAttribute as CFString, &value)
    if status == .noValue || status == .attributeUnsupported { return ([], true) }
    guard status == .success, let list = value as? [AXUIElement] else { return ([], false) }
    return (list, true)
}

// Only for a window that Noyau opened itself (the server knows which). false: it is gone.
func closeWindow(id: Int) throws -> Bool {
    guard let owner = windowOwner(id) else { return false }
    // Exactly this place and size, and one window alone there: never another window in its stead.
    let same = elements(AXUIElementCreateApplication(owner.pid), kAXWindowsAttribute).filter { candidate in
        guard let box = frame(candidate) else { return false }
        return abs(box.minX - owner.bounds.minX) < 3 && abs(box.minY - owner.bounds.minY) < 3 && abs(box.width - owner.bounds.width) < 3 && abs(box.height - owner.bounds.height) < 3
    }
    guard same.count == 1, let button = attribute(same[0], kAXCloseButtonAttribute), AXUIElementPerformAction(button as! AXUIElement, kAXPressAction as CFString) == .success else {
        throw Failure(message: "The window could not be told apart or closed: nothing was done.", code: "unreadable")
    }
    return true
}

// ---------- windows ----------
// The system's own bars and agents: never a window the agent could be working in.
let systemAgents: Set<String> = ["com.apple.dock", "com.apple.controlcenter", "com.apple.notificationcenterui", "com.apple.systemuiserver", "com.apple.WindowManager", "com.apple.loginwindow"]

func windows() throws -> [[String: Any]] {
    guard let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { throw Failure(message: "The window list could not be read.", code: "unreadable") }
    // The system can name nobody for a moment (an application switch): wait a little, then list without an active window.
    var frontOrNil = keyboardApplication()
    for _ in 0..<5 where frontOrNil == nil { Thread.sleep(forTimeInterval: 0.1); frontOrNil = keyboardApplication() }
    let frontPid = frontOrNil?.processIdentifier ?? -1
    var activeTaken = false
    var found: [[String: Any]] = []
    for window in info {
        // Every layer from the normal one up (a quick-access panel can sit at 25 or 101); the wallpaper is below 0. Invisible windows (alpha 0) let clicks through, so they do not count.
        guard let layer = window[kCGWindowLayer as String] as? Int, layer >= 0, let id = window[kCGWindowNumber as String] as? Int,
              let boundsDict = window[kCGWindowBounds as String] as? NSDictionary, let bounds = CGRect(dictionaryRepresentation: boundsDict),
              bounds.width > 40, bounds.height > 20 else { continue }
        let alpha = window[kCGWindowAlpha as String] as? Double ?? 1
        if alpha <= 0 { continue }
        let pid = window[kCGWindowOwnerPID as String] as? Int32
        let owner = window[kCGWindowOwnerName as String] as? String ?? ""
        // The owner's name is translated; the bundle id never is.
        let bundle = pid.flatMap { NSRunningApplication(processIdentifier: $0)?.bundleIdentifier } ?? ""
        // The helper's own window is the banner: not something the agent works on.
        if owner == "Window Server" || owner == "Dock" || systemAgents.contains(bundle) || pid == getpid() { continue }
        if layer != 0 {
            guard let policy = pid.flatMap({ NSRunningApplication(processIdentifier: $0)?.activationPolicy }), policy == .regular || policy == .accessory else { continue }
        }
        let title = window[kCGWindowName as String] as? String ?? ""
        let isActive = !activeTaken && pid == frontPid
        if isActive { activeTaken = true }
        // The owner's name is translated into the display language; the bundle id never is.
        let appId = bundle
        var entry: [String: Any] = ["id": id, "title": title.isEmpty ? owner : title, "app": owner, "appId": appId, "isActive": isActive, "layer": layer, "alpha": alpha]
        entry.merge(pixelRect(bounds)) { $1 }
        found.append(entry)
    }
    if !activeTaken, let front = frontOrNil {
        // The front app shows no ordinary window (a floating panel, a menu bar app): still report it as active, so the deny rules see it.
        let appId = front.bundleIdentifier ?? ""
        let name = front.localizedName ?? appId
        var entry: [String: Any] = ["id": 0, "title": name, "app": name, "appId": appId, "isActive": true, "x": 0, "y": 0, "width": 0, "height": 0]
        if let top = info.first(where: { ($0[kCGWindowOwnerPID as String] as? Int32) == frontPid && $0[kCGWindowBounds as String] != nil }),
           let id = top[kCGWindowNumber as String] as? Int, let boundsDict = top[kCGWindowBounds as String] as? NSDictionary, let bounds = CGRect(dictionaryRepresentation: boundsDict) {
            entry["id"] = id
            if let title = top[kCGWindowName as String] as? String, !title.isEmpty { entry["title"] = title }
            entry.merge(pixelRect(bounds)) { $1 }
        }
        found.insert(entry, at: 0)
    }
    return found + windowsAway(listed: Set(found.compactMap { $0["id"] as? Int }))
}

// Minimized windows and those of a hidden application (isMinimized: not on the screen), then titled windows of other desktops.
// Public API gives no number for an accessibility window: the helper numbers them itself, the same as long as it lives.
var awayWindows: [Int: (pid: Int32, element: AXUIElement)] = [:]
var nextAwayId = 1_000_000_000
func awayId(_ pid: Int32, _ element: AXUIElement) -> Int {
    if let known = awayWindows.first(where: { CFEqual($0.value.element, element) }) { return known.key }
    nextAwayId += 1
    awayWindows[nextAwayId] = (pid, element)
    return nextAwayId
}
func windowsAway(listed: Set<Int>) -> [[String: Any]] {
    var found: [[String: Any]] = []
    var coveredTitles: Set<String> = []
    let apps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
    let trusted = accessibilityTrusted()
    let deadline = Date().addingTimeInterval(2)
    for app in apps where trusted && Date() < deadline {
        let element = appElement(app)
        AXUIElementSetMessagingTimeout(element, 0.3)
        for window in (attribute(element, kAXWindowsAttribute) as? [AXUIElement]) ?? [] {
            let title = text(window, kAXTitleAttribute) ?? ""
            coveredTitles.insert("\(app.processIdentifier) \(title)")
            if !app.isHidden && (attribute(window, kAXMinimizedAttribute) as? Bool) != true { continue }
            let name = app.localizedName ?? ""
            found.append(["id": awayId(app.processIdentifier, window), "title": title.isEmpty ? name : title, "app": name, "appId": app.bundleIdentifier ?? "",
                          "isActive": false, "isMinimized": true, "x": 0, "y": 0, "width": 0, "height": 0])
        }
    }
    // Other desktops: accessibility does not list them. A titled, ordinary window of a normal application that is nowhere else
    // (titles need Screen Recording).
    let regular = Dictionary(apps.map { ($0.processIdentifier, $0) }, uniquingKeysWith: { first, _ in first })
    for window in (CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? [] {
        guard (window[kCGWindowLayer as String] as? Int) == 0, (window[kCGWindowIsOnscreen as String] as? Bool) != true,
              let id = window[kCGWindowNumber as String] as? Int, !listed.contains(id),
              let pid = window[kCGWindowOwnerPID as String] as? Int32, let app = regular[pid], !app.isHidden,
              let title = window[kCGWindowName as String] as? String, !title.isEmpty, !coveredTitles.contains("\(pid) \(title)"),
              let boundsDict = window[kCGWindowBounds as String] as? NSDictionary, let bounds = CGRect(dictionaryRepresentation: boundsDict),
              bounds.width >= 200, bounds.height >= 100 else { continue }
        found.append(["id": id, "title": title, "app": app.localizedName ?? "", "appId": app.bundleIdentifier ?? "",
                      "isActive": false, "isMinimized": true, "isElsewhere": true, "x": 0, "y": 0, "width": 0, "height": 0])
    }
    return found
}

// The window the system itself would give a click: the accessibility hit test follows the real event routing, so a see-through or click-through window on top is not named.
func windowAtAccessibility(x: Double, y: Double) throws -> Any {
    guard accessibilityTrusted() else { throw Failure(message: "Accessibility is not allowed, so the window under the pointer cannot be read.", code: "permission-accessibility") }
    var element: AXUIElement?
    let status = AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(pointX(x)), Float(pointY(y)), &element)
    if status == .noValue { return NSNull() }
    guard status == .success, let hit = element else { throw Failure(message: "The window under the pointer could not be read (accessibility error \(status.rawValue)).", code: "unreadable") }
    var pid: pid_t = 0
    AXUIElementGetPid(hit, &pid)
    let point = CGPoint(x: pointX(x), y: pointY(y))
    guard let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] else { throw Failure(message: "The window list could not be read.", code: "unreadable") }
    // The topmost window of that process that contains the point.
    for window in info where (window[kCGWindowOwnerPID as String] as? Int32) == pid && (window[kCGWindowLayer as String] as? Int ?? -1) >= 0 {
        guard let boundsDict = window[kCGWindowBounds as String] as? NSDictionary, let bounds = CGRect(dictionaryRepresentation: boundsDict), bounds.contains(point), let id = window[kCGWindowNumber as String] as? Int else { continue }
        let app = NSRunningApplication(processIdentifier: pid)
        let owner = window[kCGWindowOwnerName as String] as? String ?? ""
        let title = window[kCGWindowName as String] as? String ?? ""
        return ["id": id, "title": title.isEmpty ? owner : title, "app": owner, "appId": app?.bundleIdentifier ?? ""]
    }
    throw Failure(message: "The element under the pointer belongs to no listed window.", code: "unreadable")
}

// AppKit's own answer: the frontmost window a mouse-down at the point would hit, of any application, skipping click-through ones. Cocoa counts y from the bottom of the primary screen.
@MainActor func windowAt(x: Double, y: Double) throws -> Any {
    let primaryHeight = Double(CGDisplayBounds(CGMainDisplayID()).height)
    let number = NSWindow.windowNumber(at: NSPoint(x: Double(pointX(x)), y: primaryHeight - Double(pointY(y))), belowWindowWithWindowNumber: 0)
    if number == 0 { return NSNull() }
    guard let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] else { throw Failure(message: "The window list could not be read.", code: "unreadable") }
    guard let window = info.first(where: { ($0[kCGWindowNumber as String] as? Int) == number }) else { throw Failure(message: "The window under the pointer is not in the window list.", code: "unreadable") }
    let pid = window[kCGWindowOwnerPID as String] as? Int32
    let owner = window[kCGWindowOwnerName as String] as? String ?? ""
    let title = window[kCGWindowName as String] as? String ?? ""
    return ["id": number, "title": title.isEmpty ? owner : title, "app": owner, "appId": pid.flatMap { NSRunningApplication(processIdentifier: $0)?.bundleIdentifier } ?? ""]
}

func onScreenWindow(_ id: Int) -> [String: Any]? {
    ((CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]) ?? []).first { ($0[kCGWindowNumber as String] as? Int) == id }
}
// A minimized window, or one of a hidden application.
func restoreWindow(pid: Int32, element: AXUIElement) -> Bool {
    guard let app = NSRunningApplication(processIdentifier: pid) else { return false }
    app.unhide()
    AXUIElementSetAttributeValue(element, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
    app.activate()
    AXUIElementPerformAction(element, kAXRaiseAction as CFString)
    AXUIElementSetAttributeValue(appElement(app), kAXFocusedWindowAttribute as CFString, element)
    return (attribute(element, kAXMinimizedAttribute) as? Bool) != true
}
// A window of another desktop: activating its application goes there, unless the person turned that off in System Settings.
func reachWindow(id: Int) {
    let all = (CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]]) ?? []
    guard let window = all.first(where: { ($0[kCGWindowNumber as String] as? Int) == id }), let pid = window[kCGWindowOwnerPID as String] as? Int32,
          let app = NSRunningApplication(processIdentifier: pid) else { return }
    app.activate()
    for _ in 0..<15 where onScreenWindow(id) == nil { Thread.sleep(forTimeInterval: 0.1) }
}

func focusWindow(id: Int) -> Bool {
    if let away = awayWindows[id] { return restoreWindow(pid: away.pid, element: away.element) }
    if onScreenWindow(id) == nil { reachWindow(id: id) }
    let info = (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]) ?? []
    guard let window = info.first(where: { ($0[kCGWindowNumber as String] as? Int) == id }), let pid = window[kCGWindowOwnerPID as String] as? Int32,
          let app = NSRunningApplication(processIdentifier: pid) else { return false }
    app.activate()
    // Raise this very window among the application's own (title and place identify it).
    if accessibilityTrusted(), let boundsDict = window[kCGWindowBounds as String] as? NSDictionary, let bounds = CGRect(dictionaryRepresentation: boundsDict) {
        for candidate in (attribute(appElement(app), kAXWindowsAttribute) as? [AXUIElement]) ?? [] {
            if let box = frame(candidate), abs(box.minX - bounds.minX) < 3, abs(box.minY - bounds.minY) < 3, abs(box.width - bounds.width) < 3 {
                AXUIElementPerformAction(candidate, kAXRaiseAction as CFString)
                AXUIElementSetAttributeValue(appElement(app), kAXFocusedWindowAttribute as CFString, candidate)
                break
            }
        }
    }
    return true
}

// ---------- the system's own surfaces ----------
// A window on screen big enough to be a dialog, of one of these system programs.
func hasSystemDialog(owners: Set<String>, bundles: Set<String>) throws -> Bool {
    guard let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] else { throw Failure(message: "The window list could not be read.", code: "unreadable") }
    return info.contains { window in
        guard (window[kCGWindowLayer as String] as? Int ?? -1) >= 0, (window[kCGWindowAlpha as String] as? Double ?? 1) > 0,
              let boundsDict = window[kCGWindowBounds as String] as? NSDictionary, let bounds = CGRect(dictionaryRepresentation: boundsDict),
              bounds.width > 100, bounds.height > 80 else { return false }
        if owners.contains(window[kCGWindowOwnerName as String] as? String ?? "") { return true }
        guard let pid = window[kCGWindowOwnerPID as String] as? Int32, let bundle = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier else { return false }
        return bundles.contains(bundle)
    }
}
// Shut down, restart and log out are offered by the dialog of loginwindow and by the Apple menu, the first of the menu bar
// whatever the language.
func powerChoice() throws -> Bool {
    if try hasSystemDialog(owners: ["loginwindow"], bundles: ["com.apple.loginwindow"]) { return true }
    guard accessibilityTrusted() else { throw Failure(message: "Accessibility is not allowed, so the Apple menu cannot be read.", code: "permission-accessibility") }
    guard let app = frontApplication() else { throw Failure(message: "No front application could be found to read the Apple menu.", code: "unreadable") }
    var bar: CFTypeRef?
    let status = AXUIElementCopyAttributeValue(appElement(app), "AXMenuBar" as CFString, &bar)
    if status == .noValue || status == .attributeUnsupported { return false }
    guard status == .success, let menuBar = bar, let apple = elements(menuBar as! AXUIElement, kAXChildrenAttribute).first else { throw Failure(message: "The menu bar could not be read (accessibility error \(status.rawValue)).", code: "unreadable") }
    return (attribute(apple, "AXSelected") as? Bool) == true
}
// The password and Touch ID sheets of the system (keychain, administrator).
func isPasswordAsked() throws -> Bool {
    try hasSystemDialog(owners: ["SecurityAgent", "coreautha"], bundles: ["com.apple.SecurityAgent", "com.apple.LocalAuthentication.UIAgent"])
}

// ---------- System Settings: which pane is shown, in every language ----------
let settingsBundle = "com.apple.systempreferences"
func windowOwner(_ id: Int) -> (pid: Int32, bounds: CGRect)? {
    let info = (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]) ?? []
    guard let window = info.first(where: { ($0[kCGWindowNumber as String] as? Int) == id }), let pid = window[kCGWindowOwnerPID as String] as? Int32,
          let boundsDict = window[kCGWindowBounds as String] as? NSDictionary, let bounds = CGRect(dictionaryRepresentation: boundsDict) else { return nil }
    return (pid, bounds)
}
func axWindow(pid: Int32, bounds: CGRect) -> AXUIElement? {
    let app = AXUIElementCreateApplication(pid)
    for candidate in (attribute(app, kAXWindowsAttribute) as? [AXUIElement]) ?? [] {
        if let box = frame(candidate), abs(box.minX - bounds.minX) < 3, abs(box.minY - bounds.minY) < 3 { return candidate }
    }
    return (attribute(app, kAXWindowsAttribute) as? [AXUIElement])?.first
}
// Every element of the window with an AXIdentifier: [role, identifier, selected], to learn which ids this macOS exposes.
func identifiers(of window: AXUIElement) -> [[String: Any]] {
    var queue: [AXUIElement] = [window]; var cursor = 0; var found: [[String: Any]] = []
    let deadline = Date().addingTimeInterval(4)
    while cursor < queue.count && cursor < 6000 && Date() < deadline {
        let node = queue[cursor]; cursor += 1
        if let identifier = text(node, "AXIdentifier"), !identifier.isEmpty {
            found.append(["role": text(node, kAXRoleAttribute) ?? "", "id": identifier, "selected": (attribute(node, "AXSelected") as? Bool) == true, "title": text(node, kAXTitleAttribute) ?? ""])
        }
        if let children = attribute(node, kAXChildrenAttribute) as? [AXUIElement] { queue.append(contentsOf: children) }
    }
    return found
}
// -> ["isSettings": false] | ["isSettings": true, "panel": id or nil]
func settingsPanel(window id: Int) -> [String: Any] {
    guard let owner = windowOwner(id), NSRunningApplication(processIdentifier: owner.pid)?.bundleIdentifier == settingsBundle else { return ["isSettings": false] }
    guard accessibilityTrusted(), let window = axWindow(pid: owner.pid, bounds: owner.bounds) else { return ["isSettings": true] }
    let all = identifiers(of: window)
    // The selected sidebar row carries the pane's own id (com.apple.<Pane>-Settings.extension).
    // Any other id of a pane may be that of a neighbour in the sidebar: none selected means unknown, and the card is asked.
    let pick = all.first { ($0["selected"] as? Bool) == true && ($0["id"] as? String ?? "").hasPrefix("com.apple.") }
    if let pick { return ["isSettings": true, "panel": pick["id"] as Any] }
    return ["isSettings": true]
}

// The text of the focused editable field (the core reads it back after typing).
func fieldValue() -> Any {
    guard accessibilityTrusted(), let app = keyboardApplication(), let focused = attribute(AXUIElementCreateApplication(app.processIdentifier), kAXFocusedUIElementAttribute) else { return NSNull() }
    if let value = text(focused as! AXUIElement, kAXValueAttribute) { return value }
    return NSNull()
}

// ---------- the focused field ----------
// What the focused place takes: "password", "line" (one line), "number", "search", "list", "area" (several lines, an editor) or "other".
func fieldKind(_ role: String, _ subrole: String, isEditableBox: () -> Bool) -> String {
    if role == "AXSecureTextField" || subrole == "AXSecureTextField" { return "password" }
    if subrole == "AXSearchField" { return "search" }
    switch role {
    case "AXTextField": return "line"
    case "AXIncrementor": return "number"
    case "AXComboBox": return "list"
    case "AXTextArea": return "area"
    default: return isEditableBox() ? "area" : "other"
    }
}
// Scheme, host and port only: the address of a frame often carries a key. Another kind of document (about:, data:) gives its scheme alone.
func siteOf(_ url: URL) -> String? {
    guard let scheme = url.scheme?.lowercased(), !scheme.isEmpty else { return nil }
    guard scheme == "http" || scheme == "https" else { return scheme + ":" }
    guard let host = url.host?.lowercased(), !host.isEmpty else { return nil }
    return scheme + "://" + (host.contains(":") && !host.hasPrefix("[") ? "[\(host)]" : host) + (url.port.map { ":\($0)" } ?? "")
}
struct FieldStep<Node> { var role: String, site: String? = nil, parent: Node? = nil }
let maxFieldSteps = 400
// The sites of the documents around a field, the closest first: more than one when it sits in a frame, none outside a page.
// nil: something on the way up to the window could not be read, so another site's frame may be there.
func sitesAround<Node>(_ field: Node, read: (Node) -> FieldStep<Node>?) -> [String]? {
    var sites: [String] = [], node = field
    for _ in 0..<maxFieldSteps {
        guard let step = read(node) else { return nil }
        if step.role == "AXWindow" { return sites }
        if step.role == "AXWebArea" {
            guard let site = step.site else { return nil }
            sites.append(site)
        }
        guard let parent = step.parent else { return nil }
        node = parent
    }
    return nil
}
// ---------- end of the focused field ----------
// nil: this element did not say what it is, where it comes from or what holds it.
func fieldStep(_ element: AXUIElement) -> FieldStep<AXUIElement>? {
    guard let role = stringAnswer(element, kAXRoleAttribute).value else { return nil }
    var step = FieldStep<AXUIElement>(role: role)
    if role == "AXWindow" { return step }
    if role == "AXWebArea" {
        guard let address = attribute(element, kAXURLAttribute) else { return nil }
        step.site = ((address as? URL) ?? (address as? String).flatMap { URL(string: $0) }).flatMap(siteOf)
    }
    guard let parent = attribute(element, kAXParentAttribute), CFGetTypeID(parent) == AXUIElementGetTypeID() else { return nil }
    step.parent = (parent as! AXUIElement)
    return step
}
// Never what the field holds. null: nothing is focused. Unknown is an error, as for isPasswordFocused.
func focusedField() throws -> Any {
    guard accessibilityTrusted() else { throw Failure(message: "Accessibility is not allowed, so the focused field cannot be checked.", code: "permission-accessibility") }
    guard let app = keyboardApplication() else { throw Failure(message: "No front application could be found to check the focused field.", code: "unreadable") }
    var value: CFTypeRef?
    let status = AXUIElementCopyAttributeValue(appElement(app), kAXFocusedUIElementAttribute as CFString, &value)
    if status == .noValue || status == .attributeUnsupported { return NSNull() }
    guard status == .success, let focused = value else { throw Failure(message: "The focused field could not be read (accessibility error \(status.rawValue)).", code: "unreadable") }
    let element = focused as! AXUIElement
    // An unknown subrole may hide a password or a search field.
    let role = stringAnswer(element, kAXRoleAttribute), subrole = stringAnswer(element, kAXSubroleAttribute)
    guard let name = role.value, !subrole.isLost else { throw Failure(message: "The role of the focused field could not be read.", code: "unreadable") }
    guard let sites = sitesAround(element, read: fieldStep) else { throw Failure(message: "The page around the focused field could not be read.", code: "unreadable") }
    return ["kind": fieldKind(name, subrole.value ?? "", isEditableBox: { isEditableBox(element) }), "sites": sites] as [String: Any]
}

// Clipboard round trip: put the text there, Command+V, give the person's clipboard back.
func paste(_ value: String) throws {
    let board = NSPasteboard.general
    let saved = board.pasteboardItems?.map { item -> [(NSPasteboard.PasteboardType, Data)] in item.types.compactMap { type in item.data(forType: type).map { (type, $0) } } } ?? []
    board.clearContents()
    board.setString(value, forType: .string)
    try press("Meta+v")
    Thread.sleep(forTimeInterval: 0.25)
    board.clearContents()
    for item in saved {
        let restored = NSPasteboardItem()
        for (type, data) in item { restored.setData(data, forType: type) }
        board.writeObjects([restored])
    }
}

// Slot measurement: who the system says has the focus, against the front application and the window layers (non-activating panels such as Spotlight).
func focusProbe() -> [String: Any] {
    func describe(_ pid: pid_t) -> [String: Any] { ["pid": Int(pid), "appId": NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? "", "name": NSRunningApplication(processIdentifier: pid)?.localizedName ?? ""] }
    var report: [String: Any] = [:]
    if let front = frontApplication() { report["frontmost"] = describe(front.processIdentifier) }
    let system = AXUIElementCreateSystemWide()
    var focusedApp: CFTypeRef?
    let appStatus = AXUIElementCopyAttributeValue(system, kAXFocusedApplicationAttribute as CFString, &focusedApp)
    report["focusedApplicationStatus"] = Int(appStatus.rawValue)
    if appStatus == .success, let element = focusedApp {
        var pid: pid_t = 0
        AXUIElementGetPid(element as! AXUIElement, &pid)
        report["focusedApplication"] = describe(pid)
    }
    var focusedElement: CFTypeRef?
    let elementStatus = AXUIElementCopyAttributeValue(system, kAXFocusedUIElementAttribute as CFString, &focusedElement)
    report["focusedElementStatus"] = Int(elementStatus.rawValue)
    if elementStatus == .success, let element = focusedElement {
        var pid: pid_t = 0
        AXUIElementGetPid(element as! AXUIElement, &pid)
        report["focusedElement"] = describe(pid).merging(["role": text(element as! AXUIElement, kAXRoleAttribute) ?? "", "subrole": text(element as! AXUIElement, kAXSubroleAttribute) ?? ""]) { $1 }
    }
    let info = (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]) ?? []
    // Slot log of the windows the driver keeps: no titles, to see whether an invisible one covers the screen.
    report["kept"] = ((try? windows()) ?? []).map { ["appId": $0["appId"] ?? "", "layer": $0["layer"] ?? -1, "alpha": $0["alpha"] ?? 1, "width": $0["width"] ?? 0, "height": $0["height"] ?? 0] }
    if let front = frontApplication() {
        // Open-list signs for the browser: the focused field's AXExpanded and the browser's windows above layer 0.
        var expanded: Any = NSNull()
        if let focused = attribute(appElement(front), kAXFocusedUIElementAttribute) { expanded = (attribute(focused as! AXUIElement, "AXExpanded") as? Bool) as Any? ?? NSNull() }
        report["openList"] = ["browser": isBrowser(front), "focusedExpanded": expanded,
                              "popupWindows": browserPopupWindows(front).map { ["layer": $0[kCGWindowLayer as String] as? Int ?? 0, "bounds": ($0[kCGWindowBounds as String] as? NSDictionary) as Any] }]
    }
    report["windows"] = info.prefix(15).map { window -> [String: Any] in
        ["owner": window[kCGWindowOwnerName as String] as? String ?? "", "pid": window[kCGWindowOwnerPID as String] as? Int ?? 0, "layer": window[kCGWindowLayer as String] as? Int ?? 0, "title": window[kCGWindowName as String] as? String ?? ""]
    }
    return report
}

func isLocked() throws -> Bool {
    guard let session = CGSessionCopyCurrentDictionary() as? [String: Any] else { throw Failure(message: "The session state could not be read.", code: "unreadable") }
    return (session["CGSSessionScreenIsLocked"] as? Bool) == true || (session["kCGSSessionOnConsoleKey"] as? Bool) == false
}

// ---------- the person's own input ----------
var tapCreated = false
var watchTap: CFMachPort?
// The last input seen to be the person's; before the watcher saw one, what the system counts.
var lastPersonInput: Date?
func reportInput(_ kind: String) { emit(["event": "input", "kind": kind]) }
func personInput(_ kind: String) { lastPersonInput = Date(); reportInput(kind) }
func systemIdleSeconds() -> TimeInterval {
    [CGEventType.keyDown, .leftMouseDown, .rightMouseDown, .otherMouseDown, .mouseMoved, .scrollWheel].map { CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: $0) }.min()!
}
// Milliseconds since the person last touched this computer: what this helper posted itself does not count.
func personIdle() -> Int {
    if lastPersonInput == nil { lastPersonInput = Date(timeIntervalSinceNow: -systemIdleSeconds()) }
    let seconds = isWatching ? Date().timeIntervalSince(lastPersonInput!) : systemIdleSeconds()
    return Int(max(0, seconds) * 1000)
}

func startWatching() {
    let types: [CGEventType] = [.keyDown, .leftMouseDown, .rightMouseDown, .otherMouseDown, .mouseMoved, .leftMouseDragged, .rightMouseDragged, .scrollWheel]
    let mask = types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }
    let callback: CGEventTapCallBack = { _, type, event, _ in
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            // macOS switches off a slow tap: turn it back on, and if that fails keep watching by polling instead of going deaf.
            if let tap = watchTap { CGEvent.tapEnable(tap: tap, enable: true) }
            if let tap = watchTap, CGEvent.tapIsEnabled(tap: tap) { return Unmanaged.passUnretained(event) }
            tapCreated = false
            emit(["event": "watchLost"])
            startPolling()
            return Unmanaged.passUnretained(event)
        }
        if event.getIntegerValueField(.eventSourceUserData) == marker { return Unmanaged.passUnretained(event) }
        switch type {
        case .keyDown:
            if event.getIntegerValueField(.keyboardEventKeycode) == 53, event.flags.contains(.maskControl), event.flags.contains(.maskAlternate) { personInput("stop") }
            personInput("key")
        case .mouseMoved, .leftMouseDragged, .rightMouseDragged: personInput("motion")
        default: personInput("button")
        }
        return Unmanaged.passUnretained(event)
    }
    // Without Input Monitoring macOS creates the tap and then delivers nothing to it, the stop chord included: poll instead.
    if CGPreflightListenEventAccess(), let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly, eventsOfInterest: mask, callback: callback, userInfo: nil) {
        let loop = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
        CFRunLoopAddSource(CFRunLoopGetMain(), loop, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)
        watchTap = tap
        tapCreated = true
        return
    }
    startPolling()
}

var polling = false
// No permission is needed for any of this: the time of the last event of each kind, the keys held and the pointer.
let watchedKinds: [(CGEventType, String)] = [(.keyDown, "key"), (.leftMouseDown, "button"), (.rightMouseDown, "button"), (.otherMouseDown, "button"), (.scrollWheel, "button")]
// An event this close to one of ours is taken for ours.
let ownPostMargin = 0.15
func startPolling() {
    if polling { return }
    polling = true
    var expected = pointerPoints()
    var seen: [CGEventType: Date] = [:]
    for (type, _) in watchedKinds { seen[type] = Date() }
    Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { _ in
        let flags = CGEventSource.flagsState(.combinedSessionState)
        if CGEventSource.keyState(.combinedSessionState, key: 53), flags.contains(.maskControl), flags.contains(.maskAlternate), !heldKeys.contains(58) { personInput("stop") }
        for (type, kind) in watchedKinds {
            let at = Date(timeIntervalSinceNow: -CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: type))
            if at.timeIntervalSince(seen[type]!) < 0.02 { continue }
            seen[type] = at
            if let own = ownPosts[type], abs(at.timeIntervalSince(own)) < ownPostMargin { continue }
            personInput(kind)
        }
        let now = pointerPoints()
        // Our own target is in fractions of points and the pointer is not: a pixel or two of difference is still our move.
        if hypot(now.x - expected.x, now.y - expected.y) > 2 && hypot(now.x - lastPoint.x, now.y - lastPoint.y) > 2 { personInput("motion") }
        expected = now
    }
}

// ---------- the banner on the screen ----------
// Says, on the screen itself, that an agent controls this computer and how to stop it: the words of drivers/banner.py, in the
// language of the person's system. Click-through, takes no focus, in no window list given to the agent; it goes with the
// helper, or with the server's connection.
let bannerTexts: [String: (title: String, someone: String, hint: String, waiting: String)] = [
    "en": ("%@ is controlling this computer", "An agent", "Ctrl+Option+Esc to stop", "%@ is waiting for you"),
    "fr": ("%@ contrôle cet ordinateur", "Un agent", "Ctrl+Option+Échap pour arrêter", "%@ t'attend"),
    "es": ("%@ está controlando este equipo", "Un agente", "Ctrl+Option+Esc para detenerlo", "%@ te está esperando"),
    "de": ("%@ steuert diesen Computer", "Ein Agent", "Ctrl+Option+Esc zum Stoppen", "%@ wartet auf Sie"),
]
var bannerPanel: NSPanel?
@MainActor func hideBanner() {
    bannerPanel?.orderOut(nil)
    bannerPanel = nil
}
@MainActor func showBanner(_ name: String, waiting: Bool) {
    hideBanner()
    guard let screen = NSScreen.screens.first else { return }
    let texts = bannerTexts[String((Locale.preferredLanguages.first ?? "en").prefix(2))] ?? bannerTexts["en"]!
    func label(_ value: String, _ color: NSColor) -> NSTextField {
        let field = NSTextField(labelWithString: value)
        field.font = .systemFont(ofSize: 13)
        field.textColor = color
        return field
    }
    let row = NSStackView(views: [label("●", .systemRed), label(String(format: waiting ? texts.waiting : texts.title, name.isEmpty ? texts.someone : String(name.prefix(60))), .white),
                                  label(texts.hint, NSColor(white: 0.8, alpha: 1))])
    row.spacing = 10
    row.edgeInsets = NSEdgeInsets(top: 7, left: 14, bottom: 7, right: 14)
    let size = row.fittingSize
    // Under the menu bar of the main screen, so that no menu is hidden.
    let visible = screen.visibleFrame
    let panel = NSPanel(contentRect: NSRect(x: visible.midX - size.width / 2, y: visible.maxY - size.height - 4, width: size.width, height: size.height),
                        styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.ignoresMouseEvents = true
    // A banner that would take clicks is worse than none.
    guard panel.ignoresMouseEvents else { return }
    panel.level = .statusBar
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
    panel.hidesOnDeactivate = false
    panel.isReleasedWhenClosed = false
    panel.isOpaque = false
    panel.backgroundColor = .clear
    row.wantsLayer = true
    row.layer?.backgroundColor = NSColor(red: 0.12, green: 0.12, blue: 0.14, alpha: 1).cgColor
    row.layer?.cornerRadius = size.height / 2
    panel.contentView = row
    panel.orderFrontRegardless()
    bannerPanel = panel
}

// ---------- notifications ----------
// A system notification under the helper's own name: what waits for the person is seen whatever window is in front. A click
// opens the Noyau page and does nothing else: nothing is sent back and nothing is approved by it.
func webAddress(_ value: String) -> URL? {
    guard value.utf8.count <= 2000, let url = URL(string: value), let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https", url.host?.isEmpty == false else { return nil }
    return url
}
// Only an application bundle has a notification center: asking for it elsewhere stops the program.
func notificationCenter() -> UNUserNotificationCenter? { Bundle.main.bundleIdentifier == nil ? nil : .current() }
final class NotificationClicks: NSObject, UNUserNotificationCenterDelegate {
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        if response.actionIdentifier == UNNotificationDefaultActionIdentifier, let url = webAddress(response.notification.request.content.userInfo["url"] as? String ?? "") { NSWorkspace.shared.open(url) }
        done()
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([.banner, .list, .sound])
    }
}
let notificationClicks = NotificationClicks()
func notificationState() async -> String {
    guard let center = notificationCenter() else { return "failed" }
    switch await center.notificationSettings().authorizationStatus {
    case .authorized, .provisional: return "authorized"
    case .denied: return "denied"
    default: return "notDetermined"
    }
}
// Opens the system's question: only from requestPermissions, never because something is to be said.
func askNotifications() async {
    guard let center = notificationCenter(), await notificationState() == "notDetermined" else { return }
    // Not waited for: the person answers when they see it.
    center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
}
func notify(_ request: [String: Any]) async -> [String: Any] {
    let state = await notificationState()
    guard let center = notificationCenter(), state == "authorized" else { return ["ok": false, "reason": state == "authorized" ? "failed" : state] }
    let content = UNMutableNotificationContent()
    content.title = String((request["title"] as? String ?? "Noyau").prefix(120))
    content.body = String((request["body"] as? String ?? "").prefix(400))
    if request["sound"] as? Bool != false { content.sound = .default }
    content.interruptionLevel = .timeSensitive
    if let url = webAddress(request["url"] as? String ?? "") { content.userInfo = ["url": url.absoluteString] }
    // "id" is the request's own number: the notification's name is "key".
    let id = String((request["key"] as? String ?? "noyau").prefix(200))
    do { try await center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil)) } catch { return ["ok": false, "reason": "failed"] }
    return ["ok": true]
}
func dismissNotification(_ id: String) {
    notificationCenter()?.removePendingNotificationRequests(withIdentifiers: [id])
    notificationCenter()?.removeDeliveredNotifications(withIdentifiers: [id])
}

// ---------- requests ----------
func number(_ request: [String: Any], _ key: String) -> Double { (request[key] as? NSNumber)?.doubleValue ?? 0 }

func handle(_ request: [String: Any], from client: Client) async throws -> (Any, Data?) {
    switch request["cmd"] as? String ?? "" {
    case "screenStart":
        let screen = ScreenStream(client: client)
        replaceScreen(of: client, with: screen)?.stop()
        do { return (try await screen.start(maxWidth: Int(number(request, "maxWidth")), bitrate: Int(number(request, "bitrate"))), nil) }
        catch { screen.stop(); throw error }
    case "screenAck": watched(by: client)?.acknowledge(Int(number(request, "number"))); return (true, nil)
    case "screenRefresh": watched(by: client)?.refresh(); return (true, nil)
    case "screenStop": watched(by: client)?.stop(); return (true, nil)
    // The person's own copied text, asked for by a button of the page.
    case "clipboardText": return try await onMain { (String((NSPasteboard.general.string(forType: .string) ?? "").prefix(1_000_000)), nil) }
    case "scroll": try requireInput(); return try await onMain { scroll(dx: number(request, "dx"), dy: number(request, "dy")); return (true, nil) }
    case "size": return (["widthPx": pixels(displayBounds().width), "heightPx": pixels(displayBounds().height), "scale": Double(scaleFactor())], nil)
    case "permissions": return (["accessibility": accessibilityTrusted(), "screen": screenAllowed(), "input": CGPreflightListenEventAccess(), "notifications": await notificationState(), "watching": tapCreated, "build": buildId], nil)
    case "requestPermissions":
        await askNotifications()
        if request["only"] as? String == "notifications" { return (true, nil) }
        return try await onMain { askPermissions(); return (true, nil) }
    case "notify": return (await notify(request), nil)
    case "dismiss": dismissNotification(request["key"] as? String ?? ""); return (["ok": true], nil)
    case "idle": return try await onMain { (["ms": personIdle()], nil) }
    case "capture":
        let whole = request["region"] == nil
        let region = request["region"] as? [String: Any] ?? [:]
        let (data, width, height) = try await capture(x: number(region, "x"), y: number(region, "y"), width: number(region, "width"), height: number(region, "height"), whole: whole)
        return (["widthPx": width, "heightPx": height], data)
    case "pointer":
        let flags = CGEventSource.flagsState(.combinedSessionState)
        let point = pointerPoints()
        return (["x": pixelX(point.x), "y": pixelY(point.y), "mask": (flags.contains(.maskControl) ? 4 : 0) | (flags.contains(.maskAlternate) ? 8 : 0)], nil)
    case "powerChoice": return (try powerChoice(), nil)
    case "passwordAsked": return (try isPasswordAsked(), nil)
    case "move": try requireInput(); return try await onMain { movePointer(x: number(request, "x"), y: number(request, "y")); return (true, nil) }
    case "button":
        try requireInput()
        let name = request["name"] as? String ?? "left"; let down = request["down"] as? Bool ?? false
        if down { try await requireNoConsentUnderPointer(byPerson: request["byPerson"] as? Bool == true) }
        var flags = CGEventFlags()
        for name in request["modifiers"] as? [String] ?? [] { if let found = modifierKeys[name] { flags.insert(found.1) } }
        return try await onMain { try mouseButton(name, down: down, flags: flags); return (true, nil) }
    case "wheel": try requireInput(); let direction = request["direction"] as? String ?? "down"; return try await onMain { wheel(direction); return (true, nil) }
    case "press": try requireInput(); try requireNoConsentForKeys(); let combo = request["combo"] as? String ?? ""; return try await onMain { try press(combo); return (true, nil) }
    case "type": try requireInput(); try requireNoConsentForKeys(); let value = request["text"] as? String ?? ""; return try await onMain { typeText(value); return (true, nil) }
    case "keyFor":
        let value = request["text"] as? String ?? ""; let isCommand = request["command"] as? Bool ?? false
        return try await onMain { guard value.count == 1, let found = keyFor(value, isCommand: isCommand) else { return (NSNull(), nil) }; return (["code": Int(found.code), "shift": found.needsShift], nil) }
    case "releaseAll": return try await onMain { releaseAll(); return (true, nil) }
    case "windows": return (try windows(), nil)
    case "windowAtAccessibility": return (try windowAtAccessibility(x: number(request, "x"), y: number(request, "y")), nil)
    case "windowAt":
        let x = number(request, "x"), y = number(request, "y")
        return try await MainActor.run { () throws -> (Any, Data?) in (try windowAt(x: x, y: y), nil) }
    case "focus": return (focusWindow(id: Int(number(request, "window"))), nil)
    case "settingsPanel": let window = Int(number(request, "window")); return (settingsPanel(window: window), nil)
    case "settingsDump":
        let window = Int(number(request, "window"))
        guard let owner = windowOwner(window), let element = axWindow(pid: owner.pid, bounds: owner.bounds) else { return ([], nil) }
        return (identifiers(of: element), nil)
    case "banner":
        let name = request["name"] as? String
        let waiting = request["waiting"] as? Bool ?? false
        await MainActor.run { if let name { showBanner(name, waiting: waiting) } else { hideBanner() } }
        return (true, nil)
    case "focusProbe": return (focusProbe(), nil)
    case "fieldValue": return (fieldValue(), nil)
    case "paste": try requireInput(); try requireNoConsentForKeys(); let value = request["text"] as? String ?? ""; return try await onMain { try paste(value); return (true, nil) }
    case "passwordFocused": return (try isPasswordFocused(), nil)
    case "focusedField": return (try focusedField(), nil)
    case "locked": return (try isLocked(), nil)
    case "readPage": return (readPage(), nil)
    case "document": return (readDocument(), nil)
    case "closeWindow": try requireInput(); return (try closeWindow(id: Int(number(request, "window"))), nil)
    case "browserWindows": return (browserWindows(), nil)
    case "readPageOf": return (readPageOf(title: request["title"] as? String ?? ""), nil)
    case "valueAt": return (valueAt(x: number(request, "x"), y: number(request, "y")), nil)
    default: throw Failure(message: "Unknown helper command.", code: "bad-request")
    }
}

// CGEvent state (held keys, click counts) is touched from one thread only.
func onMain<T>(_ work: @escaping () throws -> T) async throws -> T {
    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<T, Error>) in
        DispatchQueue.main.async { continuation.resume(with: Result { try work() }) }
    }
}

// One screen per connection, read and changed under the lock of the clients.
func replaceScreen(of client: Client, with screen: ScreenStream) -> ScreenStream? {
    clientsLock.lock(); defer { clientsLock.unlock() }
    let previous = client.screen
    client.screen = screen
    return previous
}
func watched(by client: Client) -> ScreenStream? {
    clientsLock.lock(); defer { clientsLock.unlock() }
    return client.screen
}

// The banner belongs to whoever showed it last; a request without a name takes it down.
func notePresence(of client: Client, _ request: [String: Any]) {
    let cmd = request["cmd"] as? String ?? ""
    clientsLock.lock(); defer { clientsLock.unlock() }
    if inputCommands.contains(cmd) { client.pressedInput = true }
    if cmd == "banner" {
        for other in clients.values { other.showsBanner = false }
        client.showsBanner = request["name"] is String
    }
}

// Reads one client's requests until it goes away, then lets go of what it left on the screen. Short connections come and go
// beside the driver's (alerts, Settings): their leaving takes nothing from it.
func serve(_ client: Client, then finished: @escaping () -> Void) {
    clientsLock.lock(); clients[ObjectIdentifier(client)] = client; clientsLock.unlock()
    client.send(["event": "ready", "accessibility": accessibilityTrusted(), "screen": screenAllowed(), "watching": tapCreated, "scale": Double(scaleFactor()), "build": buildId])
    Thread.detachNewThread {
        var buffer = Data()
        var chunk = [UInt8](repeating: 0, count: 65536)
        while true {
            let count = read(client.input, &chunk, chunk.count)
            if count <= 0 { break }
            buffer.append(chunk, count: count)
            // A request is a short line: a client that never ends one is not let grow without limit.
            if buffer.count > 4_000_000 { break }
            while let newline = buffer.firstIndex(of: 10) {
                let line = Data(buffer[buffer.startIndex..<newline])
                buffer = Data(buffer[buffer.index(after: newline)...])
                guard let object = try? JSONSerialization.jsonObject(with: line) as? [String: Any], let id = object["id"] else { continue }
                notePresence(of: client, object)
                Task {
                    do {
                        let (result, bytes) = try await handle(object, from: client)
                        client.send(["id": id, "ok": true, "result": result], bytes: bytes)
                    } catch let failure as Failure {
                        client.send(["id": id, "ok": false, "error": failure.message, "code": failure.code])
                    } catch {
                        client.send(["id": id, "ok": false, "error": "\(error.localizedDescription)", "code": "error"])
                    }
                }
            }
        }
        client.screen?.stop()
        clientsLock.lock(); clients[ObjectIdentifier(client)] = nil; lastClientLeft = Date()
        let pressed = client.pressedInput, showed = client.showsBanner
        clientsLock.unlock()
        DispatchQueue.main.async {
            if pressed { releaseAll() }
            if showed { MainActor.assumeIsolated { hideBanner() } }
            finished()
        }
    }
}

signal(SIGPIPE, SIG_IGN)
// An application that hangs must not hold a read for the default six seconds per element.
AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 1.5)

// ---------- the socket, served to the Noyau service only ----------
let serviceLabel = "dev.noyau.server"
let idleExitSeconds: TimeInterval = 600
let accountHome = String(cString: getpwuid(getuid()).pointee.pw_dir)
let socketDirectory = accountHome + "/Library/Application Support/Noyau/screen-helper"

func servicePid() -> pid_t? {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/bin/launchctl")
    process.arguments = ["print", "gui/\(getuid())/\(serviceLabel)"]
    let pipe = Pipe()
    process.standardOutput = pipe
    process.standardError = FileHandle.nullDevice
    guard (try? process.run()) != nil else { return nil }
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    let line = String(decoding: data, as: UTF8.self).split(separator: "\n").first { $0.hasPrefix("\tpid = ") }
    return line.flatMap { pid_t($0.dropFirst("\tpid = ".count)) }
}
// Node opens its debugger to any process of the user on SIGUSR1, and code run there speaks as the service: only a server
// started with that turned off is served.
func startedWithoutDebugSignal(_ pid: pid_t) -> Bool {
    var name: [Int32] = [CTL_KERN, KERN_PROCARGS2, pid]
    var size = 0
    guard sysctl(&name, 3, nil, &size, nil, 0) == 0, size > MemoryLayout<Int32>.size else { return false }
    var buffer = [UInt8](repeating: 0, count: size)
    guard sysctl(&name, 3, &buffer, &size, nil, 0) == 0 else { return false }
    let count = buffer.withUnsafeBytes { $0.load(as: Int32.self) }
    // The count of arguments, the program's path, zeros, then the arguments and the environment, each ended by a zero.
    var index = MemoryLayout<Int32>.size
    while index < size && buffer[index] != 0 { index += 1 }
    while index < size && buffer[index] == 0 { index += 1 }
    let arguments = buffer[index..<size].split(separator: 0, omittingEmptySubsequences: false).prefix(Int(count)).map { String(decoding: $0, as: UTF8.self) }
    // Node's own options come before the script.
    return arguments.dropFirst().prefix { $0.hasPrefix("-") }.contains("--disable-sigusr1")
}
// The application "Noyau", when launchd starts it in place of Node: the server is then the process it started.
let appRequirement = "anchor apple generic and identifier \"app.noyau.service\" and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = \"GC74C5ZJ8Z\""
func isNoyauApp(_ pid: pid_t) -> Bool {
    var code: SecCode?
    var required: SecRequirement?
    guard SecCodeCopyGuestWithAttributes(nil, [kSecGuestAttributePid: pid] as CFDictionary, [], &code) == errSecSuccess, let running = code,
          SecRequirementCreateWithString(appRequirement as CFString, [], &required) == errSecSuccess else { return false }
    return SecCodeCheckValidity(running, [], required) == errSecSuccess
}
// -> who started a process, and when it started (a pid is used again, a start time with it is not).
func processFacts(_ pid: pid_t) -> (parent: pid_t, started: Int)? {
    var name: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.stride
    guard sysctl(&name, 4, &info, &size, nil, 0) == 0, size > 0 else { return nil }
    let start = info.kp_proc.p_un.__p_starttime
    return (info.kp_eproc.e_ppid, start.tv_sec * 1_000_000 + Int(start.tv_usec))
}
// The server is launchd's job itself, or, when the job is the application, the one process the application started. Never
// a grandchild: nothing an agent or one of its scripts runs.
func isTheServer(_ pid: pid_t, job: pid_t, isApp: (pid_t) -> Bool) -> Bool {
    isApp(job) ? processFacts(pid)?.parent == job : pid == job
}
func isServed(_ fd: Int32) -> Bool {
    var uid = uid_t(), gid = gid_t()
    guard getpeereid(fd, &uid, &gid) == 0, uid == getuid() else { return false }
    var pid = pid_t()
    var length = socklen_t(MemoryLayout<pid_t>.size)
    // SOL_LOCAL and LOCAL_PEERPID of sys/un.h.
    guard getsockopt(fd, 0, 0x002, &pid, &length) == 0, pid > 0 else { return false }
    guard let job = servicePid(), let before = processFacts(pid) else { return false }
    return isTheServer(pid, job: job, isApp: isNoyauApp) && startedWithoutDebugSignal(pid) && processFacts(pid)?.started == before.started
}

func listenOnSocket() -> Int32 {
    let path = socketDirectory + "/helper.sock"
    mkdir((socketDirectory as NSString).deletingLastPathComponent, 0o700)
    mkdir(socketDirectory, 0o700)
    chmod(socketDirectory, 0o700)
    var address = sockaddr_un()
    address.sun_family = sa_family_t(AF_UNIX)
    let capacity = MemoryLayout.size(ofValue: address.sun_path)
    guard path.utf8.count < capacity else { exit(3) }
    withUnsafeMutableBytes(of: &address.sun_path) { raw in path.utf8CString.withUnsafeBytes { raw.copyMemory(from: $0) } }
    let size = socklen_t(MemoryLayout<sockaddr_un>.size)
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    // One helper at a time: a socket that answers belongs to the one already running.
    let probe = socket(AF_UNIX, SOCK_STREAM, 0)
    let isTaken = withUnsafePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(probe, $0, size) == 0 } }
    close(probe)
    if isTaken { exit(0) }
    unlink(path)
    let bound = withUnsafePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, size) == 0 } }
    guard bound, chmod(path, 0o600) == 0, listen(fd, 8) == 0 else { exit(3) }
    return fd
}

// The person is watched only once Accessibility is there: before that, a watcher could open a system prompt by itself.
var isWatching = false
func watchWhenAllowed() {
    if isWatching || !accessibilityTrusted() { return }
    isWatching = true
    startWatching()
}

let listener = listenOnSocket()
watchWhenAllowed()
watchScreenPermission()
Thread.detachNewThread {
    while true {
        let fd = accept(listener, nil, nil)
        if fd < 0 { continue }
        let client = Client(input: fd, output: fd)
        if !isServed(fd) {
            client.send(["event": "refused", "reason": "Only the Noyau service is served."])
            close(fd)
            continue
        }
        DispatchQueue.main.async { watchWhenAllowed() }
        serve(client) { close(fd) }
    }
}
// Nothing keeps the grants in use when nobody needs the screen.
Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { _ in
    watchWhenAllowed()
    clientsLock.lock(); let isIdle = clients.isEmpty && Date().timeIntervalSince(lastClientLeft) > idleExitSeconds; clientsLock.unlock()
    if isIdle { exit(0) }
}
// An application without a Dock icon: its own event loop draws the banner.
NSApplication.shared.setActivationPolicy(.accessory)
// Before the loop runs: a click that started the helper again is delivered to it.
notificationCenter()?.delegate = notificationClicks
NSApplication.shared.run()
