// Parallel dev runner: starts Bun server + Vite dev server

const server = Bun.spawn(["bun", "run", "server/index.ts"], {
  stdio: ["inherit", "inherit", "inherit"],
  env: process.env,
});

const vite = Bun.spawn(["bunx", "vite"], {
  stdio: ["inherit", "inherit", "inherit"],
  env: process.env,
});

function cleanup() {
  console.log("\n[dev] Shutting down...");
  server.kill();
  vite.kill();
  process.exit(0);
}

process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);

// Wait for both
await Promise.all([server.exited, vite.exited]);
export {};
