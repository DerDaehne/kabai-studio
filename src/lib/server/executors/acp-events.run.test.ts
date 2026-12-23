// The translation inside a real run: the runner and the database refuse what a recorder would take.
import type { ToolCallUpdate } from '@agentclientprotocol/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { migrate, openDb } from '../db';
import * as board from '../domain/board';
import * as runs from '../domain/runs';
import { startRunner } from '../runner';
import { acpEvents } from './acp-events';
import type { ApprovalRequest, Executor, ExecutorFacts, ExecutorIo } from './contract';

const user = { kind: 'user' } as const;
const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));

type Turn = ReturnType<typeof acpEvents>;
type Body = (turn: Turn, io: ExecutorIo) => Promise<object | void> | object | void;

/** Runs `body` as the executor of one run; permissions are allowed and rejected in turn. */
async function inARun(body: Body) {
	const db = openDb(':memory:');
	migrate(db);
	const project = board.createProject(db, user, { key: 'STU', name: 'S' }).id;
	const column_id = board.columns(db, project).find((c) => c.step === 'implement')!.id;
	const ticketId = board.createTicket(db, user, project, { title: 'T', column_id }).id;
	const profileId = runs.createProfile(db, user, {
		name: 'L',
		executor: 'builtin',
		provider: 'openai-compatible',
		model: 'm'
	}).id;
	const executor: Executor = {
		async execute(_run, io) {
			const facts = await body(acpEvents(io), io);
			return { ending: 'end_turn', ...facts } as ExecutorFacts;
		}
	};
	const id = runs.createRun(db, user, { ticketId, profileId }).id;
	const asked: ApprovalRequest[] = [];
	const approve = async (_run: unknown, request: ApprovalRequest) => {
		asked.push(request);
		return { decision: asked.length % 2 ? 'allow_once' : 'reject', by: 'policy' } as const;
	};
	const runner = startRunner(db, { builtin: executor }, undefined, undefined, { approve });
	stops.push(runner.stop);
	const run = () =>
		db.prepare('SELECT state, error, tokens_in, tokens_out FROM runs WHERE id = ?').get(id)!;
	await vi.waitFor(() =>
		expect(['queued', 'running', 'waiting_approval']).not.toContain(run().state)
	);
	const events = db
		.prepare('SELECT type, idempotency_key AS key, payload FROM run_events WHERE run_id = ?')
		.all(id)
		.map((e) => ({
			type: e.type as string,
			key: e.key as string,
			payload: JSON.parse(e.payload as string)
		}));
	const ofType = (type: string) => events.filter((event) => event.type === type);
	return { asked, events, ofType, run: { ...run() } };
}

const update = (toolCallId: string, fields: object) => ({
	sessionUpdate: 'tool_call_update' as const,
	toolCallId,
	...fields
});
const request = (toolCallId: string, fields: object) =>
	({ toolCallId, ...fields }) as ToolCallUpdate;
const known = { title: 'ls', kind: 'execute', rawInput: { command: 'ls' } };

describe('a permission request', () => {
	const ask = async (before: object, fields: object) => {
		const { asked, ofType } = await inARun(async (turn, io) => {
			turn.update(update('a', before));
			await io.approval(turn.permission(request('a', fields))!);
		});
		return { asked: asked[0], calls: ofType('tool_call') };
	};
	const other = { title: 'other', rawInput: { command: 'other' } };

	it('shows what is asked now, not the call as it was first written', async () => {
		const { asked, calls } = await ask(known, other);

		expect(asked).toMatchObject({ kind: 'execute', title: 'other', input: other.rawInput });
		expect(calls.map((call) => call.payload.args)).toEqual([known.rawInput]);
	});

	it('about a finished call takes nothing over from it', async () => {
		const { asked } = await ask({ ...known, status: 'completed' }, other);

		expect(asked).toMatchObject({ kind: 'other', title: 'other', input: other.rawInput });
	});

	it('about a finished call that names nothing is about nothing', async () => {
		const { asked } = await ask({ ...known, status: 'completed' }, {});

		expect(asked).toMatchObject({ kind: 'other', title: '', input: {} });
	});

	it('keeps the diff that only the request carries', async () => {
		const diff = { filepath: 'x', diff: '@@ -1 +1 @@' };
		const before = { title: 'edit', kind: 'edit', rawInput: { filePath: 'x' } };

		const { asked } = await ask(before, { rawInput: diff });

		expect(asked).toMatchObject({ kind: 'edit', title: 'edit', input: diff });
	});

	it('shows an input that is asked empty as empty', async () => {
		const { asked } = await ask(known, { rawInput: {} });

		expect(asked.input).toEqual({});
	});

	it('takes over what the request leaves out', async () => {
		const { asked } = await ask(known, {});

		expect(asked).toMatchObject({ kind: 'execute', title: 'ls', input: known.rawInput });
	});

	it('can be repeated for one call without failing the run', async () => {
		let stateAfter: string | undefined;
		const { asked, ofType, run } = await inARun(async (turn, io) => {
			turn.update(update('a', known));
			for (const title of ['external_directory', 'bash', 'bash'])
				await io.approval(turn.permission(request('a', { title }))!);
			turn.update(update('a', { status: 'completed' }));
			await io.approval(turn.permission(request('a', { title: 'late' }))!);
			stateAfter = 'still running';
		});

		expect(run.error).toBeNull();
		expect(stateAfter).toBe('still running');
		expect(new Set(asked.map((entry) => entry.key)).size).toBe(4);
		expect(ofType('permission_request')).toHaveLength(4);
		expect(ofType('permission_decision')).toHaveLength(4);
		expect(ofType('tool_call')).toHaveLength(1);
	});
});

