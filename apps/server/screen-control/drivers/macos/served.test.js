// SPDX-License-Identifier: AGPL-3.0-only
// The helper holds the screen permissions: no release may hold a way to make it serve another program than the Noyau service.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { LABEL } from "../../../platform/service-launchd.js";

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const source = fs.readFileSync(file("./helper.swift"), "utf8");

test("the shipped helper has one build, and it serves the launchd service only", () => {
  assert.doesNotMatch(source, /^\s*#(?:if|elseif|else)\b/m, "no conditional compilation");
  assert.equal(/^let serviceLabel = "([^"]+)"$/m.exec(source)?.[1], LABEL);
  const isServed = /^func isServed\(.*?\n}\n/ms.exec(source)[0];
  assert.deepEqual(isServed.match(/return [^}\n]+/g).map((line) => line.trim()), ["return false", "return false", "return pid == servicePid() && startedWithoutDebugSignal(pid)"]);
  // Who is served comes from nothing the starter of the app chooses.
  assert.doesNotMatch(source.slice(source.indexOf("let serviceLabel")), /CommandLine|environment\[|getenv/);
});

test("build.sh fails when given a compile option", () => {
  const out = path.join(os.tmpdir(), `noyau-helper-refused-${process.pid}`);
  for (const options of [["-D", "NOYAU_ANY_PEER"], ["-DANY"]]) {
    const result = spawnSync("sh", [file("./build.sh"), out, ...options], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /no compile option/);
  }
  assert.equal(fs.existsSync(out), false);
});

const hasSwift = process.platform === "darwin" && spawnSync("xcrun", ["-f", "swiftc"]).status === 0;

test("the helper tells a server started without the debug signal from one that any process can open", { skip: !hasSwift && "needs a Mac with swiftc", timeout: 120_000 }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-helper-args-"));
  const children = [];
  t.after(() => { for (const child of children) child.kill(); fs.rmSync(folder, { recursive: true, force: true }); });
  const check = /^func startedWithoutDebugSignal\(.*?\n}\n/ms.exec(source)[0];
  fs.writeFileSync(path.join(folder, "main.swift"), `import Foundation\n${check}print(startedWithoutDebugSignal(pid_t(CommandLine.arguments[1])!))\n`);
  const built = spawnSync("swiftc", ["-o", path.join(folder, "check"), path.join(folder, "main.swift")], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  const script = path.join(folder, "server.js");
  fs.writeFileSync(script, "setTimeout(() => {}, 60_000);");
  const answer = async (args) => {
    const child = spawn(process.execPath, args, { stdio: "ignore" });
    children.push(child);
    await new Promise((resolve) => { child.once("spawn", resolve); });
    return spawnSync(path.join(folder, "check"), [String(child.pid)], { encoding: "utf8" }).stdout.trim();
  };
  assert.equal(await answer(["--disable-sigusr1", script]), "true");
  assert.equal(await answer([script]), "false");
  assert.equal(await answer([script, "--disable-sigusr1"]), "false", "an argument of the script is not an option of Node");
});

