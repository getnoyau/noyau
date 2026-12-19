// SPDX-License-Identifier: AGPL-3.0-only
// Finds shell commands that start a test suite, for a machine whose tests belong on another one (setting test-machine).
// A run that names its test files is light and passes; browser tests start a browser and a dev server, so they never do.
import { commandsIn } from "./command-guard.js";

const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const PACKAGE_RUNNERS = new Set(["npx", "bunx", "pnpx"]);
const UNIT_RUNNERS = new Set(["vitest", "jest"]);
const OPTIONS_WITH_VALUE = new Set(["-C", "--prefix", "--dir", "--cwd", "-w", "--workspace", "-F", "--filter", "-p", "--package"]);
const NODE_TEST_OPTION = /^--test$/;
const SUITE_SCRIPT = /(^|\/)run-tests\.[cm]?js$/;
const TEST_SCRIPT = /^(test|t|tst|e2e)(:|$)/;
const BROWSER_SCRIPT = /e2e|playwright|browser/;
const FILE = /\.[cm]?[jt]sx?$/;

// A glob, or a variable alone, may stand for every file (or for none, which also runs everything).
const namesFiles = (args) => args.some((arg) => !arg.startsWith("-") && FILE.test(arg) && !/[*?{]/.test(arg));

function withoutOptions(args) {
  let index = 0;
  while (args[index]?.startsWith("-")) index += OPTIONS_WITH_VALUE.has(args[index]) ? 2 : 1;
  return args.slice(index);
}

function runnerSuite(program, args) {
  if (program === "playwright") return withoutOptions(args)[0] === "test" ? "browser tests" : null;
  if (UNIT_RUNNERS.has(program)) return args.some((arg) => /^(--version|--help|-v|-h)$/.test(arg)) || namesFiles(args) ? null : "a whole test suite";
  return null;
}

function nodeSuite(args) {
  const script = args.findIndex((arg) => SUITE_SCRIPT.test(arg));
  if (script >= 0) return namesFiles(args.slice(script + 1)) ? null : "a whole test suite";
  const cli = args.findIndex((arg) => /(^|\/)(playwright|@playwright\/test)\/cli\.js$/.test(arg));
  if (cli >= 0) return runnerSuite("playwright", args.slice(cli + 1));
  return args.some((arg) => NODE_TEST_OPTION.test(arg)) && !namesFiles(args) ? "a whole test suite" : null;
}

function packageSuite(program, args) {
  const [first, ...rest] = withoutOptions(args);
  if (!first) return null;
  if (["exec", "x", "dlx"].includes(first)) return packageRunnerSuite(rest);
  const [script, ...others] = ["run", "run-script"].includes(first) ? withoutOptions(rest) : [first, ...rest];
  if (!script) return null;
  if (!TEST_SCRIPT.test(script)) return program === "npm" ? null : runnerSuite(script, others);
  if (BROWSER_SCRIPT.test(script)) return "browser tests";
  return namesFiles(others) ? null : "a whole test suite";
}

function packageRunnerSuite(args) {
  const [program, ...rest] = withoutOptions(args);
  return program ? runnerSuite(program.split("/").pop().replace(/@[\d.^~a-z-]+$/i, ""), rest) : null;
}

/** What kind of test suite a shell command starts on this machine, or null. */
export function heavyTestRun(command) {
  for (const { program, args } of commandsIn(command)) {
    const suite = program === "node" ? nodeSuite(args)
      : PACKAGE_MANAGERS.has(program) ? packageSuite(program, args)
      : PACKAGE_RUNNERS.has(program) ? packageRunnerSuite(args)
      : runnerSuite(program, args);
    if (suite) return suite;
  }
  return null;
}

/** Why a command is refused when tests belong on testMachine, or null. */
export function heavyTestRefusal(command, testMachine) {
  const suite = testMachine ? heavyTestRun(command) : null;
  return suite ? `This command starts ${suite} on the machine that runs Noyau, which can run out of memory and freeze every agent. Run it on the test machine: ${testMachine}. Unit tests of named files (node --test path/to/file.test.js) may run here.` : null;
}
