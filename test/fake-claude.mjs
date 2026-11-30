// A stand-in for the Claude Code CLI in tests (not a test file itself). The
// generator runs it as `claude -p … /sync-portal <scratch>`. It records its
// arguments, then writes outputs the way the /sync-portal skill would.
//
// FAKE_CLAUDE (a JSON object) steers it:
//   { "mode": "ok" | "usage-limit" | "error" | "touch-portal" | "silent",
//     "pages": { "<note>": "<source text>" },   // default: a stub page per note
//     "decisions": { "<note>": { … } } }        // default: publish
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const prompt = args.at(-1);
const scratch = prompt.replace(/^\/sync-portal\s+/, '');
const options = JSON.parse(process.env.FAKE_CLAUDE ?? '{}');
const mode = options.mode ?? 'ok';
writeFileSync(path.join(scratch, 'fake-call.json'), JSON.stringify({ args, cwd: process.cwd(), env: { PORTAL_GENERATOR_SCRATCH: process.env.PORTAL_GENERATOR_SCRATCH ?? null, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? null } }));
const result = (extra) => process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'done', num_turns: 4, total_cost_usd: 0.12, usage: { input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 2000, cache_read_input_tokens: 9000 }, ...extra }));

if (mode === 'usage-limit') {
	result({ is_error: true, subtype: 'error_during_execution', result: 'Claude AI usage limit reached|1767225600' });
	process.exit(1);
}
if (mode === 'error') {
	result({ is_error: true, subtype: 'error_max_turns' });
	process.exit(1);
}
if (mode === 'touch-portal') appendFileSync(path.join(process.cwd(), 'touched-by-claude.txt'), 'x\n');

const notes = [...readFileSync(path.join(scratch, 'batch.md'), 'utf8').matchAll(/^## (.+)$/gm)].map((m) => m[1]);
const out = path.join(scratch, 'out');
mkdirSync(out, { recursive: true });
if (mode !== 'silent') {
	const decisions = [];
	for (const note of notes) {
		const decision = options.decisions?.[note] ?? options.default ?? { decision: 'publish', reason: 'fake' };
		decisions.push({ note, ...decision });
		if (decision.decision === 'publish') {
			const text = options.pages?.[note] ?? `---\ntitle: ${JSON.stringify(note)}\ncategory: "ally"\n---\n\nA page about ${note}.\n`;
			writeFileSync(path.join(out, `${note}.md`), text);
		}
	}
	writeFileSync(path.join(out, 'decisions.json'), JSON.stringify(decisions, null, 2));
}
result();
