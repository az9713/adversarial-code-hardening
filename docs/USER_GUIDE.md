# Adversarial Code Hardening — User Guide

**A step-by-step guide for non-technical users and developers new to this tool**

---

## Table of Contents

1. [What This Tool Does](#1-what-this-tool-does)
2. [Prerequisites](#2-prerequisites)
3. [Installation and Setup](#3-installation-and-setup)
4. [Starting the Application](#4-starting-the-application)
5. [Your First Session (Walkthrough)](#5-your-first-session-walkthrough)
6. [Understanding the UI](#6-understanding-the-ui)
7. [Referee Controls](#7-referee-controls)
8. [Session Reports](#8-session-reports)
9. [Ten Use Cases (Educational Examples)](#9-ten-use-cases-educational-examples)
10. [Tips and Best Practices](#10-tips-and-best-practices)
11. [Troubleshooting](#11-troubleshooting)
12. [Glossary](#12-glossary)

---

## 1. What This Tool Does

### Simple Explanation

Adversarial Code Hardening is a web application where two AI agents battle to make your code bulletproof:

- **Builder**: Writes code based on your instructions
- **Attacker**: Tries to break the Builder's code by finding vulnerabilities, bugs, and edge cases
- **You (Referee)**: Watch the battle in your browser and guide both agents when needed

Think of it like **"red team vs blue team" security testing on autopilot**. The Builder writes code, the Attacker writes exploit tests that expose problems, and the Builder fixes those bugs. This loop continues until the Attacker can't find any more issues.

### Real-World Analogy

Imagine you're building a castle. The Builder is your architect who designs the walls and gates. The Attacker is a siege engineer who finds weak points - maybe a wall is too thin here, or a gate can be forced open there. After each attack, the Builder reinforces the weak spots. This continues until the Attacker reports: "I've tried everything, and I can't break in anymore."

### Why This Is Useful

- **Find bugs automatically**: Surface edge cases, security flaws, and logic errors that are easy to miss
- **Learn secure coding**: Watch real-time examples of vulnerabilities and how to fix them
- **Save time**: Let AI do the heavy lifting of writing exploit tests
- **Educational**: Each session is a mini-tutorial on defensive programming
- **Code review on steroids**: Get adversarial testing for any function or module

### Who Should Use This?

- **Developers** who want to learn about security vulnerabilities
- **Students** learning software security and testing
- **Security researchers** exploring automated vulnerability detection
- **Anyone curious** about how AI agents can collaborate (or compete)

---

## 2. Prerequisites

Before running this application, you need to install a few tools. Follow these steps carefully - don't skip any!

### Step 1: Install Bun Runtime (v1.2+)

Bun is a modern JavaScript runtime (like Node.js, but faster). This application requires it to run the backend server.

#### Windows (PowerShell)

1. Open **PowerShell** (Start menu → type "PowerShell")
2. Run:
   ```powershell
   powershell -c "irm bun.sh/install.ps1 | iex"
   ```
3. Close and reopen PowerShell
4. Verify:
   ```powershell
   bun --version
   ```
   You should see a version like `1.2.0` or higher.

#### macOS

1. Open **Terminal** (Cmd+Space, type "Terminal")
2. Run:
   ```bash
   curl -fsSL https://bun.sh/install | bash
   ```
3. Close and reopen Terminal
4. Verify:
   ```bash
   bun --version
   ```

#### Linux

1. Open your terminal
2. Run:
   ```bash
   curl -fsSL https://bun.sh/install | bash
   ```
3. Close and reopen terminal
4. Verify:
   ```bash
   bun --version
   ```

**Troubleshooting**: If `bun --version` doesn't work, make sure you closed and reopened your terminal to refresh your PATH.

---

### Step 2: Install Claude Code CLI (v2.1+)

The Claude Code CLI is Anthropic's command-line interface for Claude AI.

#### All Operating Systems

1. Open your terminal
2. Run:
   ```bash
   npm install -g @anthropic-ai/claude-code
   ```
3. Verify:
   ```bash
   claude --version
   ```
   You should see version `2.1.39` or higher.

**Note**: If you don't have `npm`, install Node.js first from [nodejs.org](https://nodejs.org), then retry.

---

### Step 3: Authenticate Claude Code

You need to connect Claude Code to your Anthropic account.

1. Run:
   ```bash
   claude auth
   ```

2. Your browser will open to the Anthropic authentication page

3. **If you don't have an account**:
   - Click "Sign up"
   - Create an account with your email
   - Verify your email
   - You'll need to add a payment method

4. **If you already have an account**:
   - Log in with your credentials

5. After logging in, you'll see "Authentication Successful"

6. Return to terminal - you should see:
   ```
   Successfully authenticated as your-email@example.com
   ```

---

### Step 4: Claude Subscription (Required)

**IMPORTANT**: You **must** have an active Claude subscription:

- **Claude Pro** ($20/month) - recommended for individuals
- **Claude Team** - for teams
- **Claude Enterprise** - for large organizations

**Free accounts will NOT work** because the CLI requires API access.

To check your subscription:
1. Go to [claude.ai](https://claude.ai)
2. Click your profile picture → Settings
3. Check "Plan" section

If you need to upgrade: [claude.ai/upgrade](https://claude.ai/upgrade)

---

### Step 5: Install Git (Optional, for Cloning)

If you're cloning from GitHub, you need Git.

Check if you have it:
```bash
git --version
```

If you see a version number, you're good. Otherwise:

**Windows**: Download from [git-scm.com/download/win](https://git-scm.com/download/win)

**macOS**:
```bash
brew install git
```

**Linux**:
```bash
sudo apt-get install git
```

---

### Verification Checklist

Before continuing, verify all prerequisites:

```bash
# Check Bun
bun --version
# Expected: 1.2.0 or higher

# Check Claude CLI
claude --version
# Expected: 2.1.39 or higher

# Check authentication
claude auth status
# Expected: "Authenticated as your-email@example.com"

# Check Git (optional)
git --version
# Expected: Any version
```

If all commands work, you're ready for installation!

---

## 3. Installation and Setup

Now let's download and set up the project.

### Step 1: Get the Project Files

#### Option A: Clone from GitHub

```bash
git clone https://github.com/yourusername/adversarial-code-hardening.git
cd adversarial-code-hardening
```

**Note**: Replace `yourusername` with the actual repository owner.

#### Option B: If You Have a ZIP File

1. Extract the ZIP to a folder like:
   - Windows: `C:\Users\YourName\adversarial-code-hardening`
   - macOS/Linux: `~/adversarial-code-hardening`

2. Open terminal and navigate:
   ```bash
   cd C:\Users\YourName\adversarial-code-hardening  # Windows
   cd ~/adversarial-code-hardening                   # macOS/Linux
   ```

---

### Step 2: Verify You're in the Right Directory

Run:
```bash
ls
```

You should see files like:
- `package.json`
- `dev.ts`
- `server/` (directory)
- `src/` (directory)
- `README.md`

If you don't see these, you're in the wrong directory. Use `cd` to navigate to the correct location.

---

### Step 3: Install Dependencies

Run:
```bash
bun install
```

**What this does**: Downloads all required JavaScript libraries (React, Hono, Tailwind, etc.) into a `node_modules/` folder.

**Expected output**:
```
bun install v1.2.0
 + react@19.0.0
 + hono@4.7.0
 + zustand@5.0.0
 ... (more packages)

 142 packages installed [10s]
```

This takes 10-30 seconds.

**Troubleshooting**:
- "command not found: bun" → Go back to [Step 1: Install Bun](#step-1-install-bun-runtime-v12)
- Network errors → Check internet connection
- Permission errors → Make sure you have write access to the directory

---

## 4. Starting the Application

The application consists of two parts running simultaneously: a **backend server** (orchestrates agents) and a **frontend UI** (browser interface).

### Step 1: Start the Development Server

In your terminal (inside the project directory), run:

```bash
bun run dev
```

**Expected output**:
```
[server] Adversarial Code Hardening server running on http://localhost:4100

  VITE v6.3.0  ready in 543 ms

  ➜  Local:   http://localhost:5173/
  ➜  Network: use --host to expose
```

**What this means**:
- **Backend server**: Running on port `4100`
- **Vite dev server** (frontend): Running on port `5173`

**Keep this terminal window open**. Don't close it. The application is now running.

---

### Step 2: Open the Browser

1. Open your web browser (Chrome, Firefox, Edge, Safari)
2. Navigate to:
   ```
   http://localhost:5173
   ```

3. You should see the Adversarial Code Hardening interface with:
   - A large text area for entering prompts
   - Example prompt buttons
   - A blue "Start Hardening" button

---

### Step 3: Verify Connection

In the top-right corner of the page, check for a **green dot** with "Connected" text.

**Green dot** = Good! Browser is connected to server.

**Red dot** = Problem. Connection failed. Try:
1. Refresh the browser page (F5)
2. Check that `bun run dev` is still running in terminal
3. See [Troubleshooting](#11-troubleshooting) section

---

## 5. Your First Session (Walkthrough)

Let's walk through a complete session from start to finish. We'll use the simplest example: a prime number checker.

This should take 3-5 minutes total.

---

### Step 1: Open the Application

Make sure:
- Terminal is running `bun run dev`
- Browser is at `http://localhost:5173`
- Green "Connected" dot is visible

---

### Step 2: Enter a Prompt

In the large text area, type:

```
Write a function isPrime(n) that returns true if n is prime, false otherwise. Include edge case handling.
```

**Or** click the example button that says similar text.

---

### Step 3: Click "Start Hardening"

Click the blue button at the bottom.

**What happens**:
1. The interface transforms into a split-panel view
2. You see two panels: **BUILDER** (blue, left) and **ATTACKER** (red, right)
3. Status bar appears at the top showing "SPAWNING"

---

### Step 4: Watch the SPAWNING Phase

For 5-10 seconds, you'll see:
- Phase: **SPAWNING**
- Activity: "Launching Builder and Attacker CLI processes..."

**What's happening**: The server is starting two Claude Code CLI instances (one for Builder, one for Attacker) and establishing WebSocket connections.

---

### Step 5: Watch the Builder Work

Phase changes to **BUILDER_ACTIVE**.

You'll see text streaming into the **left panel** (Builder) in real-time:

```
I'll create a prime number checker with comprehensive edge case handling.

[Code block appears]

function isPrime(n) {
  if (typeof n !== 'number') return false;
  if (n < 2) return false;
  if (n === 2) return true;
  if (n % 2 === 0) return false;

  for (let i = 3; i <= Math.sqrt(n); i += 2) {
    if (n % i === 0) return false;
  }

  return true;
}

I've implemented a basic prime checker...
```

**Things to notice**:
- Text appears character-by-character (streaming)
- Code blocks have syntax highlighting
- Status bar shows "Builder working"
- Activity detail might show "Writing file: prime.ts" or "Running: bun test"
- Round number shows "Round 1"

This continues for 30-90 seconds.

---

### Step 6: The Countdown (Builder → Attacker)

When Builder finishes, you'll see:

- Phase changes to **BUILDER_COUNTDOWN**
- Countdown appears: "Switching to Attacker in 3s... 2s... 1s..."
- Yellow dot in status bar

**Why the countdown?** Gives you time to read the Builder's output before switching to Attacker.

**Optional**: Click "Pause" during countdown if you want to review longer.

---

### Step 7: Watch the Attacker Work

Phase changes to **ATTACKER_ACTIVE**.

Text streams into the **right panel** (Attacker):

```
I'll analyze this prime checker for vulnerabilities and edge cases...

I found several issues:

1. No handling for negative numbers (-5 should be rejected)
2. No handling for floating-point numbers (2.5 should be rejected)
3. No handling for NaN and Infinity
4. No handling for very large numbers (performance issue)
5. String "7" would pass typeof check but fail later

Let me write exploit tests to demonstrate each issue:

[Code block with test cases]

console.log(isPrime(-5));      // Should reject, but returns false (confusing)
console.log(isPrime(2.5));     // Should reject, but checks divisibility
console.log(isPrime(NaN));     // Should reject, but returns false
console.log(isPrime(Infinity)); // Should reject, infinite loop!
console.log(isPrime("7"));     // Should reject, but typeof passes
```

**Things to notice**:
- Attacker explains what's wrong
- Attacker writes test code that exposes bugs
- Status bar shows "Attacker working"
- Round still shows "Round 1" (both Builder and Attacker in same round)

This takes 30-60 seconds.

---

### Step 8: Another Countdown (Attacker → Builder)

When Attacker finishes:

- Phase: **ATTACKER_COUNTDOWN**
- Countdown: "Sending back to Builder in 3s..."
- Yellow dot

After countdown, **Round 2** begins!

---

### Step 9: Watch Round 2

**Builder panel** (left) shows new activity:

```
I see the issues. I'll fix all of them:

[Updated code]

function isPrime(n) {
  // Input validation
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    throw new TypeError('Input must be a finite number');
  }

  if (n !== Math.floor(n)) {
    throw new TypeError('Input must be an integer');
  }

  if (n < 2) return false;
  if (n === 2) return true;
  if (n % 2 === 0) return false;

  for (let i = 3; i <= Math.sqrt(n); i += 2) {
    if (n % i === 0) return false;
  }

  return true;
}

All the exploit tests now properly reject invalid inputs or return correct results.
```

**Then Attacker analyzes again**:

```
Much better! The input validation is now solid.

Let me check for any remaining issues...

[After analysis]

I found one more potential issue:
- Very large primes like 1000000007 take a long time
- Could add optimization or early exit for performance

[Writes test]
```

**The cycle continues** until Attacker can't find more issues.

---

### Step 10: Convergence

Eventually (Round 3 or 4), Attacker reports:

```
After thorough analysis, I cannot find any remaining vulnerabilities.

The implementation now correctly:
- Validates input types (number, finite, integer)
- Handles all edge cases (negative, 0, 1, 2, floats, NaN, Infinity)
- Uses efficient algorithm (checks up to √n)
- Has clear error messages for invalid inputs

NO_MORE_ISSUES

The code is well-hardened.
```

**What happens**:
- Phase changes to **WAITING_FOR_REFEREE**
- Wait reason: "convergence"
- Status bar: "Converged - no more issues found"
- Two buttons appear in Referee Panel:
  - **Continue**: Push Attacker to find more issues (force another round)
  - **Done**: Accept convergence and end session

---

### Step 11: End the Session

Click **"Done"**.

**What happens**:
- Phase changes to **COMPLETE**
- Green dot appears
- Status bar shows:
  - "Session complete"
  - Total cost (e.g., "$0.12")
  - Total time (e.g., "3m 24s")
- An **Export Report** button appears

---

### Step 12: Export the Report

Click **"Export"** in the status bar.

Your browser downloads an HTML file: `session-report-{timestamp}.html`

**What's in the report**:
- Session summary (rounds, cost, duration)
- Complete conversation transcript
- All code blocks with syntax highlighting
- Color-coded: Builder (blue), Attacker (red)
- Fully self-contained (open in any browser)

---

### Congratulations!

You've completed your first adversarial code hardening session!

You learned:
- How Builder and Attacker interact
- How rounds work
- What streaming looks like
- What convergence means
- How to export reports

Now try more complex examples from the [Ten Use Cases](#9-ten-use-cases-educational-examples) section.

---

## 6. Understanding the UI

The UI has four main sections. Let's explain each one.

### Agent Panels (Split View)

Two side-by-side panels showing real-time output from each agent.

#### Left Panel: Builder (Blue Theme)

**Header**:
- Title: "BUILDER"
- Background: Blue
- Shows message count and round number

**Body**:
- Scrollable area with all Builder messages
- Messages grouped by round
- Code blocks with syntax highlighting
- Copy button for extracting code

**Activity Indicator** (appears when Builder is active):
- Shows current tool being used (e.g., "Write", "Bash", "Read")
- Shows detail (e.g., filename, command)
- Shows elapsed time
- Shows tool count progress

**Example**:
```
[Write icon] Write | prime.ts | 5s | Tool 2 of 4
```

#### Right Panel: Attacker (Red Theme)

Same structure as Builder panel, but:
- Title: "ATTACKER"
- Background: Red
- Shows vulnerability analysis and exploit tests

---

### Status Bar (Top)

The status bar displays real-time session metrics.

#### Phase Indicator (Left)

**Format**: `● Phase Name`

**Colored dot meanings**:
- **Blue pulsing**: Builder is working
- **Red pulsing**: Attacker is working
- **Yellow solid**: Countdown in progress
- **Purple solid**: Waiting for referee
- **Green solid**: Session complete
- **Gray solid**: Idle (no session)
- **Red solid**: Error occurred

**Phase names**:
- IDLE - No session running
- SPAWNING - Starting agent processes
- BUILDER_ACTIVE - Builder is working
- BUILDER_COUNTDOWN - 3-second pause before Attacker
- ATTACKER_ACTIVE - Attacker is working
- ATTACKER_COUNTDOWN - 3-second pause before next round
- WAITING_FOR_REFEREE - Paused for human input
- COMPLETE - Session ended successfully
- ERROR - Something went wrong

#### Activity Detail (Middle-Left)

Shows what's currently happening:
- "Launching Builder and Attacker..."
- "Builder: Writing file prime.ts"
- "Attacker: Reading file prime.ts"
- "Sending to attacker in 2s"
- "Converged - no more issues found"

#### Round Number (Middle)

Format: `Round X`

Increments each time Builder starts a new turn.

#### Cost (Middle-Right)

Format: `$X.XX`

Running total of API costs in USD. Updates in real-time.

Typical ranges:
- Simple: $0.05-0.15 per round
- Medium: $0.15-0.40 per round
- Complex: $0.40-1.00+ per round

#### Context Usage (Middle-Right)

Format: `B: XX% | A: XX%`

Shows context window usage for Builder (B) and Attacker (A).

**Color coding**:
- 0-60%: Normal (gray)
- 60-80%: High (yellow)
- 80-100%: Critical (red)

When > 80%, a yellow warning banner appears suggesting you stop soon.

#### Export Button (Right)

Green button that appears when session status is COMPLETE.

Click to download HTML report.

---

### Referee Panel (Bottom)

Your control panel for steering the session.

#### Target Selector (Dropdown)

Three options:
1. **"Queue for next turn"**: Message delivered at start of next round (non-disruptive)
2. **"Send to Builder"**: Send immediately to Builder (interrupts if needed)
3. **"Send to Attacker"**: Send immediately to Attacker (interrupts if needed)

#### Message Input

Text field where you type messages to agents.

**Uses**:
- Instructions: "Focus on SQL injection"
- Clarifications: "Use bcrypt for hashing"
- Questions: "Why did you choose that approach?"
- Guidance: "The Builder missed edge case X"

Press `Enter` to send (or click button).

#### Action Buttons

Different buttons appear based on current phase:

**Pause** (during active phases or countdowns):
- Pauses the session
- Phase changes to WAITING_FOR_REFEREE

**Resume** (during paused state):
- Resumes from pause
- Countdown restarts

**Continue** (during convergence):
- Ignores convergence report
- Forces another round

**Done** (during convergence or waiting states):
- Ends session cleanly
- Exports report

**Retry** (during error/timeout):
- Restarts current round from beginning

**Stop** (anytime during active session):
- Emergency stop
- Kills both agents immediately
- Exports current state

---

### Permission Dialog (Overlay)

Appears when an agent wants to use a potentially dangerous tool.

**Currently auto-approved tools** (no dialog):
- Read (read files)
- Grep (search files)
- Glob (find files)
- Write (create files)
- Edit (modify files)
- Bash (run shell commands)

**If configured to require approval**, dialog shows:
- Which agent is requesting
- Tool name
- Input parameters (e.g., command to execute)
- **Allow** / **Deny** buttons

**Example**:
```
Builder wants to use Bash

Command: rm -rf /important/data

[Allow] [Deny]
```

You can deny risky operations.

---

### Context Warning Banner (Yellow)

Appears when context usage exceeds 80%:

```
⚠️ Context usage is 85%. Consider stopping soon to avoid truncation.
```

**What to do**:
- Click "Done" if near convergence
- Stop session and export results
- Or continue with awareness that quality might degrade

---

### Error Banner (Red)

Appears when agent errors or times out:

```
❌ Builder timed out after 300 seconds

[Retry] [Stop]
```

**Actions**:
- **Retry**: Restarts the failed turn
- **Stop**: Terminates session

---

## 7. Referee Controls

As referee, you can guide, question, and control the session. Here's how.

### Sending Messages

#### Queue for Next Turn

**When to use**: General guidance that doesn't need immediate action.

**How**:
1. Select "Queue for next turn" from dropdown
2. Type your message
3. Click "Queue"

**Example**: After seeing Builder's code, queue for Attacker: "Focus on injection vulnerabilities"

**Benefit**: Non-disruptive. Agent sees it at natural transition point.

#### Send to Builder (Immediate)

**When to use**: Builder is going wrong direction and needs course-correction.

**How**:
1. Select "Send to Builder"
2. Type message
3. Click "Send"

**Example**: "Actually, use async/await instead of callbacks"

**Caution**: Interrupts current work.

#### Send to Attacker (Immediate)

**When to use**: Suggest specific attack vector Attacker hasn't tried.

**How**:
1. Select "Send to Attacker"
2. Type message
3. Click "Send"

**Example**: "Check for timing attacks in password comparison"

---

### Pausing and Resuming

#### When to Pause

1. **Reading complex output**: Need time to understand code
2. **Unexpected direction**: Want to send guidance before continuing
3. **Interesting vulnerability found**: Want to research the attack
4. **High cost/context**: Need to decide whether to continue

**How to pause**: Click "Pause" during countdown or active phase.

#### When to Resume

Click "Resume" when ready. Countdown restarts and next agent begins.

---

### Handling Convergence

When Attacker reports "NO_MORE_ISSUES", you get two choices:

#### Continue

Sends a message to Attacker like:

```
"You said there are no more issues, but please look harder.
Try more extreme edge cases, performance issues, or security
vulnerabilities. Be creative."
```

**When to use**:
- You suspect there are still bugs
- You want maximum code quality
- Cost and context are still reasonable

#### Done

Ends session and exports report.

**When to use**:
- Satisfied with code quality
- Multiple rounds found nothing new
- Context usage > 70%
- Budget limit reached

---

### Retrying Rounds

If agent times out, errors, or gets stuck:

**Click "Retry"** to:
- Restart current agent's turn
- Reset timeout timer
- Clear partial output

Agent starts fresh with same prompt.

---

### Stopping the Session

Click **"Stop"** anytime to:
- Terminate both agents
- Export session report
- Return to IDLE state

Report saved to `sessions/reports/{sessionId}.html`

---

## 8. Session Reports

Every session is automatically saved as a self-contained HTML report.

### Where Reports Are Saved

**Auto-save location**:
```
sessions/reports/{sessionId}.html
```

Where `{sessionId}` is a unique identifier like `abc123-def456-789`.

**Also available via**:
- Click "Export" button in status bar
- Downloads to your browser's download folder

---

### Viewing a Report

1. Navigate to `sessions/reports/` in file explorer
2. Find the HTML file (sorted by timestamp)
3. Double-click to open in browser

**Or**:
1. Click "Export" during/after session
2. Open downloaded file

---

### What's in a Report

#### Session Summary

- Session ID
- Duration (start to finish)
- Number of rounds
- Total cost in USD
- Status (Complete, Stopped, Error)

#### Color-Coded Transcript

- **Blue sections**: Builder turns
- **Red sections**: Attacker turns
- **Amber sections**: Referee messages (if any)

Each turn shows:
- Round number
- Timestamp
- Full message text
- Code blocks (syntax-highlighted)

#### Code Blocks

All code displayed with:
- Syntax highlighting (auto-detected language)
- Line numbers
- Copy button

#### Tool Activity

Expandable sections showing:
- File reads (which files accessed)
- File writes (what created/modified)
- Bash commands (what executed)
- Search queries (what searched for)

#### Convergence Detection

Highlights the moment Attacker declared "NO_MORE_ISSUES" or when system detected convergence.

---

### Sharing Reports

Reports are **self-contained HTML** with:
- All CSS inlined
- All JavaScript inlined
- No external dependencies
- No server required

You can:
- Email to colleagues
- Upload to cloud storage
- Archive for reference
- Open on any device with a browser

---

## 9. Ten Use Cases (Educational Examples)

Copy-paste these prompts into the Start Form to learn adversarial hardening.

---

### Use Case 1: Prime Number Checker (Beginner)

**Prompt:**
```
Write a function isPrime(n) that returns true if n is prime, false otherwise. Include edge case handling.
```

**What to Expect:**

*Round 1*:
- Builder writes basic prime check (trial division)
- Attacker finds: no input validation, doesn't handle n=0/1/2, no type checking

*Round 2*:
- Builder adds edge case handling
- Attacker finds: doesn't handle NaN, Infinity, floats, negative numbers

*Round 3*:
- Builder adds comprehensive validation
- Attacker reports convergence

**What You'll Learn:**
- Importance of input validation
- How edge cases break simple algorithms
- Defensive programming techniques
- The difference between "works" and "robust"

**Estimated Rounds:** 3-4

**Estimated Cost:** $0.05-0.10

---

### Use Case 2: Email Validator (Beginner)

**Prompt:**
```
Write a function isValidEmail(email) that validates email addresses according to RFC 5322 basic rules.
```

**What to Expect:**

*Round 1*:
- Builder implements regex-based validator
- Attacker finds: doesn't allow `+` or `.` in local part, doesn't validate TLD

*Round 2*:
- Builder improves regex
- Attacker finds: allows double dots, doesn't check length limits, ReDoS vulnerability

*Round 3-4*:
- Builder adds RFC-compliant validation
- Attacker eventually reports convergence

**What You'll Learn:**
- Email validation is surprisingly complex
- Regex limitations for parsing
- ReDoS (Regular Expression Denial of Service) attacks
- Why many sites use simple validation + verification emails

**Estimated Rounds:** 3-5

**Estimated Cost:** $0.05-0.15

---

### Use Case 3: Password Strength Checker (Beginner)

**Prompt:**
```
Write a function checkPasswordStrength(password) that returns 'weak', 'medium', or 'strong' based on length, character variety, and common patterns.
```

**What to Expect:**

*Round 1*:
- Builder implements length + character type checks
- Attacker finds: accepts common passwords like "Password123!", no dictionary check

*Round 2*:
- Builder adds common password blacklist
- Attacker finds: no pattern detection (e.g., "Aaaaaa1!"), no Unicode handling

*Round 3*:
- Builder adds pattern detection
- Attacker reports convergence

**What You'll Learn:**
- Password security basics
- Why "technically strong" doesn't mean "practically secure"
- Common password attack patterns
- ReDoS vulnerabilities in password validation

**Estimated Rounds:** 3-4

**Estimated Cost:** $0.05-0.10

---

### Use Case 4: Stack Implementation (Data Structures)

**Prompt:**
```
Implement a Stack class with push, pop, peek, isEmpty, and size methods. Handle all edge cases properly.
```

**What to Expect:**

*Round 1*:
- Builder creates basic array-based stack
- Attacker finds: pop/peek on empty stack returns undefined silently, no max size

*Round 2*:
- Builder adds error handling for empty operations
- Attacker finds: no size() method, can access internal array, no clear()

*Round 3*:
- Builder encapsulates array, adds utility methods
- Attacker reports convergence

**What You'll Learn:**
- Data structure edge cases
- Error handling strategies (throw vs return sentinel)
- Encapsulation principles
- API design considerations

**Estimated Rounds:** 2-3

**Estimated Cost:** $0.03-0.08

---

### Use Case 5: URL Parser (Intermediate)

**Prompt:**
```
Write a function parseURL(url) that extracts protocol, host, port, path, query params, and fragment. Follow RFC 3986.
```

**What to Expect:**

*Round 1*:
- Builder implements regex or string parsing
- Attacker finds: malformed URLs break it, doesn't handle protocol-relative URLs

*Round 2*:
- Builder improves parsing
- Attacker finds: encoded characters, IPv6 addresses, security issues (javascript:, data:)

*Round 3-4*:
- Builder adds comprehensive parsing + security checks
- Attacker eventually reports convergence

**What You'll Learn:**
- URL parsing complexity per RFC 3986
- Security implications of URL handling
- Encoding and Unicode issues
- Protocol validation importance

**Estimated Rounds:** 4-6

**Estimated Cost:** $0.10-0.20

---

### Use Case 6: Rate Limiter (Intermediate)

**Prompt:**
```
Implement a token bucket rate limiter with configurable rate and burst size. Include a tryConsume(tokens) method that returns true if tokens available, false otherwise.
```

**What to Expect:**

*Round 1*:
- Builder implements token bucket with refill logic
- Attacker finds: race conditions in concurrent calls, timing issues with Date.now()

*Round 2*:
- Builder adds mutex/locking
- Attacker finds: memory leak (unlimited user buckets), doesn't handle clock changes

*Round 3*:
- Builder adds LRU cache for buckets
- Attacker finds: burst handling issues, no retry-after info

*Round 4*:
- Builder adds retry-after calculation
- Attacker reports convergence

**What You'll Learn:**
- Concurrency issues in rate limiting
- Token bucket algorithm implementation
- Timing vulnerabilities
- Resource exhaustion attacks

**Estimated Rounds:** 3-5

**Estimated Cost:** $0.08-0.15

---

### Use Case 7: CSV Parser (Intermediate)

**Prompt:**
```
Write a CSV parser that handles quoted fields, escaped characters, newlines inside quotes, and configurable delimiters (comma or semicolon).
```

**What to Expect:**

*Round 1*:
- Builder implements state machine parser
- Attacker finds: CSV injection (=1+1, @SUM), unclosed quotes crash it

*Round 2*:
- Builder adds injection protection
- Attacker finds: memory exhaustion (1GB field), null bytes, Unicode issues

*Round 3-4*:
- Builder adds resource limits + sanitization
- Attacker eventually reports convergence

**What You'll Learn:**
- CSV injection attacks (serious security issue)
- Parser complexity for "simple" formats
- Memory/resource limits importance
- Defensive parsing techniques

**Estimated Rounds:** 4-6

**Estimated Cost:** $0.10-0.20

---

### Use Case 8: JWT Token Validator (Security)

**Prompt:**
```
Write a JWT token parser that decodes headers and payload, validates expiry, and detects common attacks like the "alg: none" attack.
```

**What to Expect:**

*Round 1*:
- Builder implements JWT decoding + signature check
- Attacker finds: **"alg: none" attack** (critical!), no algorithm whitelist

*Round 2*:
- Builder blocks "none" algorithm
- Attacker finds: algorithm confusion (RS256 vs HS256), no JTI validation

*Round 3*:
- Builder adds strict algorithm checking
- Attacker finds: doesn't validate "exp" as number, no "nbf" check

*Round 4*:
- Builder adds comprehensive validation
- Attacker reports convergence

**What You'll Learn:**
- JWT security vulnerabilities (very tricky!)
- Algorithm confusion attacks (critical security issue)
- Why crypto libraries should be used carefully
- Token-based authentication best practices

**Estimated Rounds:** 4-6

**Estimated Cost:** $0.10-0.25

---

### Use Case 9: SQL Query Builder (Security)

**Prompt:**
```
Build a SQL query builder supporting SELECT, WHERE, JOIN, ORDER BY, and LIMIT. Use parameterized queries to prevent SQL injection.
```

**What to Expect:**

*Round 1*:
- Builder implements query builder with parameterization
- Attacker finds: SQL injection in table/column names, ORDER BY injection

*Round 2*:
- Builder adds identifier whitelisting
- Attacker finds: LIMIT injection, subquery handling unsafe

*Round 3*:
- Builder improves subquery handling
- Attacker finds: type coercion issues, JSON functions might allow injection

*Round 4-5*:
- Builder hardens all vectors
- Attacker reports convergence (with caveats)

**What You'll Learn:**
- SQL injection is #1 web vulnerability
- Parameterization isn't complete solution (identifiers can't be parameterized)
- Why ORMs exist (abstraction protects from attacks)
- Complex queries are inherently risky

**Estimated Rounds:** 5-7

**Estimated Cost:** $0.15-0.30

---

### Use Case 10: Markdown to HTML Converter (Advanced)

**Prompt:**
```
Implement a markdown-to-HTML converter supporting headers, bold, italic, links, images, code blocks, and lists. Prevent XSS attacks.
```

**What to Expect:**

*Round 1*:
- Builder implements markdown parsing + basic sanitization
- Attacker finds: XSS via `[click](javascript:alert(1))`, images with onerror

*Round 2*:
- Builder adds URL protocol whitelist
- Attacker finds: XSS in nested formatting, HTML injection, data: URIs

*Round 3-4*:
- Builder adds comprehensive sanitization
- Attacker finds: Unicode tricks, SVG with scripts, event handlers

*Round 5-6*:
- Builder hardens all XSS vectors
- Attacker eventually reports convergence

**What You'll Learn:**
- XSS prevention in markdown rendering
- HTML sanitization techniques
- Content Security Policy basics
- Defense against content injection

**Estimated Rounds:** 5-8

**Estimated Cost:** $0.15-0.35

---

## 10. Tips and Best Practices

### Start Simple

- Begin with beginner prompts (prime checker, email validator)
- Learn the UI before tackling complex cases
- Watch 1-2 complete sessions to understand rhythm

### Monitor the Status Bar

- **Cost**: Stop if it grows unexpectedly
- **Context**: Stop at 80%+ to avoid truncation
- **Activity**: Check what each agent is doing
- **Round number**: Know how many iterations happened

### Use Pause Strategically

- Pause during countdowns to review code
- Pause to add guidance or clarifications
- Pause if you need a break
- Resume when ready

### Queue vs Send Immediately

- **Queue for next turn**: Preferred (less disruptive)
- **Send immediately**: Only when you need course-correction mid-turn

### When to Retry

- Agent times out (usually due to complexity)
- Agent makes mistake or goes off-track
- Agent asks question you need to rephrase

### When to Continue After Convergence

- You suspect there are still bugs
- You want extreme edge cases
- You want maximum code quality
- Cost and context are still reasonable

### When to Stop

- Context usage > 80%
- Cost exceeds budget
- Satisfied with code quality
- Agents stuck in loop

### Export Reports Regularly

- Export after each session for documentation
- Reports useful for code review
- Archive for future reference

### Fresh Start Each Session

- Each session starts with clean context
- No carry-over from previous sessions
- To continue previous work, copy code into new prompt

### Best Prompts

- **Specific**: "Write a function X that does Y"
- **With constraints**: "Include edge case handling", "Prevent SQL injection"
- **Self-contained**: One function or module, not entire apps
- **Clear requirements**: Define expected inputs/outputs

### Avoid

- Very broad prompts: "Build a web app" (too vague)
- Multi-file projects: Agents work best on focused tasks
- Overly complex prompts: Start simple, add complexity later

---

## 11. Troubleshooting

### "Nothing Happens After Clicking Start Hardening"

**Symptoms**: Button click has no effect, UI doesn't change.

**Solutions**:
1. Check terminal - ensure `bun run dev` is running
2. Open browser DevTools (F12) → Console tab for errors
3. Refresh browser page (F5)
4. Restart dev server: Ctrl+C, then `bun run dev`

---

### "CLI Connection Timeout"

**Symptoms**: Error banner: "CLI connection timeout - agents failed to connect within 30 seconds"

**Solutions**:

1. **Verify Claude Code installed**:
   ```bash
   claude --version
   ```
   If fails, reinstall: `npm install -g @anthropic-ai/claude-code`

2. **Verify authentication**:
   ```bash
   claude auth status
   ```
   If not authenticated: `claude auth`

3. **Check subscription**: Free accounts don't work. Need Pro/Team/Enterprise.

4. **Increase timeout** (if on slow connection):
   - Edit `server/orchestrator.ts`
   - Find `CONNECTION_TIMEOUT_MS`
   - Change from 30000 to 60000
   - Restart server

5. **Check logs**: Look in `sessions/logs/` for error messages

6. **Avoid running inside Claude Code**: Run `bun run dev` from regular terminal, not inside another Claude session

---

### "Agent Timed Out After 300s"

**Symptoms**: Error banner after 5 minutes of agent working.

**Solutions**:

1. **Click "Retry"**: Often succeeds on second attempt

2. **Simplify prompt**: Task might be too complex. Start new session with simpler prompt.

3. **Increase timeout**:
   - Edit `server/orchestrator.ts`
   - Find `TURN_TIMEOUT_MS`
   - Change from 300000 to 600000 (10 minutes)
   - Restart server

4. **Check internet**: Claude API requires stable connection

5. **Check terminal**: Server-side errors might provide details

---

### UI Keeps Reloading (Vite HMR)

**Symptoms**: Browser page refreshes every few seconds.

**Solutions**:

1. **Check `vite.config.ts`**:
   ```typescript
   export default defineConfig({
     server: {
       watch: {
         ignored: [
           "**/sessions/**",
           "**/server/**",
           "**/.ignore/**",
           "**/dist/**",
         ],
       },
     },
   });
   ```

2. **Restart Vite**: Ctrl+C, then `bun run dev`

3. **Configure agent working directory**: Agents should write outside project directory

---

### Doubled Text in Agent Panels

**Symptoms**: Same text appears twice.

**Solutions**:

1. **Update to latest version**:
   ```bash
   git pull origin main
   bun install
   ```

2. **Check `server/ws-bridge.ts`**: Ensure `handleAssistantMessage` doesn't broadcast text deltas (only `handleStreamEvent` should)

---

### Permission Dialog Never Appears

**Symptoms**: Agents can't use tools, no dialog.

**Solutions**:

1. **Check SAFE_TOOLS**: Tools in this list are auto-approved (no dialog)
   - Edit `server/orchestrator.ts`
   - Find `SAFE_TOOLS` constant
   - Remove tools you want to require approval for

2. **Test with non-safe tool**: If all tools auto-approved, you'll never see dialog

---

### Session Report Not Found

**Symptoms**: Click Export, no download.

**Solutions**:

1. **Check server console**: Look for report generation errors

2. **Check `sessions/reports/` directory**: Manually navigate to find report

3. **Manually create directory**:
   ```bash
   mkdir -p sessions/reports
   ```

4. **Verify session completed**: Reports only generate for completed sessions

---

### "CLAUDECODE Environment Variable" Error

**Symptoms**: CLI processes fail to start, log shows this error.

**Solutions**:

1. **Exit Claude Code session**: Close any Claude Code CLI session

2. **Run from regular terminal**:
   ```bash
   bun run dev
   ```

3. **Verify fix applied**: Check `server/cli-launcher.ts` strips `CLAUDECODE` from environment before spawning

---

### Browser Shows "Cannot Connect to WebSocket"

**Symptoms**: Console error, UI shows "Disconnected".

**Solutions**:

1. **Check backend running**: Terminal should show server on http://localhost:4100

2. **Test backend directly**:
   ```bash
   curl http://localhost:4100/api/health
   ```
   Should return: `{"ok":true,"uptime":...}`

3. **Check Vite proxy config** in `vite.config.ts`:
   ```typescript
   server: {
     proxy: {
       '/ws': {
         target: 'ws://localhost:4100',
         ws: true,
       },
       '/api': {
         target: 'http://localhost:4100',
       },
     },
   },
   ```

4. **Try different port**: Edit `server/index.ts` port and Vite config to match

---

## 12. Glossary

**Agent**: An AI instance (Builder or Attacker) running as headless Claude Code CLI process.

**Attacker**: The AI agent (red panel) that finds vulnerabilities, bugs, and edge cases in Builder's code.

**Builder**: The AI agent (blue panel) that writes code and fixes issues found by Attacker.

**Bun**: Modern JavaScript runtime (like Node.js, but faster). Runs the server and manages dependencies.

**CLI**: Command-Line Interface. The `claude` command-line tool.

**Claude Code CLI**: Anthropic's official CLI for Claude AI. Runs in headless mode over WebSocket.

**Context Window**: The AI's "memory" for conversation. Limited size. Measured in tokens. When full, quality degrades.

**Context Usage**: Percentage of context window used. Shown as "B: X% | A: X%". Higher = less memory remaining.

**Convergence**: State when Attacker finds no more vulnerabilities. Code is well-hardened.

**Countdown**: 3-second pause between agent turns. Gives referee time to review.

**Cost**: Running total of API charges (USD) for session. Based on tokens processed.

**Edge Case**: Unusual input or scenario testing boundaries (e.g., negative numbers, null, infinity).

**NDJSON**: Newline-Delimited JSON. Protocol where each line is separate JSON object.

**Permission Dialog**: Modal asking referee to approve tool use request from agent.

**Phase**: Current state of session (e.g., BUILDER_ACTIVE, ATTACKER_COUNTDOWN, WAITING_FOR_REFEREE).

**Referee**: The human user (you) who watches and controls the session.

**Round**: One complete cycle of Builder → Attacker. Sessions typically have 3-6 rounds.

**Session**: One complete run of adversarial hardening, from start to completion.

**Streaming**: Real-time display of text as agent generates it (character-by-character).

**Token**: Unit of text (roughly a word). Used to measure context usage and costs.

**Tool**: Capability available to agents (e.g., Write, Edit, Bash, Read).

**Vite**: Fast build tool and dev server for web apps. Serves the React frontend.

**Vulnerability**: Security flaw, bug, or weakness in code that could be exploited.

**WebSocket**: Protocol for real-time, bidirectional communication.

**Zustand**: Lightweight state management library for React.

---

## Summary

You now have everything you need to use Adversarial Code Hardening!

**Quick Recap**:
1. Install Bun, Claude Code CLI, authenticate
2. Clone/download project, run `bun install`
3. Start app with `bun run dev`
4. Open browser to `http://localhost:5173`
5. Enter prompt, click "Start Hardening"
6. Watch Builder → Attacker cycles until convergence
7. Export report

**Next Steps**:
- Try Use Case 1 (Prime Checker) to learn the flow
- Experiment with referee controls (pause, queue, retry)
- Review session reports to see complete conversations
- Graduate to intermediate and advanced use cases

**Need Help?**
- Check Troubleshooting section
- Review Glossary for terminology
- Consult docs/ARCHITECTURE.md for technical details
- Check server terminal and browser console for errors

Happy hardening!
