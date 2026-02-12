import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { HardenSession, AgentMessage } from "./types.js";

const CODE_BLOCK_RE = /```(\w*)\n([\s\S]*?)```/g;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

interface TextSegment {
  type: "prose" | "code";
  content: string;
  language?: string;
}

function parseTextSegments(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  const re = new RegExp(CODE_BLOCK_RE.source, "g");
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(text)) !== null) {
    // Prose before code block
    if (match.index > lastIndex) {
      const prose = text.slice(lastIndex, match.index).trim();
      if (prose) segments.push({ type: "prose", content: prose });
    }
    segments.push({
      type: "code",
      content: match[2].trim(),
      language: match[1] || undefined,
    });
    lastIndex = match.index + match[0].length;
  }

  // Trailing prose
  const trailing = text.slice(lastIndex).trim();
  if (trailing) segments.push({ type: "prose", content: trailing });

  return segments;
}

function renderProse(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p.trim())}</p>`)
    .filter((p) => p !== "<p></p>")
    .join("\n");
}

function renderCodeBlock(code: string, language?: string): string {
  const langLabel = language
    ? `<span class="code-lang">${escapeHtml(language)}</span>`
    : "";
  return `<div class="code-block">${langLabel}<pre><code>${escapeHtml(code)}</code></pre></div>`;
}

function renderMessage(msg: AgentMessage): string {
  const roleClass = msg.role === "builder" ? "builder" : "attacker";
  const roleLabel = msg.role === "builder" ? "BUILDER" : "ATTACKER";
  const time = new Date(msg.timestamp).toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const segments = parseTextSegments(msg.text);
  const body = segments
    .map((seg) =>
      seg.type === "prose"
        ? renderProse(seg.content)
        : renderCodeBlock(seg.content, seg.language)
    )
    .join("\n");

  return `
    <div class="turn ${roleClass}">
      <div class="turn-header">
        <span class="role-badge ${roleClass}">${roleLabel}</span>
        <span class="turn-time">${time}</span>
      </div>
      <div class="turn-body">${body}</div>
    </div>`;
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

export function generateHtmlReport(session: HardenSession): string {
  // Merge all messages, sort by round then builder-first
  const allMessages = [...session.builder.messages, ...session.attacker.messages].sort(
    (a, b) => {
      if (a.round !== b.round) return a.round - b.round;
      // Builder before attacker within same round
      if (a.role === "builder" && b.role === "attacker") return -1;
      if (a.role === "attacker" && b.role === "builder") return 1;
      return a.timestamp - b.timestamp;
    }
  );

  // Group by round
  const rounds = new Map<number, AgentMessage[]>();
  for (const msg of allMessages) {
    if (!rounds.has(msg.round)) rounds.set(msg.round, []);
    rounds.get(msg.round)!.push(msg);
  }

  const totalRounds = rounds.size;

  // Build round sections
  let roundsHtml = "";
  for (const [roundNum, messages] of rounds) {
    const turnsHtml = messages.map(renderMessage).join("\n");
    roundsHtml += `
    <div class="round">
      <div class="round-header">
        <span class="round-label">Round ${roundNum}</span>
        <span class="round-divider"></span>
      </div>
      ${turnsHtml}
    </div>`;
  }

  // Summary table
  let summaryRows = "";
  for (const [roundNum, messages] of rounds) {
    const builderMsg = messages.find((m) => m.role === "builder");
    const attackerMsg = messages.find((m) => m.role === "attacker");
    const builderBlocks = builderMsg?.codeBlocks.length ?? 0;
    const attackerBlocks = attackerMsg?.codeBlocks.length ?? 0;
    const converged = attackerMsg?.text.includes("NO_MORE_ISSUES") ? "Yes" : "No";
    summaryRows += `
      <tr>
        <td>${roundNum}</td>
        <td>${builderBlocks} code block${builderBlocks !== 1 ? "s" : ""}</td>
        <td>${attackerBlocks} code block${attackerBlocks !== 1 ? "s" : ""}</td>
        <td>${converged}</td>
      </tr>`;
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Session Report — ${escapeHtml(session.initialPrompt.slice(0, 60))}</title>
<style>
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif;
    background: #0a0a0a;
    color: #d4d4d4;
    line-height: 1.6;
    padding: 2rem;
    max-width: 900px;
    margin: 0 auto;
  }
  a { color: #60a5fa; }

  /* Header */
  .header {
    border-bottom: 1px solid #262626;
    padding-bottom: 1.5rem;
    margin-bottom: 2rem;
  }
  .header h1 {
    font-size: 1.25rem;
    color: #f5f5f5;
    margin-bottom: 0.5rem;
  }
  .header .prompt {
    font-size: 0.95rem;
    color: #a3a3a3;
    background: #171717;
    border: 1px solid #262626;
    border-radius: 6px;
    padding: 0.75rem 1rem;
    margin-bottom: 1rem;
    white-space: pre-wrap;
  }
  .meta {
    display: flex;
    gap: 1.5rem;
    flex-wrap: wrap;
    font-size: 0.8rem;
    color: #737373;
  }
  .meta span { display: flex; align-items: center; gap: 0.35rem; }

  /* Rounds */
  .round { margin-bottom: 2rem; }
  .round-header {
    display: flex;
    align-items: center;
    gap: 1rem;
    margin-bottom: 1rem;
  }
  .round-label {
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #737373;
    white-space: nowrap;
  }
  .round-divider {
    flex: 1;
    height: 1px;
    background: #262626;
  }

  /* Turns */
  .turn {
    border-left: 3px solid #404040;
    background: #111111;
    border-radius: 0 6px 6px 0;
    padding: 1rem 1.25rem;
    margin-bottom: 0.75rem;
  }
  .turn.builder {
    border-left-color: #3b82f6;
    background: #0c1426;
  }
  .turn.attacker {
    border-left-color: #ef4444;
    background: #1a0c0c;
  }
  .turn-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.75rem;
  }
  .role-badge {
    font-size: 0.65rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    padding: 0.15rem 0.5rem;
    border-radius: 3px;
    color: #fff;
  }
  .role-badge.builder { background: #1e40af; }
  .role-badge.attacker { background: #991b1b; }
  .turn-time {
    font-size: 0.7rem;
    color: #525252;
    font-family: monospace;
  }
  .turn-body p {
    margin-bottom: 0.6rem;
    font-size: 0.875rem;
    white-space: pre-wrap;
    word-wrap: break-word;
  }

  /* Code blocks */
  .code-block {
    position: relative;
    margin: 0.75rem 0;
  }
  .code-lang {
    position: absolute;
    top: 0;
    right: 0;
    font-size: 0.6rem;
    font-family: monospace;
    color: #525252;
    padding: 0.2rem 0.5rem;
    text-transform: lowercase;
  }
  pre {
    background: #0a0a0a;
    border: 1px solid #262626;
    border-radius: 4px;
    padding: 0.75rem 1rem;
    overflow-x: auto;
    font-size: 0.8rem;
    line-height: 1.5;
  }
  code {
    font-family: "Fira Code", "JetBrains Mono", "Cascadia Code", Consolas, monospace;
    color: #e5e5e5;
  }

  /* Summary table */
  .summary { margin-top: 2rem; }
  .summary h2 {
    font-size: 0.9rem;
    color: #a3a3a3;
    margin-bottom: 0.75rem;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.8rem;
  }
  th, td {
    text-align: left;
    padding: 0.5rem 0.75rem;
    border-bottom: 1px solid #1a1a1a;
  }
  th {
    color: #737373;
    font-weight: 600;
    text-transform: uppercase;
    font-size: 0.65rem;
    letter-spacing: 0.05em;
  }
  td { color: #a3a3a3; }

  .footer {
    margin-top: 3rem;
    padding-top: 1rem;
    border-top: 1px solid #262626;
    font-size: 0.7rem;
    color: #404040;
    text-align: center;
  }
</style>
</head>
<body>
  <div class="header">
    <h1>Adversarial Code Hardening — Session Report</h1>
    <div class="prompt">${escapeHtml(session.initialPrompt)}</div>
    <div class="meta">
      <span>Started: ${formatDate(session.createdAt)}</span>
      <span>Rounds: ${totalRounds}</span>
      <span>Cost: $${session.totalCostUsd.toFixed(4)}</span>
    </div>
  </div>

  ${roundsHtml}

  <div class="summary">
    <h2>Round Summary</h2>
    <table>
      <thead>
        <tr>
          <th>Round</th>
          <th>Builder Output</th>
          <th>Attacker Output</th>
          <th>Converged</th>
        </tr>
      </thead>
      <tbody>
        ${summaryRows}
      </tbody>
    </table>
  </div>

  <div class="footer">
    Generated by Adversarial Code Hardening Tool
  </div>
</body>
</html>`;
}

export async function saveReport(session: HardenSession): Promise<string> {
  const html = generateHtmlReport(session);
  const dir = join(process.cwd(), "sessions");
  await mkdir(dir, { recursive: true });

  const dateStr = new Date(session.createdAt)
    .toISOString()
    .replace(/[:.]/g, "-")
    .slice(0, 19);
  const slug = slugify(session.initialPrompt);
  const filename = `${dateStr}-${slug}.html`;
  const filepath = join(dir, filename);

  await writeFile(filepath, html, "utf-8");
  console.log(`[report] Saved session report to ${filepath}`);
  return filepath;
}
