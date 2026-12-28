import AppKit
import CoreGraphics
import Foundation

// Event-driven macOS window tracker for Google Antigravity Desktop.
// Zero System Events, zero osascript forks, ~0% CPU when unfocused.
// Uses CGWindowListCopyWindowInfo (no Accessibility permission required).

let ownPid: pid_t = CommandLine.arguments.count > 1 ? (pid_t(CommandLine.arguments[1]) ?? -1) : -1
let targetBundleId = "com.google.antigravity"
let targetName = "Antigravity"

var lastLine = ""
var pollTimer: Timer?

func emit(_ json: String) {
    if json == lastLine { return }
    lastLine = json
    if let data = (json + "\n").data(using: .utf8) {
        FileHandle.standardOutput.write(data)
    }
}

func isParentAlive() -> Bool {
    if ownPid <= 0 { return true }
    return kill(ownPid, 0) == 0
}

func isTargetApp(_ app: NSRunningApplication?) -> Bool {
    guard let app = app else { return false }
    if app.bundleIdentifier == targetBundleId { return true }
    return app.localizedName == targetName
}

func findTargetPid() -> pid_t? {
    if let front = NSWorkspace.shared.frontmostApplication, isTargetApp(front) {
        return front.processIdentifier
    }
    for app in NSWorkspace.shared.runningApplications {
        if isTargetApp(app) && !app.isHidden {
            return app.processIdentifier
        }
    }
    return nil
}

func largestWindowRect(for pid: pid_t) -> (left: Int, top: Int, right: Int, bottom: Int)? {
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
        return nil
    }
    var bestArea = 0.0
    var best: (Int, Int, Int, Int)? = nil
    for w in list {
        guard let ownerPid = w[kCGWindowOwnerPID as String] as? pid_t, ownerPid == pid else { continue }
        let layer = (w[kCGWindowLayer as String] as? Int) ?? -1
        if layer != 0 { continue }
        guard let b = w[kCGWindowBounds as String] as? [String: Any],
              let x = (b["X"] as? NSNumber)?.doubleValue,
              let y = (b["Y"] as? NSNumber)?.doubleValue,
              let width = (b["Width"] as? NSNumber)?.doubleValue,
              let height = (b["Height"] as? NSNumber)?.doubleValue,
              width >= 200, height >= 150 else { continue }
        let area = width * height
        if area > bestArea {
            bestArea = area
            best = (Int(round(x)), Int(round(y)), Int(round(x + width)), Int(round(y + height)))
        }
    }
    return best
}

func updateState() {
    if !isParentAlive() {
        exit(0)
    }
    let front = NSWorkspace.shared.frontmostApplication
    let fpid = front?.processIdentifier ?? -1
    let relevant = isTargetApp(front) || (ownPid > 0 && fpid == ownPid)

    guard relevant else {
        stopActivePoll()
        emit("{\"visible\":false}")
        return
    }

    startActivePoll()
    if let pid = findTargetPid(), let rect = largestWindowRect(for: pid) {
        emit("{\"visible\":true,\"unit\":\"dip\",\"left\":\(rect.left),\"top\":\(rect.top),\"right\":\(rect.right),\"bottom\":\(rect.bottom)}")
    } else {
        emit("{\"visible\":false}")
    }
}

func startActivePoll() {
    if pollTimer != nil { return }
    // Light CoreGraphics query only while Antigravity is frontmost (smooth resize/drag tracking)
    pollTimer = Timer.scheduledTimer(withTimeInterval: 0.16, repeats: true) { _ in
        updateState()
    }
}

func stopActivePoll() {
    pollTimer?.invalidate()
    pollTimer = nil
}

// Keep checking parent liveness rarely even when backgrounded
Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { _ in
    if !isParentAlive() { exit(0) }
}

let nc = NSWorkspace.shared.notificationCenter
for name in [
    NSWorkspace.didActivateApplicationNotification,
    NSWorkspace.didDeactivateApplicationNotification,
    NSWorkspace.didHideApplicationNotification,
    NSWorkspace.didUnhideApplicationNotification,
    NSWorkspace.didTerminateApplicationNotification,
] {
    nc.addObserver(forName: name, object: nil, queue: .main) { _ in
        updateState()
    }
}

// Ensure stdout isn't buffered
setbuf(stdout, nil)
updateState()
RunLoop.main.run()
