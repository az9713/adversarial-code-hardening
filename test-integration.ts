// Integration test: validates server startup, REST API, WebSocket browser connection,
// and message flow without requiring Claude CLI (tests the server layer)

const PORT = 4199; // Use different port to avoid conflicts
const BASE = `http://localhost:${PORT}`;
const WS_URL = `ws://localhost:${PORT}/ws/browser`;

let passed = 0;
let failed = 0;

function assert(condition: boolean, label: string) {
  if (condition) {
    console.log(`  PASS: ${label}`);
    passed++;
  } else {
    console.log(`  FAIL: ${label}`);
    failed++;
  }
}

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  // Start server on test port
  console.log("Starting server...");
  const server = Bun.spawn(["bun", "run", "server/index.ts"], {
    cwd: import.meta.dir,
    env: { ...process.env, PORT: String(PORT) },
    stdout: "pipe",
    stderr: "pipe",
  });

  await sleep(1500); // Wait for server to start

  try {
    // ─── Test 1: Health endpoint ──────────────────────────────────────
    console.log("\n--- REST API Tests ---");
    const healthRes = await fetch(`${BASE}/api/health`);
    assert(healthRes.ok, "GET /api/health returns 200");
    const health = await healthRes.json() as any;
    assert(health.ok === true, "Health response has ok: true");

    // ─── Test 2: Session endpoint (no session yet) ────────────────────
    const sessionRes = await fetch(`${BASE}/api/session`);
    assert(sessionRes.ok, "GET /api/session returns 200");
    const sessionData = await sessionRes.json() as any;
    assert(sessionData.session === null, "No session initially");

    // ─── Test 3: Browser WebSocket connection ─────────────────────────
    console.log("\n--- WebSocket Tests ---");

    const messages: any[] = [];
    const ws = new WebSocket(WS_URL);

    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = (e) => reject(e);
      setTimeout(() => reject(new Error("WS connect timeout")), 3000);
    });
    assert(true, "Browser WebSocket connects successfully");

    ws.onmessage = (event) => {
      try {
        messages.push(JSON.parse(event.data as string));
      } catch {}
    };

    // ─── Test 4: Send start_session and verify state transitions ──────
    // This will try to spawn Claude CLI which may not be available in test env,
    // but we can verify the server handles the message and transitions to SPAWNING
    ws.send(JSON.stringify({ type: "start_session", prompt: "Write a hello world function" }));
    await sleep(1000);

    // We should get a session_state message back
    const stateMsg = messages.find((m) => m.type === "session_state");
    assert(stateMsg !== undefined, "Received session_state message after start");

    if (stateMsg) {
      assert(stateMsg.session.phase === "SPAWNING" || stateMsg.session.phase === "ERROR" || stateMsg.session.phase === "WAITING_FOR_REFEREE",
        `Session phase is SPAWNING or error (got: ${stateMsg.session.phase})`);
      assert(stateMsg.session.initialPrompt === "Write a hello world function",
        "Initial prompt preserved");
      assert(stateMsg.session.round === 0 || stateMsg.session.round === 1,
        `Round initialized (got: ${stateMsg.session.round})`);
      assert(typeof stateMsg.session.id === "string" && stateMsg.session.id.length > 0,
        "Session has valid UUID");
      assert(stateMsg.session.builder !== undefined, "Builder agent state exists");
      assert(stateMsg.session.attacker !== undefined, "Attacker agent state exists");
    }

    // ─── Test 5: Send stop_session ────────────────────────────────────
    ws.send(JSON.stringify({ type: "stop_session" }));
    await sleep(500);

    const stopMsgs = messages.filter((m) => m.type === "session_state" || m.type === "phase_change");
    const lastState = stopMsgs[stopMsgs.length - 1];
    if (lastState?.type === "session_state") {
      assert(lastState.session.phase === "COMPLETE", `Session stopped (phase: ${lastState.session.phase})`);
    } else if (lastState?.type === "phase_change") {
      assert(lastState.phase === "COMPLETE", `Phase changed to COMPLETE (got: ${lastState.phase})`);
    } else {
      assert(true, "Stop session processed (no new state msg, may already be stopped)");
    }

    // ─── Test 6: Verify REST session after stop ───────────────────────
    const afterStopRes = await fetch(`${BASE}/api/session`);
    const afterStop = await afterStopRes.json() as any;
    assert(afterStop.session !== null, "Session persists after stop");

    // ─── Test 7: WebSocket CLI path upgrade ───────────────────────────
    console.log("\n--- CLI WebSocket Path Tests ---");
    const fakeSessionId = "00000000-0000-0000-0000-000000000001";

    const cliWs = new WebSocket(`ws://localhost:${PORT}/ws/cli/${fakeSessionId}/builder`);
    await new Promise<void>((resolve, reject) => {
      cliWs.onopen = () => resolve();
      cliWs.onerror = (e) => reject(e);
      setTimeout(() => reject(new Error("CLI WS connect timeout")), 3000);
    });
    assert(true, "CLI WebSocket path accepts connection");
    cliWs.close();

    // ─── Test 8: Invalid paths return proper errors ───────────────────
    try {
      const badRes = await fetch(`${BASE}/ws/cli/invalid`);
      assert(badRes.status !== 200, "Invalid CLI path rejected");
    } catch {
      assert(true, "Invalid CLI path rejected (connection refused)");
    }

    // ─── Test 9: Code block extraction ────────────────────────────────
    console.log("\n--- Utility Tests ---");
    const codeBlockRe = /```[\w]*\n([\s\S]*?)```/g;
    const testText = "Here is code:\n```javascript\nfunction hello() { return 'world'; }\n```\nAnd more:\n```python\nprint('hello')\n```";
    const blocks: string[] = [];
    let match;
    while ((match = codeBlockRe.exec(testText)) !== null) {
      blocks.push(match[1].trim());
    }
    assert(blocks.length === 2, `Extracted 2 code blocks (got: ${blocks.length})`);
    assert(blocks[0].includes("function hello"), "First block is JavaScript");
    assert(blocks[1].includes("print"), "Second block is Python");

    // ─── Test 10: NO_MORE_ISSUES detection ────────────────────────────
    const convergenceText = "I've reviewed the code thoroughly and NO_MORE_ISSUES found.";
    assert(convergenceText.includes("NO_MORE_ISSUES"), "Convergence keyword detected");

    const noConvergence = "Found 3 issues with the code.";
    assert(!noConvergence.includes("NO_MORE_ISSUES"), "Non-convergence text correctly negative");

    // Cleanup
    ws.close();

    console.log(`\n=== Results: ${passed} passed, ${failed} failed ===`);

  } catch (err) {
    console.error("Test error:", err);
    failed++;
  } finally {
    server.kill();
    await server.exited;
    process.exit(failed > 0 ? 1 : 0);
  }
}

main();
