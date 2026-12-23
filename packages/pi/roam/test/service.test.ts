import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LusorCloudClient } from "../lusor-client.ts";
import { createLusorService } from "../service.ts";

type RouteReply = { status?: number; body: unknown; headers?: Record<string, string> };

function makeCloudFetch(handler: (method: string, path: string, body: unknown, headers: Headers) => RouteReply): typeof fetch {
  return async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const rawBody = typeof init?.body === "string" && init.body.length > 0 ? JSON.parse(init.body) : undefined;
    const reply = handler(method, url.pathname, rawBody, new Headers(init?.headers));
    return new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { "content-type": "application/json", ...reply.headers },
    });
  };
}

describe("createLusorService handlers", () => {
  it("lists both cloud and local phones, preserves recovery steps, and survives partial failures", async () => {
    const service = createLusorService({
      env: { LUSOR_API_KEY: "key_123" },
      createClient: () =>
        new LusorCloudClient({
          apiKey: "key_123",
          baseUrl: "https://api.example.test",
          retryDelayMs: 1,
          fetchFn: makeCloudFetch((method, path) => {
            if (method === "GET" && path === "/v1/devices") {
              return {
                body: {
                  data: [
                    { id: "dev-1", name: "Studio iPhone", tier: "byod", connected: true, platform: "ios", pairedAt: "2026-12-01T00:00:00Z" },
                  ],
                },
              };
            }
            if (method === "GET" && path === "/v1/me") return { body: { data: { workspaceId: "ws-1" } } };
            if (method === "GET" && path === "/v1/workspaces/ws-1/devices/dev-1/occupancy") {
              return {
                body: {
                  data: {
                    active: { sessionId: "sess-9", startedAt: "2026-12-21T00:00:00Z", agentName: "Agent", source: { label: "API" } },
                    queue: [],
                  },
                },
              };
            }
            return { status: 404, body: { error: "not_found" } };
          }),
        }),
      runLocal: async () => ({
        failed: false,
        body: [
          { serial: "192.168.1.50:5555", state: "device", platform: "android", model: "Pixel 9" },
          { serial: "USB123", state: "unauthorized", platform: "android" },
        ],
      }),
    });

    const listed = await service.devices({ action: "list" });
    assert.equal(listed.phones?.length, 3);
    assert.equal(listed.phones?.[0]?.id, "dev-1");
    assert.equal(listed.phones?.[0]?.mode, "cloud");
    assert.equal(listed.phones?.[1]?.id, "192.168.1.50:5555");
    assert.equal(listed.phones?.[1]?.state, "ready");
    assert.ok(listed.phones?.[2]?.nextStep?.includes("authorization prompt"));

    const occ = await service.devices({ action: "occupancy", device_id: "dev-1", mode: "cloud" });
    assert.equal(occ.free, false);
    assert.equal(occ.active?.taskId, "sess-9");

    const degraded = createLusorService({
      env: { LUSOR_API_KEY: "key_123" },
      createClient: () =>
        new LusorCloudClient({
          apiKey: "key_123",
          baseUrl: "https://api.example.test",
          retryDelayMs: 1,
          fetchFn: makeCloudFetch(() => ({ status: 401, body: { error: "unauthorized", message: "bad key" } })),
        }),
      runLocal: async () => ({
        failed: false,
        body: [{ serial: "emulator-5554", state: "device", platform: "android" }],
      }),
    });
    const partial = await degraded.devices({});
    assert.ok(partial.cloudError?.includes("401"));
    assert.equal(partial.phones?.length, 1);
    assert.equal(partial.phones?.[0]?.id, "emulator-5554");
  });

  it("handles interact direct turns, stale_ref recovery, stop, and local CLI invocations", async () => {
    let pollCount = 0;
    const stalePayload = [
      { type: "state", ok: true },
      {
        type: "tap",
        code: "stale_ref",
        ref: "e0",
        expectedSeq: 1,
        currentSeq: 2,
        screen: { seq: 2, elements: [{ ref: "e0", text: "Continue" }] },
      },
    ];
    const cloudService = createLusorService({
      env: { LUSOR_API_KEY: "key_123" },
      pollIntervalMs: 1,
      createClient: () =>
        new LusorCloudClient({
          apiKey: "key_123",
          baseUrl: "https://api.example.test",
          retryDelayMs: 1,
          fetchFn: makeCloudFetch((method, path) => {
            if (method === "POST" && path === "/v1/interact") return { body: { id: "interact-1" } };
            if (method === "GET" && path === "/v1/interact/interact-1") {
              pollCount++;
              if (pollCount === 1) return { body: { status: "processing", output: null, error: null } };
              return {
                body: { status: "failed", output: JSON.stringify(stalePayload), error: "stale_ref: screen changed" },
                headers: { "x-lusor-interact-output-kind": "direct" },
              };
            }
            if (method === "POST" && path === "/v1/interact/interact-1/stop") {
              return { body: { id: "interact-1", status: "stopped", sessionDurationMs: 12_000, creditsBilled: 2 } };
            }
            return { status: 404, body: { error: "not_found" } };
          }),
        }),
    });

    const stale = await cloudService.interact({
      direct: [{ type: "state" }, { type: "tap", ref: "e0", seq: 1 }],
    });
    assert.equal(stale.status, "failed");
    assert.ok(stale.summary.includes("stale_ref"));
    assert.ok(stale.summary.includes("seq 2"));

    const stopped = await cloudService.interact({ id: "interact-1", stop: true });
    assert.equal(stopped.status, "stopped");
    assert.equal(stopped.sessionSeconds, 12);

    const seenArgs: string[][] = [];
    const localService = createLusorService({
      env: {},
      runLocal: async (args) => {
        seenArgs.push(args);
        return {
          failed: false,
          body: { id: "local-77", status: "completed", output: '{"seq":1,"elements":[{"ref":"e0"}]}', outputKind: "direct" },
        };
      },
    });
    const localTurn = await localService.interact({
      url: "app://settings",
      direct: [{ type: "state" }],
      wda_url: "http://127.0.0.1:8100",
    });
    assert.equal(localTurn.id, "local-77");
    assert.ok(seenArgs[0]?.includes("--wda-url=http://127.0.0.1:8100"));
    assert.ok(seenArgs[0]?.includes('--direct=[{"type":"state"}]'));
  });

  it("handles agent start, HITL reply, secret question blocking, stop, and local run", async () => {
    let hitlKind = "choice";
    const service = createLusorService({
      env: { LUSOR_API_KEY: "key_123" },
      pollIntervalMs: 1,
      createClient: () =>
        new LusorCloudClient({
          apiKey: "key_123",
          baseUrl: "https://api.example.test",
          retryDelayMs: 1,
          fetchFn: makeCloudFetch((method, path) => {
            if (method === "POST" && path === "/v1/agent") return { body: { id: "ag-1" } };
            if (method === "GET" && path === "/v1/agent/ag-1") {
              return { body: { status: "awaiting_human", error: null, data: null } };
            }
            if (method === "GET" && path === "/v1/sessions/ag-1/events") {
              return {
                body: {
                  data: [
                    {
                      type: "hitl_requested",
                      data: { correlation_id: "corr-1", kind: hitlKind, question: "Pick size", options: ["M", "L"] },
                    },
                  ],
                },
              };
            }
            if (method === "POST" && path === "/v1/sessions/ag-1/hitl") {
              return { body: { data: { idempotent: false } } };
            }
            if (method === "POST" && path === "/v1/sessions/ag-1/stop") {
              return { body: { status: "stopping", reason: "user" } };
            }
            return { status: 404, body: { error: "not_found" } };
          }),
        }),
      runLocal: async () => ({ failed: false, body: { id: "local-ag", status: "completed", data: "iOS 18.2" } }),
    });

    const waiting = await service.agent({ prompt: "Check size" });
    assert.equal(waiting.status, "awaiting_human");
    assert.equal(waiting.question?.secret, false);
    assert.deepEqual(waiting.question?.options, ["M", "L"]);

    const replied = await service.agent({ action: "reply", id: "ag-1", reply: "M" });
    assert.equal(replied.status, "processing");

    hitlKind = "2fa";
    await assert.rejects(() => service.agent({ action: "reply", id: "ag-1", reply: "123456" }), /Lusor app/);

    const stopped = await service.agent({ action: "stop", id: "ag-1" });
    assert.equal(stopped.status, "stopping");

    const localRun = await service.agent({ prompt: "Read OS version", mode: "local" });
    assert.equal(localRun.output, "iOS 18.2");
    await assert.rejects(() => service.agent({ prompt: "Read", mode: "local", max_credits: 5 }), /Lusor Cloud only/);
  });

  it("handles scrape, crawl pagination, map, and search", async () => {
    const service = createLusorService({
      env: { LUSOR_API_KEY: "key_123" },
      pollIntervalMs: 1,
      crawlPollIntervalMs: 1,
      createClient: () =>
        new LusorCloudClient({
          apiKey: "key_123",
          baseUrl: "https://api.example.test",
          retryDelayMs: 1,
          fetchFn: makeCloudFetch((method, path) => {
            if (method === "POST" && path === "/v1/scrape") return { body: { id: "sc-1" } };
            if (method === "GET" && path === "/v1/scrape/sc-1") {
              return {
                body: {
                  status: "completed",
                  error: null,
                  markdown: "# About\n- **Model**: iPhone 16",
                  json: { model: "iPhone 16" },
                  metadata: { scrapeId: "sc-1", url: "app://settings/general/about", title: "About", screensRead: 1, reachedEnd: true, creditsUsed: 3 },
                },
              };
            }
            if (method === "POST" && path === "/v1/crawl") return { body: { id: "cr-1" } };
            if (method === "GET" && path === "/v1/crawl/cr-1") {
              return {
                body: {
                  id: "cr-1",
                  status: "completed",
                  completed: 2,
                  total: 2,
                  creditsUsed: 4,
                  error: null,
                  data: [
                    { markdown: "# General", metadata: { url: "app://settings/general", title: "General", depth: 0, screensRead: 1, reachedEnd: true } },
                    { markdown: "# About", metadata: { url: "app://settings/general/about", title: "About", depth: 1, screensRead: 1, reachedEnd: true } },
                  ],
                },
              };
            }
            if (method === "POST" && path === "/v1/map") {
              return {
                body: {
                  links: [{ url: "app://settings/general/about", title: "About" }],
                  coverage: { recorded: 1, base: 10 },
                },
              };
            }
            if (method === "POST" && path === "/v1/search") return { body: { id: "sr-1" } };
            if (method === "GET" && path === "/v1/search/sr-1") {
              return {
                body: {
                  status: "completed",
                  videos: [{ handle: "@creator", caption: "Demo clip", likes: "1.2K", scenes: ["opening"] }],
                  metadata: { creditsUsed: 5 },
                },
              };
            }
            return { status: 404, body: { error: "not_found" } };
          }),
        }),
      runLocal: async (args) => {
        if (args[0] === "crawl") {
          return {
            failed: false,
            body: {
              id: "local-cr-1",
              status: "completed",
              completed: 2,
              total: 2,
              creditsUsed: 0,
              data: [
                { markdown: "p0", metadata: { url: "app://settings", depth: 0, screensRead: 1, reachedEnd: true } },
                { markdown: "p1", metadata: { url: "app://settings/wifi", depth: 1, screensRead: 1, reachedEnd: true } },
              ],
            },
          };
        }
        return { failed: false, body: { status: "completed", markdown: "# Local" } };
      },
    });

    const scraped = await service.scrape({ url: "app://settings/general/about", schema: { type: "object" } });
    assert.deepEqual(scraped.json, { model: "iPhone 16" });
    assert.equal(scraped.creditsUsed, 3);

    const crawled = await service.crawl({ url: "app://settings/general" });
    assert.equal(crawled.pages?.length, 2);
    const paged = await service.crawl({ id: "cr-1", offset: 1 });
    assert.equal(paged.pages?.length, 1);
    assert.equal(paged.pages?.[0]?.url, "app://settings/general/about");

    const localCrawl = await service.crawl({ url: "app://settings", mode: "local" });
    assert.equal(localCrawl.id, "local-cr-1");
    const localPage2 = await service.crawl({ id: "local-cr-1", offset: 1, mode: "local" });
    assert.equal(localPage2.pages?.[0]?.url, "app://settings/wifi");

    const mapped = await service.map({ url: "app://settings", search: "about" });
    assert.equal(mapped.links.length, 1);
    await assert.rejects(() => service.map({ url: "app://settings", mode: "local" }), /Lusor Cloud only/);

    const searched = await service.search({ app: "tiktok", query: "espresso" });
    assert.equal(searched.videos?.[0]?.handle, "@creator");
    await assert.rejects(() => service.search({ app: "tiktok", query: "espresso", mode: "local" }), /Lusor Cloud only/);
  });

  it("handles account actions and returns zero-API dashboard handoffs for phone purchases, removal, and wipes", async () => {
    let seenIdempotencyKey: string | null = null;
    let fetchCalls = 0;

    const service = createLusorService({
      env: { LUSOR_API_KEY: "key_123" },
      createClient: () =>
        new LusorCloudClient({
          apiKey: "key_123",
          baseUrl: "https://api.example.test",
          retryDelayMs: 1,
          fetchFn: makeCloudFetch((method, path, _body, headers) => {
            fetchCalls += 1;
            if (method === "GET" && path === "/v1/me") return { body: { data: { workspaceId: "ws-1" } } };
            if (method === "GET" && path === "/v1/billing/plan") return { body: { data: { plan: "pro", creditsRemaining: 420 } } };
            if (method === "GET" && path === "/v1/workspaces/ws-1") return { body: { data: { workspaceId: "ws-1", name: "Main" } } };
            if (method === "GET" && path === "/v1/catalog/apps") {
              return { body: { data: [{ package: "com.instagram.android", display_name: "Instagram", category: "Social" }] } };
            }
            if (method === "GET" && path === "/v1/workspaces/ws-1/devices/cloud-1/installs") {
              return { body: { data: [{ package: "com.instagram.android", status: "installed", updated_at: "2026-12-21T00:00:00Z" }] } };
            }
            if (method === "POST" && path === "/v1/workspaces/ws-1/devices/cloud-1/installs") {
              seenIdempotencyKey = headers.get("idempotency-key");
              return { body: { data: { package: "com.instagram.android", status: "queued", updated_at: "2026-12-21T00:01:00Z" } } };
            }
            return { status: 404, body: { error: "not_found" } };
          }),
        }),
    });

    const connect = await service.account({ action: "connect_phone", platform: "android" });
    assert.equal(connect.link, "https://lusor.ai/android");
    assert.equal(fetchCalls, 0);

    const bal = await service.account({ action: "balance" });
    assert.equal(bal.plan, "pro");
    assert.equal(bal.creditsRemaining, 420);
    assert.equal(bal.workspaceName, "Main");

    const cat = await service.account({ action: "catalog", search: "insta" });
    assert.equal(cat.apps?.length, 1);

    const installs = await service.account({ action: "installs", device_id: "cloud-1" });
    assert.equal(installs.installs?.[0]?.status, "installed");

    const installed = await service.account({ action: "install_app", device_id: "cloud-1", app_id: "Instagram" });
    assert.equal(installed.installs?.[0]?.package, "com.instagram.android");
    assert.ok(seenIdempotencyKey);

    const callsBeforeHandoffs = fetchCalls;
    for (const action of ["add_phone", "remove_phone", "wipe_phone"] as const) {
      const result = await service.account({ action, device_id: "cloud-1" });
      assert.equal(result.action, action);
      assert.equal(result.applied, false);
      assert.equal(result.link, "https://app.lusor.ai/devices");
      assert.ok(result.summary.includes("https://app.lusor.ai/devices"));
      assert.ok(result.summary.includes("Nothing was purchased, removed, or wiped."));
    }
    assert.equal(fetchCalls, callsBeforeHandoffs);
  });

  it("never constructs a cloud client for add_phone, remove_phone, or wipe_phone", async () => {
    const service = createLusorService({
      env: {},
      createClient: () => {
        throw new Error("createClient must not be called for dashboard handoffs");
      },
    });

    for (const action of ["add_phone", "remove_phone", "wipe_phone"] as const) {
      const result = await service.account({ action });
      assert.equal(result.applied, false);
      assert.equal(result.link, "https://app.lusor.ai/devices");
    }
  });

  it("resolves dynamic env per call and supports scoped withCloudClient overrides", async () => {
    let activeEnv: Record<string, string | undefined> = { LUSOR_API_KEY: "env_key", LUSOR_API_URL: "https://env.example.test" };
    const seenKeys: string[] = [];
    const seenUrls: string[] = [];

    const service = createLusorService({
      resolveEnv: () => activeEnv,
      createClient: (env) =>
        new LusorCloudClient({
          apiKey: env?.LUSOR_API_KEY,
          baseUrl: env?.LUSOR_API_URL,
          retryDelayMs: 1,
          fetchFn: makeCloudFetch((_method, path, _body, headers) => {
            seenKeys.push(headers.get("x-api-key") ?? "");
            seenUrls.push(env?.LUSOR_API_URL ?? "");
            if (path === "/v1/devices") return { body: { data: [] } };
            return { status: 404, body: { error: "not_found" } };
          }),
        }),
      runLocal: async () => ({ failed: false, body: [] }),
    });

    await service.devices({ action: "list" });
    activeEnv = { LUSOR_API_KEY: "shell_key", LUSOR_API_URL: "https://shell.example.test" };
    await service.devices({ action: "list" });
    await service.devices(
      { action: "list" },
      {
        runtime: {
          env: {},
          hasCloudApiKey: true,
          withCloudClient: async (fn) =>
            fn(
              new LusorCloudClient({
                apiKey: "saved_vault_key",
                baseUrl: "https://saved.example.test",
                retryDelayMs: 1,
                fetchFn: makeCloudFetch((_method, path, _body, headers) => {
                  seenKeys.push(headers.get("x-api-key") ?? "");
                  seenUrls.push("https://saved.example.test");
                  if (path === "/v1/devices") return { body: { data: [] } };
                  return { status: 404, body: { error: "not_found" } };
                }),
              }),
            ),
        },
      },
    );

    assert.deepEqual(seenKeys, ["env_key", "shell_key", "saved_vault_key"]);
    assert.deepEqual(seenUrls, ["https://env.example.test", "https://shell.example.test", "https://saved.example.test"]);
  });

  it("uses the adaptive polling schedule for interact when pollIntervalMs is omitted", async () => {
    const delays: number[] = [];
    let clock = 1_000;
    let pollCount = 0;

    const service = createLusorService({
      env: { LUSOR_API_KEY: "key_123" },
      now: () => clock,
      sleep: async (ms) => {
        delays.push(ms);
        clock += ms;
      },
      createClient: () =>
        new LusorCloudClient({
          apiKey: "key_123",
          baseUrl: "https://api.example.test",
          retryDelayMs: 1,
          fetchFn: makeCloudFetch((method, path) => {
            if (method === "POST" && path === "/v1/interact") return { body: { id: "int-adaptive" } };
            if (method === "GET" && path === "/v1/interact/int-adaptive") {
              pollCount += 1;
              if (pollCount <= 5) return { body: { status: "processing", output: null, error: null } };
              return {
                body: { status: "completed", output: '{"seq":1,"elements":[]}', error: null },
                headers: { "x-lusor-interact-output-kind": "direct" },
              };
            }
            return { status: 404, body: { error: "not_found" } };
          }),
        }),
    });

    const result = await service.interact({ direct: [{ type: "state" }], wait_seconds: 30 });
    assert.equal(result.status, "completed");
    assert.deepEqual(delays, [250, 500, 1_000, 2_000, 2_000]);
  });

  it("uses the adaptive polling schedule for agent and scrape when pollIntervalMs is omitted", async () => {
    const agentDelays: number[] = [];
    let agentClock = 1_000;
    let agentPolls = 0;

    const agentService = createLusorService({
      env: { LUSOR_API_KEY: "key_123" },
      now: () => agentClock,
      sleep: async (ms) => {
        agentDelays.push(ms);
        agentClock += ms;
      },
      createClient: () =>
        new LusorCloudClient({
          apiKey: "key_123",
          baseUrl: "https://api.example.test",
          retryDelayMs: 1,
          fetchFn: makeCloudFetch((method, path) => {
            if (method === "POST" && path === "/v1/agent") return { body: { id: "ag-adaptive" } };
            if (method === "GET" && path === "/v1/agent/ag-adaptive") {
              agentPolls += 1;
              if (agentPolls <= 5) return { body: { status: "processing", error: null, data: null } };
              return { body: { status: "completed", error: null, data: "done" } };
            }
            return { status: 404, body: { error: "not_found" } };
          }),
        }),
    });

    const agentResult = await agentService.agent({ prompt: "Check status", wait_seconds: 30 });
    assert.equal(agentResult.status, "completed");
    assert.deepEqual(agentDelays, [500, 1_000, 2_000, 3_000, 3_000]);

    const scrapeDelays: number[] = [];
    let scrapeClock = 1_000;
    let scrapePolls = 0;

    const scrapeService = createLusorService({
      env: { LUSOR_API_KEY: "key_123" },
      now: () => scrapeClock,
      sleep: async (ms) => {
        scrapeDelays.push(ms);
        scrapeClock += ms;
      },
      createClient: () =>
        new LusorCloudClient({
          apiKey: "key_123",
          baseUrl: "https://api.example.test",
          retryDelayMs: 1,
          fetchFn: makeCloudFetch((method, path) => {
            if (method === "POST" && path === "/v1/scrape") return { body: { id: "sc-adaptive" } };
            if (method === "GET" && path === "/v1/scrape/sc-adaptive") {
              scrapePolls += 1;
              if (scrapePolls <= 5) return { body: { status: "processing", error: null } };
              return {
                body: {
                  status: "completed",
                  error: null,
                  markdown: "# Screen",
                  metadata: { scrapeId: "sc-adaptive", url: "app://settings", screensRead: 1, reachedEnd: true },
                },
              };
            }
            return { status: 404, body: { error: "not_found" } };
          }),
        }),
    });

    const scrapeResult = await scrapeService.scrape({ url: "app://settings", wait_seconds: 30 });
    assert.equal(scrapeResult.status, "completed");
    assert.deepEqual(scrapeDelays, [500, 1_000, 2_000, 3_000, 3_000]);
  });

  it("uses the fixed pollIntervalMs override, clamps to remaining wait budget, and respects abort", async () => {
    const fixedDelays: number[] = [];
    let clock = 0;
    let polls = 0;

    const fixedService = createLusorService({
      env: { LUSOR_API_KEY: "key_123" },
      pollIntervalMs: 400,
      now: () => clock,
      sleep: async (ms) => {
        fixedDelays.push(ms);
        clock += ms;
      },
      createClient: () =>
        new LusorCloudClient({
          apiKey: "key_123",
          baseUrl: "https://api.example.test",
          retryDelayMs: 1,
          fetchFn: makeCloudFetch((method, path) => {
            if (method === "POST" && path === "/v1/interact") return { body: { id: "int-fixed" } };
            if (method === "GET" && path === "/v1/interact/int-fixed") {
              polls += 1;
              return { body: { status: "processing", output: null, error: null } };
            }
            return { status: 404, body: { error: "not_found" } };
          }),
        }),
    });

    const timedOut = await fixedService.interact({ direct: [{ type: "state" }], wait_seconds: 1 });
    assert.equal(timedOut.finished, false);
    assert.equal(polls, 3);
    assert.deepEqual(fixedDelays, [400, 400, 200]);

    const controller = new AbortController();
    const abortDelays: number[] = [];
    const abortService = createLusorService({
      env: { LUSOR_API_KEY: "key_123" },
      now: () => 0,
      sleep: async (ms, signal) => {
        abortDelays.push(ms);
        controller.abort();
        assert.equal(signal?.aborted, true);
      },
      createClient: () =>
        new LusorCloudClient({
          apiKey: "key_123",
          baseUrl: "https://api.example.test",
          retryDelayMs: 1,
          fetchFn: makeCloudFetch((method, path) => {
            if (method === "POST" && path === "/v1/interact") return { body: { id: "int-abort" } };
            if (method === "GET" && path === "/v1/interact/int-abort") {
              return { body: { status: "processing", output: null, error: null } };
            }
            return { status: 404, body: { error: "not_found" } };
          }),
        }),
    });

    const aborted = await abortService.interact({ direct: [{ type: "state" }], wait_seconds: 30 }, controller.signal);
    assert.equal(aborted.finished, false);
    assert.deepEqual(abortDelays, [250]);
  });
});
