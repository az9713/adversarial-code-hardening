# Developer Guide: Adversarial Code Hardening

## Welcome

Welcome to the Adversarial Code Hardening project! This guide is written specifically for developers with experience in **C, C++, or Java** who are **new to web development**, JavaScript/TypeScript, and the modern web stack.

**What is this application?**

Two Claude Code CLI instances communicate through a WebSocket loop. One builds code, the other attacks it. A server orchestrates the conversation. You (the human) referee through a browser UI.

**What you'll learn:**

- JavaScript/TypeScript fundamentals from a compiled-language perspective
- How Node.js/Bun work (think: runtime = JVM for JavaScript)
- React component architecture (declarative UI instead of imperative)
- WebSocket bidirectional communication (persistent TCP-like connections)
- The NDJSON protocol used by Claude Code CLI
- How to navigate and extend this specific codebase

## Prerequisites

Before you begin, install:

- **Bun**: Fast JavaScript runtime (alternative to Node.js) — [bun.sh](https://bun.sh)
- **Claude Code CLI**: `bun install -g @anthropic-ai/claude-code` or via npm/homebrew
- **Git**: Version control
- **VS Code** (recommended): Has excellent TypeScript/React support

Verify installation:

```bash
bun --version      # Should show v1.x.x
claude --version   # Should show 2.x.x
git --version
```
