import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, it } from "node:test";
import {
  buildCliChildEnv,
  buildLocalExecEnv,
  cloudOnly,
  formatCliLaunchError,
  formatLocalRefusal,
  isLocal,
  resolveCliCommand,
  resolveLocalCli,
  runLusor,
  targetArgs,
} from "../local.ts";

describe("local mode routing and CLI resolution", () => {
  it("routes local vs cloud accurately based on mode, targets, and LUSOR_API_KEY", () => {
    const noKey = {};
    const withKey = { LUSOR_API_KEY: "test_key" };

    assert.equal(isLocal({}, noKey), true);
    assert.equal(isLocal({}, noKey, true), false);
    assert.equal(isLocal({}, withKey), false);
    assert.equal(isLocal({ mode: "local" }, withKey), true);
    assert.equal(isLocal({ mode: "cloud" }, noKey), false);
    assert.equal(isLocal({ wda_url: "http://127.0.0.1:8100" }, withKey), true);
    assert.equal(isLocal({ id: "local-123" }, withKey), true);
    assert.equal(isLocal({ device: "http://127.0.0.1:8100" }, withKey), true);

    assert.throws(() => isLocal({ mode: "cloud", wda_url: "http://127.0.0.1:8100" }, withKey), /use mode "local"/);
    assert.throws(() => isLocal({ mode: "cloud", id: "local-99" }, withKey), /use mode "local"/);
  });

  it("rejects cloud-only tools when mode is local", () => {
    assert.throws(() => cloudOnly("map", "local"), /runs on Lusor Cloud only/);
    assert.doesNotThrow(() => cloudOnly("map", "cloud"));
    assert.doesNotThrow(() => cloudOnly("map", undefined));
  });

  it("builds CLI target arguments and formats adb/CLI errors clearly", () => {
    assert.deepEqual(targetArgs({ device: "emulator-5554", wda_url: "http://127.0.0.1:8100" }), [
      "--device=emulator-5554",
      "--wda-url=http://127.0.0.1:8100",
    ]);

    const adbHelp = formatLocalRefusal("device_route_unavailable: adb devices -l could not run: spawn adb ENOENT");
    assert.ok(adbHelp.includes("Wi-Fi"));
    assert.ok(adbHelp.includes("WebDriverAgent"));
    assert.equal(adbHelp.toLowerCase().includes("usb only"), false);

    const missingDefault = formatCliLaunchError("ENOENT", false);
    assert.ok(missingDefault?.includes("npm install -g lusor-ai"));
    assert.ok(missingDefault?.includes("Pi Roam Settings -> Lusor Phone Use"));
    assert.ok(formatCliLaunchError("ENOENT", true)?.includes("LUSOR_CLI_BIN"));
    assert.ok(formatCliLaunchError("EACCES", true)?.includes("permission denied"));
  });

  it("merges macOS/Linux user bin dirs and all nvm node bins in descending semver order without duplicates", () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "lusor-home-test-"));
    try {
      const nvm20 = join(fakeHome, ".nvm", "versions", "node", "v20.11.1", "bin");
      const nvm22 = join(fakeHome, ".nvm", "versions", "node", "v22.14.0", "bin");
      const nvm22Old = join(fakeHome, ".nvm", "versions", "node", "v22.2.0", "bin");
      mkdirSync(nvm20, { recursive: true });
      mkdirSync(nvm22, { recursive: true });
      mkdirSync(nvm22Old, { recursive: true });

      const execEnv = buildLocalExecEnv(
        { PATH: ["/usr/bin", "/opt/homebrew/bin", "/usr/bin"].join(delimiter), HOME: fakeHome },
        fakeHome,
      );
      const parts = (execEnv.PATH ?? "").split(delimiter);
      assert.equal(parts[0], "/usr/bin");
      assert.equal(parts[1], "/opt/homebrew/bin");
      assert.equal(parts.filter((entry) => entry === "/opt/homebrew/bin").length, 1);
      assert.ok(parts.includes("/opt/homebrew/sbin"));
      assert.ok(parts.includes("/usr/local/bin"));
      assert.ok(parts.includes(join(fakeHome, ".npm-global", "bin")));
      assert.ok(parts.includes(join(fakeHome, ".bun", "bin")));
      assert.ok(parts.includes(join(fakeHome, ".local", "bin")));
      assert.ok(parts.includes(join(fakeHome, ".volta", "bin")));
      assert.ok(parts.includes(join(fakeHome, ".asdf", "shims")));
      assert.ok(parts.includes(nvm22));
      assert.ok(parts.includes(nvm22Old));
      assert.ok(parts.includes(nvm20));
      assert.ok(parts.indexOf(nvm22) < parts.indexOf(nvm22Old));
      assert.ok(parts.indexOf(nvm22Old) < parts.indexOf(nvm20));
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it("discovers lusor in an older NVM version and prepends that NVM bin dir to child PATH", async () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "lusor-nvm-older-test-"));
    try {
      const nvm24 = join(fakeHome, ".nvm", "versions", "node", "v24.0.0", "bin");
      const nvm22 = join(fakeHome, ".nvm", "versions", "node", "v22.14.0", "bin");
      mkdirSync(nvm24, { recursive: true });
      mkdirSync(nvm22, { recursive: true });

      const node24 = join(nvm24, "node");
      writeFileSync(node24, '#!/bin/sh\necho \'[{"serial":"wrong-v24","state":"device"}]\'\n');
      chmodSync(node24, 0o755);

      const node22 = join(nvm22, "node");
      writeFileSync(node22, '#!/bin/sh\necho \'[{"serial":"matched-v22","state":"device"}]\'\n');
      chmodSync(node22, 0o755);

      const lusor22 = join(nvm22, "lusor");
      writeFileSync(lusor22, "#!/usr/bin/env node\n");
      chmodSync(lusor22, 0o755);

      const minimalEnv = { PATH: "/usr/bin:/bin", HOME: fakeHome };
      const discovered = resolveLocalCli(minimalEnv, fakeHome);
      assert.deepEqual(discovered, { file: lusor22, args: [], explicit: false });

      const execEnv = buildLocalExecEnv(minimalEnv, fakeHome);
      const childEnv = buildCliChildEnv(discovered, execEnv, fakeHome);
      const childParts = (childEnv.PATH ?? "").split(delimiter);
      assert.equal(childParts[0], nvm22);
      assert.ok(childParts.indexOf(nvm22) < childParts.indexOf(nvm24));
      assert.equal(childParts.filter((entry) => entry === nvm22).length, 1);

      const result = await runLusor(["devices"], undefined, minimalEnv, fakeHome);
      assert.equal(result.failed, false);
      assert.deepEqual(result.body, [{ serial: "matched-v22", state: "device" }]);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it("probes PATH and standard user bin directories for executable lusor", () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "lusor-probe-test-"));
    try {
      const bunBin = join(fakeHome, ".bun", "bin");
      mkdirSync(bunBin, { recursive: true });
      const lusorBin = join(bunBin, "lusor");
      writeFileSync(lusorBin, "#!/bin/sh\necho '[]'\n");
      chmodSync(lusorBin, 0o755);

      const discovered = resolveLocalCli({ PATH: "/nonexistent-test-bin" }, fakeHome);
      assert.deepEqual(discovered, { file: lusorBin, args: [], explicit: false });

      chmodSync(lusorBin, 0o644);
      const fallback = resolveLocalCli({ PATH: "/nonexistent-test-bin" }, fakeHome);
      assert.equal(fallback.explicit, false);
      assert.notEqual(fallback.file, lusorBin);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it("resolves explicit LUSOR_CLI_BIN binary or JS entry and falls back when unset", () => {
    const dir = mkdtempSync(join(tmpdir(), "lusor-pi-roam-test-"));
    try {
      const jsCli = join(dir, "cli.js");
      writeFileSync(jsCli, "console.log('ok');\n");
      const resolvedJs = resolveCliCommand({ LUSOR_CLI_BIN: jsCli }, join(dir, "missing.js"), dir);
      assert.deepEqual(resolvedJs.args, [jsCli]);
      assert.equal(resolvedJs.explicit, true);

      const resolvedBin = resolveCliCommand({ LUSOR_CLI_BIN: "/usr/local/bin/lusor" }, join(dir, "missing.js"), dir);
      assert.deepEqual(resolvedBin, { file: "/usr/local/bin/lusor", args: [], explicit: true });

      const fallback = resolveCliCommand({ PATH: "" }, join(dir, "missing.js"), dir);
      assert.equal(fallback.explicit, false);
      assert.deepEqual(fallback.args, []);

      assert.throws(() => resolveCliCommand({ LUSOR_CLI_BIN: join(dir, "nope.js") }, join(dir, "missing.js"), dir), /LUSOR_CLI_BIN/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
