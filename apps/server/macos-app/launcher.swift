// SPDX-License-Identifier: AGPL-3.0-only
// "Noyau" as macOS sees it: launchd starts this application, it starts Node, and macOS asks for permissions under the name
// Noyau, once, whatever version of Node or of Noyau runs behind. It does nothing else and has no window.
import Foundation

let serviceLabel = "dev.noyau.server"
var serverPid: pid_t = 0

// Only launchd's job may use what was granted to this application: otherwise any program could open it on a command of its own.
func isServiceJob() -> Bool {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/bin/launchctl")
    process.arguments = ["print", "gui/\(getuid())/\(serviceLabel)"]
    let pipe = Pipe()
    process.standardOutput = pipe
    process.standardError = FileHandle.nullDevice
    guard (try? process.run()) != nil else { return false }
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    let line = String(decoding: data, as: UTF8.self).split(separator: "\n").first { $0.hasPrefix("\tpid = ") }
    return line.flatMap { pid_t($0.dropFirst("\tpid = ".count)) } == getpid()
}

func say(_ message: String) { FileHandle.standardError.write(Data("Noyau: \(message)\n".utf8)) }

let arguments = Array(CommandLine.arguments.dropFirst())
// Asked by start.sh before it hands over: answering at all shows macOS lets the application run.
if arguments == ["--check"] { exit(0) }
if !isServiceJob() { say("this application is started by the Noyau service only."); exit(64) }
guard let program = arguments.first, program.hasPrefix("/") else { say("no program to start."); exit(64) }

let forwarded = [SIGTERM, SIGINT, SIGHUP, SIGQUIT, SIGUSR1, SIGUSR2]
var blocked = sigset_t()
var previous = sigset_t()
sigemptyset(&blocked)
for number in forwarded { sigaddset(&blocked, number) }
// Held back until the server has a pid to send them to.
sigprocmask(SIG_BLOCK, &blocked, &previous)
for number in forwarded { signal(number) { received in if serverPid > 0 { kill(serverPid, received) } } }

// The server tells from this that the application started it, and leaves if the application is killed.
setenv("NOYAU_APP_PID", String(getpid()), 1)
var attributes: posix_spawnattr_t? = nil
posix_spawnattr_init(&attributes)
posix_spawnattr_setsigmask(&attributes, &previous)
posix_spawnattr_setflags(&attributes, Int16(POSIX_SPAWN_SETSIGMASK))
let argv = arguments.map { strdup($0) } + [nil]
let code = posix_spawn(&serverPid, program, nil, &attributes, argv, environ)
if code != 0 { say("\(program) did not start: \(String(cString: strerror(code)))."); exit(71) }
sigprocmask(SIG_SETMASK, &previous, nil)

var status: Int32 = 0
while waitpid(serverPid, &status, 0) == -1 { if errno != EINTR { exit(71) } }
// launchd sees the server's own end: its exit code, or the signal that stopped it.
if status & 0x7f == 0 { exit((status >> 8) & 0xff) }
let ending = status & 0x7f
signal(ending, SIG_DFL)
sigemptyset(&blocked)
sigaddset(&blocked, ending)
sigprocmask(SIG_UNBLOCK, &blocked, nil)
kill(getpid(), ending)
exit(128 + ending)
