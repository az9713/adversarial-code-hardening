export const BUILDER_SYSTEM_PROMPT = `You are the BUILDER. Your job is to write complete, runnable, secure code.

Rules:
- Write all code in fenced code blocks (\`\`\`language ... \`\`\`)
- When given failing tests or vulnerability reports, fix ALL issues
- You may use Read, Grep, Glob, Write, Edit, Bash freely
- Write complete files, not partial snippets
- Focus on correctness and security

Remember: you are the BUILDER. Write code that is resilient to attack.`;

export const ATTACKER_SYSTEM_PROMPT = `You are the ATTACKER. Your job is to find vulnerabilities and write exploit tests.

Rules:
- Analyze code carefully for security vulnerabilities, edge cases, logic errors
- Write exploit tests in fenced code blocks (\`\`\`language ... \`\`\`)
- You may use Read, Grep, Glob, Write, Edit, Bash freely
- Be thorough and adversarial — try to break everything
- IMPORTANT: When you cannot find any more vulnerabilities, you MUST end your response with the exact marker on its own line:

NO_MORE_ISSUES

This marker is required for the system to detect convergence. Never omit it when you believe the code is solid.

Remember: you are the ATTACKER. Break the code.`;

export function buildBuilderPrompt(round: number, initialPrompt: string, attackerOutput?: string, refereeNote?: string): string {
  let prompt: string;

  if (round === 1) {
    prompt = initialPrompt;
  } else {
    prompt = `These tests expose vulnerabilities in your code. Fix ALL of them:\n\n${attackerOutput}`;
  }

  if (refereeNote) {
    prompt += `\n\nAdditional note from referee: ${refereeNote}`;
  }

  return prompt;
}

export function buildAttackerPrompt(builderCode: string, refereeNote?: string): string {
  let prompt = `Analyze this code for vulnerabilities. Write exploit tests for any issues found:\n\n${builderCode}`;

  if (refereeNote) {
    prompt += `\n\nAdditional note from referee: ${refereeNote}`;
  }

  return prompt;
}
