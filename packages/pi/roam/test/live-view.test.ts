import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import net from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { describe, it } from "node:test";
import { stripCloudCredentialsFromEnv } from "../config.ts";
import {
  buildAndroidExecEnv,
  buildEmulatorScreenshotRequest,
  clampUnit,
  createFrameThrottler,
  createH264PacketParser,
  createPngFrameScanner,
  discoverLocalStreamDevices,
  encodeVarint,
  extractProtobufImageField,
  findEmulatorGrpcTarget,
  mapClickToDeviceCoords,
  mapNormalizedPointToDevice,
  orientDeviceSize,
  parseAdbDevicesOutput,
  parseEmulatorIni,
  parseImageDimensions,
  parseSimctlBootedDevices,
  parseWdaStatus,
  startLocalFrameStream,
  validateWdaUrl,
  type CapturedFrame,
  type LocalStreamDevice,
} from "../live-stream.ts";
import {
  assertBoundSelection,
  createSessionLiveTracker,
  evaluateLiveViewAdmission,
  hasFetchedLiveFrame,
  isLiveTaskActive,
  LIVE_VIEW_CSP,
  LiveViewValidationError,
  MAX_LIVE_FRAME_BYTES,
  selectBoundLiveFrame,
  shouldPaintLiveFrame,
  stopTrackedLiveTask,
  validateLiveViewUrl,
  type LiveFrameRecord,
  type LiveFrameTarget,
  type SessionLiveTask,
  type SessionLiveTaskPatch,
} from "../live-tracker.ts";
import { LusorCloudClient } from "../lusor-client.ts";
import { createLusorService } from "../service.ts";

function makeMinimalPng(width: number, height: number): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;
  ihdrData[9] = 2;
  const ihdrLen = Buffer.alloc(4);
  ihdrLen.writeUInt32BE(13, 0);
  const ihdrType = Buffer.from("IHDR");
  const ihdrCrc = Buffer.alloc(4);
  const iend = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  return Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, ihdrCrc, iend]);
}

function makeMinimalJpeg(width: number, height: number): Buffer {
  const buf = Buffer.alloc(15);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xc0;
  buf.writeUInt16BE(11, 4);
  buf[6] = 8;
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[11] = 3;
  buf[13] = 0xff;
  buf[14] = 0xd9;
  return buf;
}

function buildProtobufImagePayload(imageBytes: Uint8Array, extraPrefix?: Buffer): Buffer {
  const parts: Buffer[] = [];
  if (extraPrefix) parts.push(extraPrefix);
  parts.push(Buffer.from([0x22]));
  parts.push(Buffer.from(encodeVarint(imageBytes.byteLength)));
  parts.push(Buffer.from(imageBytes));
  return Buffer.concat(parts);
}

describe("Live View admission and CSP security", () => {
  it("enforces person-only admission and nearest LusorToolsKind permission ticks", () => {
    const toolsKind = "lusor.phone-use.tools";

    const workerRes = evaluateLiveViewAdmission(
      { kind: "worker" },
      { t1: { kind: toolsKind, ticks: ["read", "use", "edit"], depth: 0 } },
      toolsKind,
    );
    assert.equal(workerRes.kind, "deny");

    const serverRes = evaluateLiveViewAdmission(
      { kind: "server" },
      { t1: { kind: toolsKind, ticks: ["read", "edit"], depth: 0 } },
      toolsKind,
    );
    assert.equal(serverRes.kind, "deny");

    const missingKind = evaluateLiveViewAdmission(
      { kind: "person" },
      { t1: { kind: "other.plugin.tools", ticks: ["read", "edit"], depth: 0 } },
      toolsKind,
    );
    assert.equal(missingKind.kind, "deny");

    const noRead = evaluateLiveViewAdmission(
      { kind: "person" },
      { t1: { kind: toolsKind, ticks: ["use"], depth: 0 } },
      toolsKind,
    );
    assert.equal(noRead.kind, "deny");

    const readOnly = evaluateLiveViewAdmission(
      { kind: "person" },
      { t1: { kind: toolsKind, ticks: ["read"], depth: 1 } },
      toolsKind,
    );
    assert.deepEqual(readOnly, { kind: "allow", thing: "t1", canControl: false });

    const editAllowed = evaluateLiveViewAdmission(
      { kind: "person" },
      { t1: { kind: toolsKind, ticks: ["read", "edit"], depth: 2 } },
      toolsKind,
    );
    assert.deepEqual(editAllowed, { kind: "allow", thing: "t1", canControl: true });

    const useAllowed = evaluateLiveViewAdmission(
      { kind: "person" },
      { t1: { kind: toolsKind, ticks: ["read", "use"], depth: 0 } },
      toolsKind,
    );
    assert.deepEqual(useAllowed, { kind: "allow", thing: "t1", canControl: true });

    const nearestWins = evaluateLiveViewAdmission(
      { kind: "person" },
      {
        parentThing: { kind: toolsKind, ticks: ["read", "edit"], depth: 2 },
        sessionThing: { kind: toolsKind, ticks: ["read"], depth: 0 },
      },
      toolsKind,
    );
    assert.deepEqual(nearestWins, { kind: "allow", thing: "sessionThing", canControl: false });
  });

  it("validates liveViewUrl strictly to https://app.lusor.ai and contributes narrow CSP", () => {
    assert.deepEqual(LIVE_VIEW_CSP, {
      "frame-src": ["https://app.lusor.ai"],
      "img-src": ["blob:"],
    });

    assert.equal(
      validateLiveViewUrl("https://app.lusor.ai/live/session-123?embed=1"),
      "https://app.lusor.ai/live/session-123?embed=1",
    );
    assert.equal(validateLiveViewUrl("https://APP.LUSOR.AI/devices"), "https://app.lusor.ai/devices");

    for (const bad of [
      "",
      "   ",
      null,
      undefined,
      123,
      "http://app.lusor.ai/live/1",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "blob:https://app.lusor.ai/abc",
      "https://app.lusor.ai.evil.com/live/1",
      "https://evil.com/https://app.lusor.ai/live/1",
      "https://user:pass@app.lusor.ai/live/1",
      "https://app.lusor.ai:8443/live/1",
      "https://app.lusor.ai/live/1\nfoo",
      "https://app.lusor.ai/live/1 bar",
    ]) {
      assert.equal(validateLiveViewUrl(bad), null, `Expected rejection for ${String(bad)}`);
    }
  });
});