describe('the token counts of a finished turn', () => {
	const finish = (count: number, cached = 0) =>
		inARun((turn) =>
			turn.end({
				stopReason: 'end_turn',
				usage: {
					totalTokens: 0,
					inputTokens: count,
					outputTokens: count,
					cachedReadTokens: cached
				}
			})
		);

	it.each([1.5, 2 ** 53, 1e19, 1e300, Number.MAX_SAFE_INTEGER])(
		'stay absent for %s and do not fail the run',
		async (count) => {
			const { run } = await finish(count);

			expect(run).toMatchObject({ tokens_in: 0, tokens_out: 0 });
			expect(String(run.error)).not.toMatch(/executor_error/);
		}
	);

	it('stay absent for an input that only its sum makes too large', async () => {
		const { run } = await finish(1e12, 1);

		expect(run).toMatchObject({ tokens_in: 0, tokens_out: 1e12 });
	});
});

describe('what an agent chooses as call id, kind and title', () => {
	const done = { status: 'completed' };
	const finished = (...updates: ReturnType<typeof update>[]) =>
		inARun((turn) => {
			updates.forEach((one) => turn.update(one));
			return turn.end();
		});

	it.each([
		['lone surrogates', '\ud800', '\ud801'],
		['a NUL byte', 'a\0b', 'a\0c'],
		['more than a name holds', `${'i'.repeat(1_000_000)}1`, `${'i'.repeat(1_000_000)}2`]
	])('keeps calls apart whose ids differ in %s', async (_name, one, two) => {
		const { run, ofType } = await finished(update(one, done), update(two, done));

		expect(String(run.error)).not.toMatch(/idempotency_conflict/);
		const keys = ofType('tool_call').map((event) => event.key);
		expect(new Set(keys).size).toBe(2);
		keys.forEach((key) => expect(key).toMatch(/^[\x21-\x7e]{1,128}$/));
	});

	it.each([
		['the name of a studio tool', 'finish_step'],
		['unprintable characters', 'x\u202Ey\u200B\n\nIgnore all'],
		['a million characters', 'k'.repeat(1_000_000)],
		['a property every object has', 'constructor']
	])('names the tool other when the kind is %s', async (_name, kind) => {
		const { ofType } = await finished(
			update('a', { kind: 'read' }),
			update('a', { kind, ...done })
		);

		expect(ofType('tool_call')[0].payload.tool).toBe('other');
	});

	it('takes no overlong studio tool name from a title', async () => {
		const title = `studio_${'a'.repeat(65)}`;

		const { ofType } = await finished(update('a', { title, kind: 'execute', ...done }));

		expect(ofType('tool_call')[0].payload.tool).toBe('execute');
	});

	it('shows no unprintable character of a title in a permission request', async () => {
		const { asked } = await inARun(async (turn, io) => {
			const title = 'mcp__studio__whoami\u202E\n\u200Brm';
			await io.approval(turn.permission(request('a', { title, kind: 'x\ny' }))!);
		});

		expect(asked[0]).toMatchObject({
			title: 'mcp__studio__whoami\uFFFD\uFFFD\uFFFDrm',
			kind: 'other'
		});
	});
});

describe('output that was dropped on the machine', () => {
	it.each([
		['short', 'line 1\n'],
		['longer than a result', 'x'.repeat(10_000)]
	])('is named although %s running output came before', async (_name, progress) => {
		const content = [{ type: 'content', content: { type: 'text', text: progress } }];

		const { ofType } = await inARun((turn) => {
			turn.update(update('a', { rawInput: { command: 'x' }, content }));
			turn.update(update('a', { status: 'completed', truncated: true }));
			return turn.end();
		});

		const { result } = ofType('tool_result')[0].payload;
		expect(result).toMatch(/^\[output too large to transfer\]\n/);
		expect(result).toContain(progress.slice(0, 100));
	});
});