test("a notification opens a web address and nothing else", { skip: !hasSwift && "needs a Mac with swiftc", timeout: 120_000 }, (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-helper-url-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const check = /^func webAddress\(.*?\n}\n/ms.exec(source)[0];
  fs.writeFileSync(path.join(folder, "main.swift"), `import Foundation\n${check}for value in CommandLine.arguments.dropFirst() { print(webAddress(value) != nil) }\n`);
  const built = spawnSync("swiftc", ["-o", path.join(folder, "check"), path.join(folder, "main.swift")], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  const answers = (values) => spawnSync(path.join(folder, "check"), values, { encoding: "utf8" }).stdout.trim().split("\n");
  assert.deepEqual(answers(["http://127.0.0.1:4380/?agent=a", "HTTPS://noyau.example/x"]), ["true", "true"]);
  assert.deepEqual(answers(["file:///Applications/Utilities/Terminal.app", "x-apple.systempreferences:com.apple.preference.security", "javascript:alert(1)", "http:///nohost", "", `http://x/${"a".repeat(2100)}`]), Array(6).fill("false"));
});

test("no field of a request is called id: that is the request's own number", () => {
  assert.doesNotMatch(source, /request\["id"\]/);
});

test("the whole page: in order, a button only where the site has one, nothing a field holds, and a gap when in doubt", { skip: !hasSwift && "needs a Mac with swiftc", timeout: 120_000 }, (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-helper-page-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const walk = source.slice(source.indexOf("// ---------- the whole document ----------"), source.indexOf("// ---------- end of the whole document ----------"));
  fs.writeFileSync(path.join(folder, "main.swift"), `import ApplicationServices
import CoreGraphics
import Foundation
${walk}
final class Tree: Decodable { var role = ""; var subrole: String?; var name: String?; var value: String?; var href: String?; var y: Double?; var hidden: Bool?; var lost: Bool?; var mute: Bool?; var root: Bool?; var inside: Bool?; var kids: [Tree]? }
let root = try JSONDecoder().decode(Tree.self, from: FileHandle.standardInput.readDataToEndOfFile())
var walker = DocumentWalk<Tree>(read: { n in n.mute == true ? nil : PageNode(role: n.role, subrole: n.subrole ?? "", name: n.name ?? "", value: n.value, href: n.href ?? "", frame: n.y.map { CGRect(x: 10, y: $0, width: 40, height: 20) }, isHidden: n.hidden == true, isEditableRoot: n.root == true, isInEditable: n.inside == true) },
  children: { n in (n.kids ?? [], n.lost != true) }, box: { r in ["x": Int(r.minX), "y": Int(r.minY)] }, viewport: CGRect(x: 0, y: 0, width: 800, height: 600), deadline: Date().addingTimeInterval(5))
walker.page(root)
let reply: [String: Any] = ["lines": walker.lines, "links": walker.links, "fields": walker.fields, "isTruncated": walker.isTruncated, "hasGap": walker.hasGap]
print(String(decoding: try JSONSerialization.data(withJSONObject: reply), as: UTF8.self))
`);
  const built = spawnSync("swiftc", ["-swift-version", "5", "-o", path.join(folder, "walk"), path.join(folder, "main.swift")], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  const read = (...kids) => JSON.parse(spawnSync(path.join(folder, "walk"), { input: JSON.stringify({ role: "AXWebArea", kids }), encoding: "utf8" }).stdout);
  const words = (value) => ({ role: "AXStaticText", value });
  const group = (...kids) => ({ role: "AXGroup", kids });
  const link = (name, href) => ({ role: "AXLink", name, href, kids: [words(name)] });
  const reply = read(
    group(link("carl", "https://x.test/carl"), words(" "), link("1 hour ago", "")),
    group(words("Reply")),
    group(words("see "), link("the docs", "https://x.test/d"), words(" now,\nplease "), { role: "AXGroup", subrole: "AXStrongStyleGroup", kids: [words("today")] }),
    group({ role: "AXButton", name: "Like", y: 10 }, words("3"), { role: "AXButton", y: 2000, kids: [words("Reply")] }),
    { role: "AXTextField", name: "Search", value: "a word the person typed", kids: [words("a word the person typed")] },
    { role: "AXTextArea", name: "Add a comment", value: "\n" },
    { role: "AXTextField", subrole: "AXSecureTextField", name: "Password", value: "hunter2" },
    { role: "AXGroup", hidden: true, kids: [words("Nobody sees this line")] },
    group(words("Same words")), group(words("Same words")),
  );
  assert.deepEqual(reply.lines.map(({ kind, text }) => `${kind}:${text}`), ["link:carl", "link:1 hour ago", "text:Reply", "text:see the docs now,", "text:please today", "button:Like", "text:3", "button:Reply", "field:Search", "field:Add a comment", "field:Password", "text:Same words", "text:Same words"]);
  assert.deepEqual(reply.links.map(({ label, href }) => [label, href]), [["carl", "https://x.test/carl"], ["1 hour ago", ""], ["the docs", "https://x.test/d"]]);
  assert.deepEqual(reply.fields.map(({ isFilled }) => isFilled), [true, false, null]);
  assert.deepEqual(reply.lines.filter(({ kind }) => kind === "button").map(({ box }) => box ?? null), [{ x: 10, y: 10 }, null]);
  assert.doesNotMatch(JSON.stringify(reply), /typed|hunter2|Nobody sees/);
  assert.deepEqual([reply.hasGap, reply.isTruncated], [false, false]);
  const box = read(group(words("shown")), { role: "AXGroup", root: true, name: "Add a reply...", kids: [group(words("a word the person typed"))] }, { role: "AXGroup", root: true, name: "Empty" });
  assert.deepEqual(box.lines.map(({ kind, text }) => `${kind}:${text}`), ["text:shown", "field:Add a reply...", "field:Empty"], "a box without a text role is a field");
  assert.deepEqual([box.fields.map(({ isFilled }) => isFilled), box.hasGap], [[true, false], false]);
  const inner = read(group(words("shown")), group({ ...words("typed and not sent"), inside: true }));
  assert.deepEqual([inner.lines.map(({ text }) => text), inner.hasGap], [["shown"], true], "inside a box whose edge was not seen");
  const typed = { ...words("a draft the person typed"), inside: true };
  const editor = { role: "AXGroup", root: true, kids: [group(typed)] };
  const named = read({ role: "AXLink", href: "https://x.test/e", kids: [words("Edit"), group(editor)] }, { role: "AXButton", kids: [words("Send"), editor] });
  assert.deepEqual([named.links.map(({ label }) => label), named.lines.map(({ text }) => text)], [["Edit"], ["Edit", "Send"]], "a box never names the link or the button around it");
  assert.doesNotMatch(JSON.stringify(named), /draft/);
  assert.equal(named.hasGap, false);
  const unseen = read({ role: "AXLink", href: "https://x.test/r", kids: [words("Reply"), group(typed)] });
  assert.deepEqual([unseen.links.map(({ label }) => label), unseen.hasGap], [["Reply"], true], "naming, inside a box whose edge was not seen");
  assert.doesNotMatch(JSON.stringify(unseen), /draft/);
  const filled = read({ role: "AXGroup", root: true, name: "Note", kids: [group(typed)] }, { role: "AXGroup", root: true, name: "Nested", kids: [editor] });
  assert.deepEqual([filled.fields.map(({ isFilled }) => isFilled), filled.hasGap], [[true, true], false], "a box still reads its own content to say it is filled");
  assert.doesNotMatch(JSON.stringify(filled), /draft/);
  assert.equal(read(group(words("a")), { role: "AXGroup", mute: true }).hasGap, true, "an element that does not answer");
  assert.equal(read({ role: "AXGroup", lost: true, kids: [words("a")] }).hasGap, true, "children that could not all be read");
  assert.equal(read().hasGap, true, "a page with nothing in it was not read");
  let deep = words("bottom");
  for (let level = 0; level < 120; level += 1) deep = group(deep);
  assert.equal(read(group(words("top")), deep).hasGap, true, "too deep");
  const long = read(...Array.from({ length: 30 }, () => group(words("x".repeat(10_000)))));
  assert.equal(long.isTruncated, true);
});

test("only the connection that pressed keys or showed the banner takes them with it when it leaves", { skip: !hasSwift && "needs a Mac with swiftc", timeout: 120_000 }, (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-helper-clients-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const block = (from, to) => source.slice(source.indexOf(from), source.indexOf(to));
  fs.writeFileSync(path.join(folder, "main.swift"), `import Foundation
${block("final class Client {", "// ---------- screen geometry")}
var tapCreated = false, released = 0, hidden = 0
let buildId = ""
func accessibilityTrusted() -> Bool { false }
func screenAllowed() -> Bool { false }
func scaleFactor() -> Double { 1 }
func releaseAll() { released += 1 }
@MainActor func hideBanner() { hidden += 1 }
func handle(_ request: [String: Any]) async throws -> (Any, Data?) { (true, nil) }
struct Failure: Error { let message: String; let code: String }
${block("// The banner belongs to whoever", "signal(SIGPIPE, SIG_IGN)")}
func settle() { RunLoop.main.run(until: Date().addingTimeInterval(0.3)) }
func open(_ commands: [String]) -> Int32 {
    var ends: [Int32] = [0, 0]
    _ = socketpair(AF_UNIX, SOCK_STREAM, 0, &ends)
    serve(Client(input: ends[0], output: ends[0])) {}
    for command in commands {
        let line = "{\\"id\\":1,\\"cmd\\":\\"\\(command)\\",\\"name\\":\\"Atlas\\"}\\n"
        _ = line.withCString { write(ends[1], $0, strlen($0)) }
    }
    settle()
    return ends[1]
}
func shut(_ fd: Int32) -> String { close(fd); settle(); return "\\(released)/\\(hidden)" }
let driver = open(["banner", "button"]), idle = open(["idle"]), other = open(["notify", "dismiss"])
print(shut(idle))
print(shut(driver))
print(shut(other))
`);
  const built = spawnSync("swiftc", ["-swift-version", "5", "-o", path.join(folder, "clients"), path.join(folder, "main.swift")], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  const ran = spawnSync(path.join(folder, "clients"), { encoding: "utf8", timeout: 20_000 });
  assert.deepEqual(ran.stdout.trim().split("\n"), ["0/0", "1/1", "1/1"], ran.stderr);
});

test("a call that failed is not an empty answer", { skip: !hasSwift && "needs a Mac with swiftc", timeout: 120_000 }, (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-helper-answers-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const block = source.slice(source.indexOf("func isLostAnswer("), source.indexOf("struct OutOfRoom"));
  fs.writeFileSync(path.join(folder, "main.swift"), `import ApplicationServices
${block}
print([AXError.success, .noValue, .attributeUnsupported, .cannotComplete, .invalidUIElement, .failure].map(isLostAnswer))
print(pickName([(nil, false), ("Reply", false)]) ?? "lost", pickName([(nil, true), ("Reply", false)]) ?? "lost", pickName([(nil, true), (nil, false)]) ?? "lost", pickName([("", false), (nil, false)]) == "")
`);
  const built = spawnSync("swiftc", ["-o", path.join(folder, "answers"), path.join(folder, "main.swift")], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  assert.equal(spawnSync(path.join(folder, "answers"), { encoding: "utf8" }).stdout, "[false, false, false, true, true, true]\nReply Reply lost true\n");
});