describe("Session live task tracker and service wiring", () => {
  it("tracks per-(session, thing) cloud task updates, sanitizes URLs, notifies subscribers, and bounds size", () => {
    let clock = 1_000;
    const tracker = createSessionLiveTracker({ now: () => (clock += 10), maxSessions: 2 });
    const events: (string | null)[] = [];
    const unsubscribe = tracker.subscribe("s1", "thing-1", () => {
      events.push(tracker.get("s1", "thing-1")?.status ?? null);
    });

    const first = tracker.update("s1", "thing-1", {
      taskId: "task-1",
      kind: "agent",
      deviceId: "dev-1",
      status: "processing",
      liveViewUrl: "https://app.lusor.ai/live/task-1",
      finished: false,
    });
    assert.equal(first.liveViewUrl, "https://app.lusor.ai/live/task-1");
    assert.equal(first.deviceId, "dev-1");
    assert.equal(first.finished, false);

    const second = tracker.update("s1", "thing-1", {
      taskId: "task-1",
      kind: "agent",
      status: "completed",
      liveViewUrl: "https://evil.example/hijack",
      finished: true,
    });
    assert.equal(second.liveViewUrl, "https://app.lusor.ai/live/task-1");
    assert.equal(second.deviceId, "dev-1");
    assert.equal(second.finished, true);

    const third = tracker.update("s1", "thing-1", {
      taskId: "task-2",
      kind: "interact",
      status: "processing",
      liveViewUrl: "javascript:alert(1)",
      finished: false,
    });
    assert.equal(third.liveViewUrl, null);
    assert.equal(third.deviceId, null);

    tracker.update("s2", "thing-1", { taskId: "t2", kind: "scrape", status: "processing", finished: false });
    tracker.update("s3", "thing-1", { taskId: "t3", kind: "crawl", status: "processing", finished: false });
    assert.equal(tracker.size(), 2);
    assert.equal(tracker.get("s1", "thing-1"), null);

    unsubscribe();
    tracker.clear("s2", "thing-1");
    assert.equal(events.length, 3);
  });

  it("isolates tasks, liveViewUrl, subscriptions, and stop lookups across different tools things in one session", () => {
    const tracker = createSessionLiveTracker();
    let thingAEvents = 0;
    let thingBEvents = 0;
    const unsubA = tracker.subscribe("sess-shared", "tools-thing-a", () => {
      thingAEvents += 1;
    });
    const unsubB = tracker.subscribe("sess-shared", "tools-thing-b", () => {
      thingBEvents += 1;
    });

    tracker.update("sess-shared", "tools-thing-a", {
      taskId: "task-a",
      kind: "agent",
      deviceId: "cloud-a",
      status: "processing",
      liveViewUrl: "https://app.lusor.ai/live/bearer-token-a",
      finished: false,
    });

    assert.equal(thingAEvents, 1);
    assert.equal(thingBEvents, 0);
    assert.equal(tracker.get("sess-shared", "tools-thing-a")?.liveViewUrl, "https://app.lusor.ai/live/bearer-token-a");
    assert.equal(tracker.get("sess-shared", "tools-thing-b"), null);

    tracker.update("sess-shared", "tools-thing-b", {
      taskId: "task-b",
      kind: "interact",
      deviceId: "cloud-b",
      status: "processing",
      liveViewUrl: "https://app.lusor.ai/live/bearer-token-b",
      finished: false,
    });

    assert.equal(thingAEvents, 1);
    assert.equal(thingBEvents, 1);
    assert.equal(tracker.get("sess-shared", "tools-thing-a")?.taskId, "task-a");
    assert.equal(tracker.get("sess-shared", "tools-thing-b")?.taskId, "task-b");
    assert.notEqual(tracker.get("sess-shared", "tools-thing-b")?.taskId, "task-a");

    tracker.clear("sess-shared", "tools-thing-b");
    assert.equal(tracker.get("sess-shared", "tools-thing-b"), null);
    assert.equal(tracker.get("sess-shared", "tools-thing-a")?.taskId, "task-a");

    tracker.update("a:b", "c", { taskId: "task-ab-c", kind: "agent", status: "processing", finished: false });
    assert.equal(tracker.get("a", "b:c"), null);
    assert.equal(tracker.get("a:b", "c")?.taskId, "task-ab-c");

    unsubA();
    unsubB();
  });

  it("emits onTaskUpdate hooks from service agent and interact calls", async () => {
    const patches: SessionLiveTaskPatch[] = [];
    const responses = new Map<string, { status: number; body: unknown }>([
      [
        "POST /v1/agent",
        { status: 200, body: { id: "ag-1", liveViewUrl: "https://app.lusor.ai/live/ag-1" } },
      ],
      [
        "GET /v1/agent/ag-1",
        {
          status: 200,
          body: { status: "completed", data: { ok: true }, error: null, liveViewUrl: "https://app.lusor.ai/live/ag-1" },
        },
      ],
      ["POST /v1/sessions/ag-1/stop", { status: 200, body: { status: "stopped" } }],
    ]);

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      const key = `${init?.method ?? "GET"} ${url.pathname}`;
      const hit = responses.get(key);
      assert.ok(hit, `Unexpected request: ${key}`);
      return new Response(JSON.stringify(hit.body), {
        status: hit.status,
        headers: { "content-type": "application/json" },
      });
    };

    const service = createLusorService({
      env: { LUSOR_API_KEY: "lus_test_key" },
      createClient: () => new LusorCloudClient({ apiKey: "lus_test_key", fetchFn: fakeFetch }),
      pollIntervalMs: 1,
    });

    await service.agent(
      { action: "start", prompt: "Check settings", device: "cloud-1" },
      { onTaskUpdate: (patch) => patches.push(patch) },
    );
    assert.equal(patches.length, 2);
    assert.equal(patches[0]!.taskId, "ag-1");
    assert.equal(patches[0]!.finished, false);
    assert.equal(patches[0]!.liveViewUrl, "https://app.lusor.ai/live/ag-1");
    assert.equal(patches[1]!.status, "completed");
    assert.equal(patches[1]!.finished, true);

    await service.agent(
      { action: "stop", id: "ag-1", device: "cloud-1" },
      { onTaskUpdate: (patch) => patches.push(patch) },
    );
    assert.equal(patches[2]!.status, "stopped");
    assert.equal(patches[2]!.finished, true);
  });

  it("treats awaiting_human and waiting_for_input as active in the pane and allows stopping paused tasks", async () => {
    const baseTask: SessionLiveTask = {
      deviceId: "cloud-1",
      taskId: "ag-paused",
      kind: "agent",
      status: "processing",
      liveViewUrl: "https://app.lusor.ai/live/ag-paused",
      finished: false,
      updatedAt: 1_000,
    };

    assert.equal(isLiveTaskActive(null), false);
    assert.equal(isLiveTaskActive(baseTask), true);
    assert.equal(isLiveTaskActive({ ...baseTask, status: "awaiting_human", finished: true }), true);
    assert.equal(isLiveTaskActive({ ...baseTask, status: "waiting_for_input", finished: true }), true);
    assert.equal(isLiveTaskActive({ ...baseTask, status: "completed", finished: true }), false);
    assert.equal(isLiveTaskActive({ ...baseTask, status: "stopped", finished: true }), false);
    assert.equal(isLiveTaskActive({ ...baseTask, status: "failed", finished: true }), false);

    const tracker = createSessionLiveTracker();
    tracker.update("sess-1", "thing-1", {
      taskId: "ag-paused",
      kind: "agent",
      deviceId: "cloud-1",
      status: "awaiting_human",
      liveViewUrl: "https://app.lusor.ai/live/ag-paused",
      finished: true,
    });
    assert.equal(isLiveTaskActive(tracker.get("sess-1", "thing-1")), true);

    const stoppedTaskIds: string[] = [];
    const result = await stopTrackedLiveTask({
      tracker,
      session: "sess-1",
      thing: "thing-1",
      taskId: "ag-paused",
      stopRemote: async (task) => {
        stoppedTaskIds.push(task.taskId);
        return { status: "stopped" };
      },
    });
    assert.deepEqual(result, { ok: true, status: "stopped" });
    assert.deepEqual(stoppedTaskIds, ["ag-paused"]);
    const afterStop = tracker.get("sess-1", "thing-1");
    assert.ok(afterStop);
    assert.equal(afterStop.status, "stopped");
    assert.equal(afterStop.finished, true);
    assert.equal(isLiveTaskActive(afterStop), false);

    await assert.rejects(
      () =>
        stopTrackedLiveTask({
          tracker,
          session: "sess-1",
          thing: "thing-1",
          taskId: "ag-paused",
          stopRemote: async () => {
            throw new Error("stopRemote should not run on an already stopped task");
          },
        }),
      LiveViewValidationError,
    );

    tracker.update("sess-1", "thing-1", {
      taskId: "it-paused",
      kind: "interact",
      deviceId: "cloud-2",
      status: "waiting_for_input",
      liveViewUrl: "https://app.lusor.ai/live/it-paused",
      finished: true,
    });
    const interactStop = await stopTrackedLiveTask({
      tracker,
      session: "sess-1",
      thing: "thing-1",
      taskId: "it-paused",
      stopRemote: async () => ({ status: "stopped" }),
    });
    assert.deepEqual(interactStop, { ok: true, status: "stopped" });
    assert.equal(tracker.get("sess-1", "thing-1")?.status, "stopped");
    assert.equal(tracker.get("sess-1", "thing-1")?.finished, true);
  });
});

describe("Emulator gRPC, protobuf, and local discovery parsers", () => {
  it("parses emulator ini files and locates grpc targets by serial", () => {
    const parsed = parseEmulatorIni(
      [
        "port.serial=5554",
        "grpc.port=8554",
        "grpc.token=abc=def==123",
        "# comment line",
      ].join("\n"),
    );
    assert.deepEqual(parsed, {
      portSerial: "5554",
      grpcPort: "8554",
      grpcToken: "abc=def==123",
    });

    const tempHome = mkdtempSync(join(tmpdir(), "lusor-emu-ini-"));
    try {
      const avdDir = join(tempHome, ".android", "avd", "running");
      mkdirSync(avdDir, { recursive: true });
      writeFileSync(join(avdDir, "pid_1234.ini"), "port.serial=5554\ngrpc.port=8554\ngrpc.token=tok=1\n");
      writeFileSync(join(avdDir, "pid_9999.ini"), "port.serial=5556\ngrpc.port=99999\n");

      const target = findEmulatorGrpcTarget("emulator-5554", { homeDir: tempHome, env: {} });
      assert.deepEqual(target, { port: 8554, token: "tok=1" });
      assert.equal(findEmulatorGrpcTarget("emulator-5556", { homeDir: tempHome, env: {} }), null);
      assert.equal(findEmulatorGrpcTarget("emulator-5558", { homeDir: tempHome, env: {} }), null);
      assert.equal(findEmulatorGrpcTarget("usb-serial-1", { homeDir: tempHome, env: {} }), null);
    } finally {
      rmSync(tempHome, { recursive: true, force: true });
    }
  });

  it("encodes gRPC screenshot requests and extracts protobuf image bytes safely", () => {
    assert.deepEqual(encodeVarint(0), [0x00]);
    assert.deepEqual(encodeVarint(720), [0xd0, 0x05]);
    const req = buildEmulatorScreenshotRequest(720);
    assert.equal(req[0], 0x00);
    assert.equal(req.readUInt32BE(1), req.length - 5);

    const png = makeMinimalPng(720, 1280);
    const prefix = Buffer.concat([
      Buffer.from([0x0a, 0x04, 0x08, 0x00, 0x10, 0x01]),
      Buffer.from([0x10, 0x01]),
      Buffer.from([0x19, 1, 2, 3, 4, 5, 6, 7, 8]),
      Buffer.from([0x2d, 1, 2, 3, 4]),
    ]);
    const payload = buildProtobufImagePayload(png, prefix);
    const extracted = extractProtobufImageField(payload);
    assert.ok(extracted);
    assert.deepEqual(Buffer.from(extracted), png);

    assert.equal(extractProtobufImageField(Buffer.from([0x22, 0x10, 0x01, 0x02])), null);
    assert.equal(extractProtobufImageField(Buffer.from([0x08, 0x01])), null);
    assert.equal(extractProtobufImageField(Buffer.from([0x0f])), null);
  });

  it("parses adb devices, simctl booted simulators, and WDA status", async () => {
    const adbOutput = [
      "List of devices attached",
      "emulator-5554          device product:sdk_gphone64_arm64 model:Pixel_8_API_35 device:emu64a transport_id:1",
      "192.168.1.50:5555      device model:SM_S928U transport_id:2",
      "R5CW123456A            unauthorized model:Pixel_9 transport_id:3",
      "adb-12345._adb-tls-connect._tcp device model:Nothing_Phone transport_id:4",
      "",
    ].join("\n");

    const adbDevices = parseAdbDevicesOutput(adbOutput, "/usr/bin/adb");
    assert.equal(adbDevices.length, 4);
    assert.equal(adbDevices[0]!.kind, "emulator");
    assert.equal(adbDevices[0]!.name, "Pixel 8 API 35");
    assert.equal(adbDevices[0]!.connected, true);
    assert.equal(adbDevices[1]!.kind, "android_wifi");
    assert.equal(adbDevices[2]!.kind, "android_usb");
    assert.equal(adbDevices[2]!.connected, false);
    assert.equal(adbDevices[2]!.state, "unauthorized");
    assert.equal(adbDevices[3]!.kind, "android_wifi");

    const fakeSimUdid = (ch: string) =>
      [ch.repeat(8), ch.repeat(4), ch.repeat(4), ch.repeat(4), ch.repeat(12)].join("-");
    const bootedUdid = fakeSimUdid("1");
    const simJson = JSON.stringify({
      devices: {
        "com.apple.CoreSimulator.SimRuntime.iOS-18-2": [
          { udid: bootedUdid, name: "iPhone 16 Pro", state: "Booted", isAvailable: true },
          { udid: fakeSimUdid("a"), name: "iPhone 15", state: "Shutdown", isAvailable: true },
          { udid: fakeSimUdid("9"), name: "Broken", state: "Booted", isAvailable: false },
        ],
      },
    });
    const sims = parseSimctlBootedDevices(simJson);
    assert.equal(sims.length, 1);
    assert.equal(sims[0]!.id, `sim:${bootedUdid}`);
    assert.equal(sims[0]!.name, "iPhone 16 Pro (iOS 18.2)");
    assert.equal(sims[0]!.route, "simctl");
    assert.equal(sims[0]!.kind, "ios_simulator");
    assert.equal(sims[0]!.detail, bootedUdid);

    assert.equal(validateWdaUrl("http://127.0.0.1:8100/"), "http://127.0.0.1:8100");
    assert.equal(validateWdaUrl("https://user:pw@example.com"), null);
    assert.equal(validateWdaUrl("javascript:alert(1)"), null);

    const wdaPayload = {
      value: { ready: true, ios: { udid: "00008130-001122334455" }, os: { name: "iOS", version: "18.1" } },
    };
    const wda = parseWdaStatus("http://127.0.0.1:8100", wdaPayload);
    assert.ok(wda);
    assert.equal(wda.kind, "ios_wda");
    assert.equal(wda.route, "wda");
    assert.equal(wda.name, "iPhone (WDA) · iOS 18.1");
    assert.equal(wda.udid, "00008130-001122334455");

    const wdaSim = parseWdaStatus("http://127.0.0.1:8100", {
      value: { ready: true, ios: { simulatorVersion: "18.2" }, os: { version: "18.2" } },
    });
    assert.ok(wdaSim);
    assert.equal(wdaSim.kind, "ios_simulator");
    assert.equal(wdaSim.route, "wda");

    const discovered = await discoverLocalStreamDevices({
      platform: "darwin",
      adbPath: "/usr/bin/adb",
      env: { LUSOR_WDA_URL: "http://127.0.0.1:8100" },
      execBuffer: async (file) => {
        if (file === "/usr/bin/adb") return { stdout: Buffer.from(adbOutput), stderr: Buffer.alloc(0) };
        if (file === "xcrun") return { stdout: Buffer.from(simJson), stderr: Buffer.alloc(0) };
        throw new Error(`Unexpected binary ${file}`);
      },
      fetchFn: async () =>
        new Response(JSON.stringify(wdaPayload), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });
    assert.equal(discovered.error, null);
    assert.equal(discovered.devices.length, 6);
  });
});

describe("Frame decoding, throttling, tap mapping, and live stream teardown", () => {
  it("parses PNG and JPEG dimensions and enforces size bounds", () => {
    const png = makeMinimalPng(1080, 2400);
    assert.deepEqual(parseImageDimensions(png), { mime: "image/png", width: 1080, height: 2400 });
    assert.equal(parseImageDimensions(png, 10), null);

    const jpeg = makeMinimalJpeg(720, 1560);
    assert.deepEqual(parseImageDimensions(jpeg), { mime: "image/jpeg", width: 720, height: 1560 });
    assert.equal(parseImageDimensions(Buffer.from("not an image")), null);
  });

  it("scans chunked PNG streams and H.264 framed packets", () => {
    const png1 = makeMinimalPng(360, 640);
    const png2 = makeMinimalPng(720, 1280);
    const found: Buffer[] = [];
    let pngErr = false;
    const scan = createPngFrameScanner(
      (frame) => found.push(Buffer.from(frame)),
      () => {
        pngErr = true;
      },
      4096,
    );

    const combined = Buffer.concat([png1, png2]);
    scan(combined.subarray(0, 11));
    scan(combined.subarray(11, 35));
    scan(combined.subarray(35));
    assert.equal(pngErr, false);
    assert.equal(found.length, 2);
    assert.deepEqual(found[0], png1);
    assert.deepEqual(found[1], png2);

    let badSig = false;
    const badScan = createPngFrameScanner(
      () => {},
      () => {
        badSig = true;
      },
      1024,
    );
    badScan(Buffer.from("not-a-png-stream"));
    assert.equal(badSig, true);

    const h264Out: { len: number; isPicture: boolean }[] = [];
    let aborted = false;
    const parseH264 = createH264PacketParser(
      (payload, isPicture) => h264Out.push({ len: payload.length, isPicture }),
      () => {
        aborted = true;
      },
    );
    const cfg = Buffer.alloc(12 + 5);
    cfg.writeBigUInt64BE(1n << 63n, 0);
    cfg.writeUInt32BE(5, 8);
    cfg.set([0, 0, 0, 1, 0x67], 12);
    const key = Buffer.alloc(12 + 5);
    key.writeBigUInt64BE(1n << 62n, 0);
    key.writeUInt32BE(5, 8);
    key.set([0, 0, 0, 1, 0x65], 12);
    parseH264(Buffer.concat([cfg, key]));
    assert.equal(aborted, false);
    assert.equal(h264Out.length, 2);
    assert.equal(h264Out[0]!.isPicture, false);
    assert.equal(h264Out[1]!.isPicture, true);
    assert.equal(h264Out[1]!.len, 5 + 6);
  });

  it("throttles frames with monotonic seq and enforces maxBytes", () => {
    let clock = 1_000;
    const emitted: CapturedFrame[] = [];
    const png = makeMinimalPng(400, 800);
    const throttler = createFrameThrottler({
      minIntervalMs: 100,
      maxBytes: 1024,
      now: () => clock,
      onFrame: (frame) => emitted.push(frame),
    });

    assert.ok(throttler.push(png) !== null);
    clock += 50;
    assert.equal(throttler.push(png), null);
    clock += 60;
    assert.ok(throttler.push(png) !== null);
    assert.equal(throttler.push(Buffer.alloc(2048)), null);
    assert.equal(emitted.length, 2);
    assert.equal(emitted[0]!.seq, 1);
    assert.equal(emitted[1]!.seq, 2);
  });

  it("maps normalized clicks and viewport rects with orientation awareness", () => {
    assert.equal(clampUnit(-0.5), 0);
    assert.equal(clampUnit(1.5), 1);
    assert.equal(clampUnit(Number.NaN), 0);

    assert.deepEqual(orientDeviceSize({ width: 1080, height: 2400 }, { width: 1280, height: 720 }), {
      width: 2400,
      height: 1080,
    });
    assert.deepEqual(orientDeviceSize({ width: 1080, height: 2400 }, { width: 720, height: 1280 }), {
      width: 1080,
      height: 2400,
    });

    assert.deepEqual(
      mapNormalizedPointToDevice(0.5, 0.25, { width: 1080, height: 2400 }, { width: 720, height: 1600 }),
      { x: 540, y: 600 },
    );
    assert.deepEqual(
      mapClickToDeviceCoords({
        clickX: 100,
        clickY: 200,
        renderedWidth: 200,
        renderedHeight: 400,
        deviceWidth: 1001,
        deviceHeight: 2001,
      }),
      { x: 500, y: 1000 },
    );
    assert.equal(
      mapClickToDeviceCoords({
        clickX: 10,
        clickY: 10,
        renderedWidth: 0,
        renderedHeight: 100,
        deviceWidth: 100,
        deviceHeight: 100,
      }),
      null,
    );
  });

  it("binds readFrame, frame painting, tap, and key to selection epoch and deviceId while advancing newer same-selection frames", () => {
    assert.equal(MAX_LIVE_FRAME_BYTES, 4 * 1024 * 1024);
    const png = makeMinimalPng(390, 844);
    const phoneAFrame: LiveFrameRecord = {
      seq: 3,
      epoch: 1,
      deviceId: "phone-a",
      mime: "image/png",
      width: 390,
      height: 844,
      bytes: png,
      byteLength: png.byteLength,
      updatedAt: 1_000,
    };

    const phoneASelection = { selectedDeviceId: "phone-a", streamEpoch: 1 };
    const exact = selectBoundLiveFrame(phoneAFrame, phoneASelection, { seq: 3, epoch: 1 });
    assert.ok(exact);
    assert.equal(exact.seq, 3);
    assert.equal(exact.epoch, 1);
    assert.equal(exact.deviceId, "phone-a");

    const advanced = selectBoundLiveFrame(phoneAFrame, phoneASelection, { seq: 1, epoch: 1 });
    assert.ok(advanced);
    assert.equal(advanced.seq, 3);
    assert.equal(advanced.epoch, 1);
    assert.equal(advanced.deviceId, "phone-a");

    assert.equal(selectBoundLiveFrame(phoneAFrame, phoneASelection, { seq: 4, epoch: 1 }), null);
    assert.equal(selectBoundLiveFrame(phoneAFrame, { selectedDeviceId: "phone-b", streamEpoch: 1 }, { seq: 1, epoch: 1 }), null);
    assert.equal(selectBoundLiveFrame(phoneAFrame, { selectedDeviceId: null, streamEpoch: 1 }, { seq: 1, epoch: 1 }), null);
    assert.equal(selectBoundLiveFrame(phoneAFrame, { selectedDeviceId: "phone-a", streamEpoch: 2 }, { seq: 1, epoch: 1 }), null);
    assert.equal(selectBoundLiveFrame(null, { selectedDeviceId: "phone-a", streamEpoch: 2 }, { seq: 1, epoch: 1 }), null);
    assert.equal(selectBoundLiveFrame(phoneAFrame, phoneASelection, { seq: 1, epoch: 2 }), null);
    assert.equal(selectBoundLiveFrame(phoneAFrame, phoneASelection, { seq: 1, epoch: 1 }, 8), null);

    const requestedSeq1: LiveFrameTarget = { seq: 1, epoch: 1, deviceId: "phone-a" };
    const wantedSeq4: LiveFrameTarget = { seq: 4, epoch: 1, deviceId: "phone-a" };
    const phoneBTarget: LiveFrameTarget = { seq: 3, epoch: 2, deviceId: "phone-b" };

    assert.equal(
      shouldPaintLiveFrame({ wanted: requestedSeq1, requested: requestedSeq1, received: advanced, painted: null }),
      true,
    );
    assert.equal(
      shouldPaintLiveFrame({ wanted: wantedSeq4, requested: requestedSeq1, received: advanced, painted: null }),
      true,
    );
    assert.equal(
      shouldPaintLiveFrame({ wanted: wantedSeq4, requested: requestedSeq1, received: advanced, painted: advanced }),
      false,
    );
    assert.equal(
      shouldPaintLiveFrame({
        wanted: wantedSeq4,
        requested: { seq: 4, epoch: 1, deviceId: "phone-a" },
        received: advanced,
        painted: null,
      }),
      false,
    );
    assert.equal(
      shouldPaintLiveFrame({ wanted: null, requested: requestedSeq1, received: advanced, painted: null }),
      false,
    );
    assert.equal(
      shouldPaintLiveFrame({ wanted: phoneBTarget, requested: requestedSeq1, received: advanced, painted: null }),
      false,
    );
    assert.equal(
      shouldPaintLiveFrame({
        wanted: phoneBTarget,
        requested: phoneBTarget,
        received: { seq: 3, epoch: 2, deviceId: "phone-a" },
        painted: null,
      }),
      false,
    );
    assert.equal(
      shouldPaintLiveFrame({
        wanted: phoneBTarget,
        requested: phoneBTarget,
        received: { seq: 3, epoch: 1, deviceId: "phone-b" },
        painted: null,
      }),
      false,
    );
    assert.equal(hasFetchedLiveFrame(advanced, requestedSeq1), true);
    assert.equal(hasFetchedLiveFrame(advanced, { seq: 3, epoch: 1, deviceId: "phone-a" }), true);
    assert.equal(hasFetchedLiveFrame(advanced, wantedSeq4), false);
    assert.equal(hasFetchedLiveFrame(advanced, phoneBTarget), false);
    assert.equal(hasFetchedLiveFrame(null, requestedSeq1), false);

    const dispatched: string[] = [];
    const dispatchGuarded = (
      selection: { readonly selectedDeviceId: string | null; readonly streamEpoch: number },
      action: "tap" | "key",
      target: { readonly deviceId: string; readonly epoch: number },
    ) => {
      assertBoundSelection(selection, target, action);
      dispatched.push(`${action}:${target.deviceId}@${target.epoch}`);
    };

    const currentSelection = { selectedDeviceId: "phone-b", streamEpoch: 2 };
    assert.throws(
      () => dispatchGuarded(currentSelection, "tap", { deviceId: "phone-a", epoch: 1 }),
      LiveViewValidationError,
    );
    assert.throws(
      () => dispatchGuarded(currentSelection, "tap", { deviceId: "phone-a", epoch: 2 }),
      LiveViewValidationError,
    );
    assert.throws(
      () => dispatchGuarded(currentSelection, "tap", { deviceId: "phone-b", epoch: 1 }),
      LiveViewValidationError,
    );
    assert.throws(
      () => dispatchGuarded(currentSelection, "key", { deviceId: "phone-a", epoch: 1 }),
      LiveViewValidationError,
    );
    assert.throws(
      () => dispatchGuarded({ selectedDeviceId: null, streamEpoch: 3 }, "key", { deviceId: "phone-b", epoch: 2 }),
      LiveViewValidationError,
    );
    assert.equal(dispatched.length, 0);

    dispatchGuarded(currentSelection, "tap", { deviceId: "phone-b", epoch: 2 });
    dispatchGuarded(currentSelection, "key", { deviceId: "phone-b", epoch: 2 });
    assert.deepEqual(dispatched, ["tap:phone-b@2", "key:phone-b@2"]);
  });

  it("strips cloud credentials from local capture subprocess environments", async () => {
    const dirtyEnv: Record<string, string | undefined> = {
      PATH: "/usr/bin",
      ANDROID_HOME: "/opt/android-sdk",
      LUSOR_API_KEY: "lus_secret_api_key",
      LUSOR_API_URL: "https://api.lusor.ai",
      LUSOR_CUSTOM_KEY: "secret_custom_key",
      LUSOR_SESSION_TOKEN: "secret_session_token",
      LUSOR_SIGNING_SECRET: "secret_signing_value",
      LUSOR_WDA_URL: "http://127.0.0.1:8100",
      LUSOR_WDA_VIDEO_PORT: "9300",
      LUSOR_WDA_SCREENSHOT_VIDEO_PORT: "9302",
    };

    const stripped = stripCloudCredentialsFromEnv(dirtyEnv);
    assert.equal(stripped.LUSOR_API_KEY, undefined);
    assert.equal(stripped.LUSOR_API_URL, undefined);
    assert.equal(stripped.LUSOR_CUSTOM_KEY, undefined);
    assert.equal(stripped.LUSOR_SESSION_TOKEN, undefined);
    assert.equal(stripped.LUSOR_SIGNING_SECRET, undefined);
    assert.equal(stripped.LUSOR_WDA_URL, "http://127.0.0.1:8100");
    assert.equal(stripped.ANDROID_HOME, "/opt/android-sdk");

    const androidEnv = buildAndroidExecEnv(dirtyEnv, "/tmp/nonexistent-home");
    assert.equal(androidEnv.LUSOR_API_KEY, undefined);
    assert.equal(androidEnv.LUSOR_API_URL, undefined);
    assert.equal(androidEnv.LUSOR_CUSTOM_KEY, undefined);
    assert.equal(androidEnv.LUSOR_SESSION_TOKEN, undefined);
    assert.equal(androidEnv.LUSOR_SIGNING_SECRET, undefined);
    assert.equal(androidEnv.LUSOR_WDA_URL, "http://127.0.0.1:8100");
    assert.equal(androidEnv.LUSOR_WDA_VIDEO_PORT, "9300");
    assert.equal(androidEnv.LUSOR_WDA_SCREENSHOT_VIDEO_PORT, "9302");

    let seenChildEnv: NodeJS.ProcessEnv | undefined;
    await discoverLocalStreamDevices({
      platform: "linux",
      adbPath: "/usr/bin/adb",
      env: dirtyEnv,
      execBuffer: async (_file, _args, options) => {
        seenChildEnv = options.env;
        return { stdout: Buffer.from("List of devices attached\n"), stderr: Buffer.alloc(0) };
      },
      fetchFn: async () => new Response("{}", { status: 404 }),
    });
    assert.ok(seenChildEnv);
    assert.equal(seenChildEnv.LUSOR_API_KEY, undefined);
    assert.equal(seenChildEnv.LUSOR_API_URL, undefined);
    assert.equal(seenChildEnv.LUSOR_CUSTOM_KEY, undefined);
    assert.equal(seenChildEnv.LUSOR_SESSION_TOKEN, undefined);
    assert.equal(seenChildEnv.LUSOR_SIGNING_SECRET, undefined);
  });

  it("attaches read-only when WDA is already broadcasting or capturing and falls back to /vision/screenshot when idle without POST calls", async () => {
    const tempBin = mkdtempSync(join(tmpdir(), "lusor-wda-readonly-"));
    const h264Png = makeMinimalPng(360, 640);
    const screenshotPng = makeMinimalPng(390, 844);
    const pngPath = join(tempBin, "frame.png");
    writeFileSync(pngPath, h264Png);
    const fakeFfmpeg = join(tempBin, "ffmpeg");
    writeFileSync(fakeFfmpeg, `#!/bin/sh\n/bin/cat "${pngPath}"\nexec /bin/cat >/dev/null\n`);
    chmodSync(fakeFfmpeg, 0o755);

    const sockets = new Set<net.Socket>();
    const tcpServer = net.createServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => tcpServer.listen(0, "127.0.0.1", () => resolve()));
    const tcpAddr = tcpServer.address();
    assert.ok(tcpAddr && typeof tcpAddr === "object");

    const startMockWda = async (config: {
      broadcastState?: "idle" | "broadcasting";
      screenshotState: "idle" | "capturing";
      sessionId?: string;
    }) => {
      const screenshotState = config.screenshotState;
      const sessionId = config.sessionId ?? null;
      const mutatingRequests: string[] = [];
      let visionScreenshotCalls = 0;

      const server = http.createServer((req, res) => {
        if (req.method !== "GET") {
          mutatingRequests.push(`${req.method ?? "UNKNOWN"} ${req.url ?? ""}`);
          res.writeHead(405, { "content-type": "application/json" });
          res.end(JSON.stringify({ value: { error: "read-only" } }));
          return;
        }
        if (req.url === "/stream") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ value: { state: config.broadcastState ?? "idle" } }));
          return;
        }
        if (req.url === "/stream/screenshot") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              value:
                screenshotState === "capturing"
                  ? { state: "capturing", sessionId }
                  : { state: "idle" },
            }),
          );
          return;
        }
        if (req.url === "/vision/screenshot") {
          visionScreenshotCalls += 1;
          res.writeHead(200, {
            "content-type": "image/png",
            "content-length": String(screenshotPng.byteLength),
          });
          res.end(screenshotPng);
          return;
        }
        res.writeHead(404);
        res.end();
      });

      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const address = server.address();
      assert.ok(address && typeof address === "object");

      return {
        url: `http://127.0.0.1:${address.port}`,
        getState: () => ({ screenshotState, sessionId, mutatingRequests, visionScreenshotCalls }),
        close: async () => {
          server.closeAllConnections?.();
          await new Promise<void>((resolve) => server.close(() => resolve()));
        },
      };
    };

    const makeWdaDevice = (url: string): LocalStreamDevice => ({
      id: url,
      name: "iPhone (WDA)",
      platform: "ios",
      mode: "local",
      kind: "ios_wda",
      route: "wda",
      connected: true,
      state: "ready",
      wdaUrl: url,
    });

    try {
      const wdaBroadcasting = await startMockWda({
        broadcastState: "broadcasting",
        screenshotState: "idle",
      });
      try {
        const controller = new AbortController();
        const frames: CapturedFrame[] = [];
        let handle!: ReturnType<typeof startLocalFrameStream>;
        const gotFrame = new Promise<void>((resolve) => {
          handle = startLocalFrameStream(makeWdaDevice(wdaBroadcasting.url), {
            signal: controller.signal,
            env: { PATH: tempBin, LUSOR_WDA_VIDEO_PORT: String(tcpAddr.port) },
            minIntervalMs: 0,
            onFrame: (frame) => {
              frames.push(frame);
              resolve();
            },
          });
        });

        await gotFrame;
        await handle.stop();
        assert.equal(frames.length >= 1, true);
        assert.equal(frames[0]!.width, 360);
        assert.equal(frames[0]!.height, 640);
        assert.deepEqual(wdaBroadcasting.getState().mutatingRequests, []);
        assert.equal(wdaBroadcasting.getState().visionScreenshotCalls, 0);
      } finally {
        await wdaBroadcasting.close();
      }

      const wdaCapturing = await startMockWda({
        screenshotState: "capturing",
        sessionId: "external-capture-session",
      });
      try {
        const controller = new AbortController();
        const frames: CapturedFrame[] = [];
        let handle!: ReturnType<typeof startLocalFrameStream>;
        const gotFrame = new Promise<void>((resolve) => {
          handle = startLocalFrameStream(makeWdaDevice(wdaCapturing.url), {
            signal: controller.signal,
            env: { PATH: tempBin, LUSOR_WDA_SCREENSHOT_VIDEO_PORT: String(tcpAddr.port) },
            minIntervalMs: 0,
            onFrame: (frame) => {
              frames.push(frame);
              resolve();
            },
          });
        });

        await gotFrame;
        await handle.stop();
        assert.equal(frames.length >= 1, true);
        assert.equal(frames[0]!.width, 360);
        assert.equal(frames[0]!.height, 640);
        assert.deepEqual(wdaCapturing.getState().mutatingRequests, []);
        assert.equal(wdaCapturing.getState().visionScreenshotCalls, 0);
        assert.equal(wdaCapturing.getState().screenshotState, "capturing");
        assert.equal(wdaCapturing.getState().sessionId, "external-capture-session");
      } finally {
        await wdaCapturing.close();
      }

      const wdaIdle = await startMockWda({ screenshotState: "idle" });
      try {
        const controller = new AbortController();
        const frames: CapturedFrame[] = [];
        let handle!: ReturnType<typeof startLocalFrameStream>;
        const gotFrame = new Promise<void>((resolve) => {
          handle = startLocalFrameStream(makeWdaDevice(wdaIdle.url), {
            signal: controller.signal,
            env: { PATH: tempBin, LUSOR_WDA_SCREENSHOT_VIDEO_PORT: String(tcpAddr.port) },
            minIntervalMs: 0,
            onFrame: (frame) => {
              frames.push(frame);
              resolve();
            },
          });
        });

        await gotFrame;
        await handle.stop();
        assert.equal(frames.length >= 1, true);
        assert.equal(frames[0]!.width, 390);
        assert.equal(frames[0]!.height, 844);
        assert.deepEqual(wdaIdle.getState().mutatingRequests, []);
        assert.equal(wdaIdle.getState().visionScreenshotCalls >= 1, true);
        assert.equal(wdaIdle.getState().screenshotState, "idle");
      } finally {
        await wdaIdle.close();
      }
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => tcpServer.close(() => resolve()));
      rmSync(tempBin, { recursive: true, force: true });
    }
  });

  it("streams live PNG frames from a local HTTP/2 EmulatorController gRPC endpoint and tears down on abort", async () => {
    const png = makeMinimalPng(720, 1280);
    const protoBody = buildProtobufImagePayload(png);
    const grpcFrame = Buffer.alloc(5 + protoBody.length);
    grpcFrame[0] = 0;
    grpcFrame.writeUInt32BE(protoBody.length, 1);
    protoBody.copy(grpcFrame, 5);

    const server = http2.createServer();
    const activeSessions = new Set<http2.ServerHttp2Session>();
    server.on("session", (sess) => {
      activeSessions.add(sess);
      sess.on("close", () => activeSessions.delete(sess));
    });
    let seenAuth: string | undefined;
    server.on("stream", (stream: http2.ServerHttp2Stream, headers) => {
      if (headers[":path"] === "/android.emulation.control.EmulatorController/streamScreenshot") {
        seenAuth = typeof headers.authorization === "string" ? headers.authorization : undefined;
        stream.respond({ ":status": 200, "content-type": "application/grpc" });
        stream.write(grpcFrame);
      } else {
        stream.respond({ ":status": 404 });
        stream.end();
      }
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address === "object");

    const tempHome = mkdtempSync(join(tmpdir(), "lusor-grpc-live-"));
    try {
      const avdDir = join(tempHome, ".android", "avd", "running");
      mkdirSync(avdDir, { recursive: true });
      writeFileSync(
        join(avdDir, "pid_4242.ini"),
        `port.serial=5554\ngrpc.port=${address.port}\ngrpc.token=secret-emu-token\n`,
      );

      const controller = new AbortController();
      const frames: CapturedFrame[] = [];
      const statuses: string[] = [];
      const emulatorDevice: LocalStreamDevice = {
        id: "emulator-5554",
        name: "Pixel 8",
        platform: "android",
        mode: "local",
        kind: "emulator",
        route: "adb",
        connected: true,
        state: "ready",
        serial: "emulator-5554",
        adbPath: "/bin/true",
      };

      let handle!: ReturnType<typeof startLocalFrameStream>;
      const gotFirstFrame = new Promise<void>((resolve) => {
        handle = startLocalFrameStream(emulatorDevice, {
          signal: controller.signal,
          homeDir: tempHome,
          env: {},
          minIntervalMs: 0,
          onFrame: (frame) => {
            frames.push(frame);
            resolve();
          },
          onStatus: (status) => {
            statuses.push(status);
          },
        });
      });

      await gotFirstFrame;
      await handle.stop();
      assert.equal(seenAuth, "Bearer secret-emu-token");
      assert.equal(frames.length, 1);
      assert.equal(frames[0]!.mime, "image/png");
      assert.equal(frames[0]!.width, 720);
      assert.equal(frames[0]!.height, 1280);
      assert.ok(statuses.includes("streaming"));
    } finally {
      for (const sess of activeSessions) sess.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(tempHome, { recursive: true, force: true });
    }
  });

  it("captures iOS Simulator simctl screenshots via a private temp file and cleans up on stop and failure", async () => {
    const tempBin = mkdtempSync(join(tmpdir(), "lusor-simctl-test-"));
    const jpegFixture = join(tempBin, "fixture.jpg");
    const argsLog = join(tempBin, "args.log");
    const failMarker = join(tempBin, "fail.mode");
    const fakeXcrun = join(tempBin, "xcrun");
    const udid = ["1".repeat(8), "1".repeat(4), "1".repeat(4), "1".repeat(4), "1".repeat(12)].join("-");
    const dashInCwd = join(process.cwd(), "-");
    const hadDashBefore = existsSync(dashInCwd);

    writeFileSync(jpegFixture, makeMinimalJpeg(390, 844));
    writeFileSync(
      fakeXcrun,
      [
        "#!/bin/sh",
        `printf '%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n' "$1" "$2" "$3" "$4" "$5" "$6" >> ${JSON.stringify(argsLog)}`,
        'out="$6"',
        'if [ "$out" = "-" ]; then exit 99; fi',
        `if [ -f ${JSON.stringify(failMarker)} ]; then`,
        '  printf "corrupt" > "$out"',
        "  exit 1",
        "fi",
        `cp ${JSON.stringify(jpegFixture)} "$out"`,
      ].join("\n") + "\n",
    );
    chmodSync(fakeXcrun, 0o755);

    const simDevice: LocalStreamDevice = {
      id: `sim:${udid}`,
      name: "iPhone 16 Pro",
      platform: "ios",
      mode: "local",
      kind: "ios_simulator",
      route: "simctl",
      connected: true,
      state: "ready",
      udid,
    };

    try {
      const controller = new AbortController();
      const frames: CapturedFrame[] = [];
      const statuses: string[] = [];
      let handle!: ReturnType<typeof startLocalFrameStream>;
      const gotFrame = new Promise<void>((resolve) => {
        handle = startLocalFrameStream(simDevice, {
          signal: controller.signal,
          env: { PATH: `${tempBin}:/usr/bin:/bin` },
          minIntervalMs: 0,
          onFrame: (frame) => {
            frames.push(frame);
            resolve();
          },
          onStatus: (status) => {
            statuses.push(status);
          },
        });
      });

      await gotFrame;
      await handle.stop();

      assert.equal(frames.length >= 1, true);
      assert.equal(frames[0]!.mime, "image/jpeg");
      assert.equal(frames[0]!.width, 390);
      assert.equal(frames[0]!.height, 844);
      assert.ok(statuses.includes("streaming"));
      assert.equal(existsSync(dashInCwd), hadDashBefore);

      const successLines = readFileSync(argsLog, "utf8").trim().split("\n").filter(Boolean);
      assert.ok(successLines.length >= 1);
      const successTempDirs = new Set<string>();
      for (const line of successLines) {
        const parts = line.split("\t");
        assert.deepEqual(parts.slice(0, 5), ["simctl", "io", udid, "screenshot", "--type=jpeg"]);
        const outPath = parts[5]!;
        assert.notEqual(outPath, "-");
        assert.equal(basename(outPath), "frame.jpg");
        const dir = dirname(outPath);
        assert.ok(basename(dir).startsWith("lusor-simctl-"));
        successTempDirs.add(dir);
      }
      for (const dir of successTempDirs) {
        assert.equal(existsSync(dir), false, `Expected temp dir ${dir} to be removed after stop`);
      }

      writeFileSync(argsLog, "");
      writeFileSync(failMarker, "1");
      const failController = new AbortController();
      const failFrames: CapturedFrame[] = [];
      const failHandle = startLocalFrameStream(simDevice, {
        signal: failController.signal,
        env: { PATH: `${tempBin}:/usr/bin:/bin` },
        minIntervalMs: 0,
        onFrame: (frame) => {
          failFrames.push(frame);
        },
      });

      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline) {
        const logged = readFileSync(argsLog, "utf8").trim();
        if (logged.length > 0) break;
        await new Promise((r) => setTimeout(r, 15));
      }
      await failHandle.stop();

      assert.equal(failFrames.length, 0);
      assert.equal(existsSync(dashInCwd), hadDashBefore);
      const failLines = readFileSync(argsLog, "utf8").trim().split("\n").filter(Boolean);
      assert.ok(failLines.length >= 1);
      for (const line of failLines) {
        const outPath = line.split("\t")[5]!;
        assert.notEqual(outPath, "-");
        assert.equal(existsSync(outPath), false, `Expected failed frame ${outPath} to be removed`);
        assert.equal(existsSync(dirname(outPath)), false, `Expected temp dir ${dirname(outPath)} to be removed on failure`);
      }
    } finally {
      rmSync(tempBin, { recursive: true, force: true });
    }
  });
});
