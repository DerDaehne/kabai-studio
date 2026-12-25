import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { fromJsonSchema, type JsonSchemaType } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { migrate, openDb } from '../db';
import type { AgentResult } from '../../agent-result';
import { resultPayload } from '../domain/agent-result';
import * as board from '../domain/board';
import { DomainError, type Actor } from '../domain/core';
import { pauseRun, resumeRun } from '../domain/halt';
import * as notes from '../domain/notes';
import { answerQuestion, requestHuman, retractAnswer } from '../domain/questions';
import * as runs from '../domain/runs';
import type { ResumeReason } from '../domain/runs';
import { ROLES, type Step } from '../domain/variants';
import { subscribe, type StudioEvent } from '../events';
import { mcpEndpoint } from '../mcp';
import { setSecret } from '../secrets';
import { BASE_PROMPT, HANDOFF_TEMPLATE } from './base-prompt';
import {
	assemblePrompt,
	promptBudget,
	resumeHistoryOf,
	type AssembledPrompt,
	type PromptRun
} from './prompt';
import { translate } from '#lib/i18n/index.ts';

const user: Actor = { kind: 'user' };
const system: Actor = { kind: 'system' };

type ProfileFields = PromptRun['profile'];
const cloud: ProfileFields = {
	executor: 'builtin',
	model: 'any-cloud-model',
	pool: 'cloud',
	params: {},
	extra_prompt: ''
};
const local: ProfileFields = { ...cloud, pool: 'local' };
const coding: ProfileFields = { ...cloud, executor: 'acp', pool: 'runner:laptop' };

/** A small board: STU-1 in work, waiting for STU-2 and blocking STU-3, with tasks, comments and a linked note. */
function world() {
	const db = openDb(':memory:');
	migrate(db);
	const projectId = board.createProject(db, user, { key: 'STU', name: 'Studio' }).id;
	const col = Object.fromEntries(
		board.columns(db, projectId).map((c) => [translate('de', `step.${c.step}`), c.id])
	) as Record<string, number>;
	const ticket = (title: string, column: string, description = '') =>
		board.createTicket(db, user, projectId, { title, description, column_id: col[column] }).id;
	const setDescription = (ticketId: number, description: string) =>
		board.updateTicket(db, user, ticketId, { description });
	/** Comments get a fixed time, so two worlds built one after the other read the same. */
	const comment = (ticketId: number, body: string, day: number) => {
		const { id } = board.addComment(db, user, ticketId, body);
		db.prepare('UPDATE comments SET created_at = ? WHERE id = ?').run(
			`2026-01-${String(day).padStart(2, '0')} 10:00:00`,
			id
		);
	};
	const note = (ticketId: number, slug: string, body: string) => {
		const { id } = notes.createNote(db, user, {
			slug,
			title: `About ${slug}`,
			body,
			projectIds: [projectId]
		});
		notes.linkTicket(db, user, id, ticketId, 'references');
	};

	const parser = ticket('Write the config parser', 'Umsetzen', 'Parse the config file into a map.');
	const format = ticket('Define the config format', 'Prüfen');
	const docs = ticket('Document the config file', 'Backlog');
	board.linkRelation(db, user, format, parser, 'blocks');
	board.linkRelation(db, user, parser, docs, 'blocks');
	const [readsLines] = board.addTasks(db, user, parser, [
		'Parser reads key=value lines',
		'Parser rejects duplicate keys'
	]).ids;
	board.completeTask(db, user, readsLines);
	comment(parser, 'Keep the parser free of dependencies.', 1);
	comment(parser, 'Duplicate keys are an error, not a warning.', 2);
	note(parser, 'config-format', 'Lines are key=value; # starts a comment.');
	return { db, projectId, parser, ticket, setDescription, comment, note };
}

type World = ReturnType<typeof world>;

const assemble = (w: World, profile = cloud, opts = {}) =>
	assemblePrompt(w.db, { ticketId: w.parser, profile }, opts);

/** Brings the comments of STU-1 to ten, eight of them long enough to matter for the budget. */
function tenComments(w: World) {
	for (let day = 3; day <= 10; day++) w.comment(w.parser, `Comment ${day} `.padEnd(1500, 'x'), day);
}

/** A local-model prompt in which note bodies, comments and the description are all cut. */
function fullyCutPrompt() {
	const w = world();
	w.note(w.parser, 'large-note', 'n'.repeat(16_000));
	tenComments(w);
	w.setDescription(w.parser, 'd'.repeat(60_000));
	return assemble(w, local);
}

/** Calls the studio MCP endpoint as a run of the ticket and returns the JSON-RPC result, as an agent receives it. */
async function asRunOf(db: DatabaseSync, ticketId: number, method: string, params?: object) {
	const profileId = runs.createProfile(db, user, {
		name: `run-of-${ticketId}-${method}`,
		executor: 'builtin',
		provider: 'openai-compatible',
		model: 'm'
	}).id;
	const runId = runs.createRun(db, user, { ticketId, profileId }).id;
	const { token } = runs.startRun(db, system, runId);
	const response = await mcpEndpoint(db)(
		new Request('http://127.0.0.1:3000/mcp', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				accept: 'application/json, text/event-stream',
				authorization: `Bearer ${token}`
			},
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
		})
	);
	const text = await response.text();
	const json = text.startsWith('{')
		? text
		: text
				.split('\n')
				.find((line) => line.startsWith('data: '))!
				.slice('data: '.length);
	return JSON.parse(json).result;
}

function tooLargeError(work: () => unknown): DomainError {
	try {
		work();
	} catch (err) {
		if (err instanceof DomainError) return err;
		throw err;
	}
	throw new Error('expected a DomainError');
}

describe('assemblePrompt is deterministic', () => {
	it('reads the same text from the same database content, in the order base, role, override | internal context, assignment', () => {
		const first = assemble(world(), { ...cloud, extra_prompt: 'Answer in short sentences.' });
		const second = assemble(world(), { ...cloud, extra_prompt: 'Answer in short sentences.' });
		expect(second).toEqual(first);
		expect(`${first.system}\n\n===== user =====\n\n${first.user}`).toMatchSnapshot();

		const order = (text: string, markers: string[]) =>
			markers.map((marker) => text.indexOf(marker));
		const systemOrder = order(first.system, [
			BASE_PROMPT.full,
			'## Step',
			'## Override — takes precedence'
		]);
		expect(systemOrder.every((at) => at >= 0)).toBe(true);
		expect(systemOrder).toEqual([...systemOrder].sort((a, b) => a - b));
		expect(first.user.indexOf('## Internal context — never copy into repository artifacts')).toBe(
			0
		);
		expect(first.user.indexOf('## Assignment')).toBeGreaterThan(0);
	});
});

describe('override', () => {
	it('comes last under its own heading, so it wins over a contradicting role', () => {
		const w = world();
		const { system } = assemble(
			w,
			{ ...cloud, extra_prompt: 'Do not move the ticket.' },
			{ override: 'Stop after the first task.' }
		);
		expect(
			system.endsWith(
				'## Override — takes precedence\nDo not move the ticket.\n\nStop after the first task.'
			)
		).toBe(true);
		expect(system.indexOf('Do not move the ticket.')).toBeGreaterThan(
			system.indexOf('Stop: move the ticket to Review once the result is delivered.')
		);
	});

	it('leaves the override out when neither profile nor run sets one', () => {
		expect(assemble(world()).system).not.toContain('## Override');
	});
});

describe('base prompt', () => {
	it.each(['full', 'compact'] as const)(
		'the %s variant states the relation reading, the defaults, the thinking rule and the handoff',
		(variant) => {
			const base = BASE_PROMPT[variant];
			expect(base).toContain('A blocks B = A must be finished before B starts');
			expect(base).toContain(
				'one process, no ORM, add dependencies sparingly, no required environment variables'
			);
			expect(base).toContain('think briefly; decide, change, verify — one small step at a time');
			expect(base).toContain('`request_human`');
			expect(base).toContain(HANDOFF_TEMPLATE);
			expect(base).toContain('`finish_step` as your last action');
			expect(base).not.toMatch(/move_ticket|approve_review|allowed move/);
		}
	);

	it.each(['full', 'compact'] as const)(
		'the %s variant says the agent can only act on the board and forbids claiming that anything ran',
		(variant) => {
			const base = BASE_PROMPT[variant];
			expect(base).toContain('Your tools act only on this board');
			expect(base).toContain('no file, shell or execution tool');
			expect(base).toContain('nothing is compiled, run or tested');
			expect(base).toContain(
				'Deliver code as a fenced block in a comment, marked "Unverified: not compiled, run or tested."'
			);
			expect(base).toMatch(/never claim that something was compiled, run or tested/i);
		}
	);

	it('the full variant names every studio MCP tool the agent has', async () => {
		const w = world();
		const { tools } = (await asRunOf(w.db, w.parser, 'tools/list')) as {
			tools: { name: string }[];
		};
		expect(tools.length).toBeGreaterThan(0);
		for (const { name } of tools) expect(BASE_PROMPT.full).toContain(`\`${name}\``);
	});

	it('the handoff template names its sections in order and stays within 25 lines', () => {
		const sections = ['Summary', 'Changes/Commits', 'Verification', 'Decisions', 'Open', 'Next'];
		const at = sections.map((section) => HANDOFF_TEMPLATE.indexOf(section));
		expect(at.every((index) => index >= 0)).toBe(true);
		expect(at).toEqual([...at].sort((a, b) => a - b));
		expect(HANDOFF_TEMPLATE).toContain('at most 25 lines');
	});

	it('keeps the internal context out of the system part, in its own block of the user part', () => {
		const prompt = assemble(world());
		expect(prompt.system).not.toContain('Write the config parser');
		expect(prompt.user).toMatch(/^## Internal context — never copy into repository artifacts\n/);
		expect(prompt.user).toContain('Write the config parser');
	});

	it('adds the commit-subject rule for a public repository only', () => {
		const w = world();
		expect(assemble(w, cloud, { publicRepository: true }).user).toContain(
			'in repository artifacts only (STU-1) in the commit subject'
		);
		expect(assemble(w).user).not.toContain('commit subject');
	});
});

describe('assignment', () => {
	it('names the ticket and its step, points to the result and the end of its goal, and keeps refining in the refine step', () => {
		const { user } = assemble(world());
		expect(user.slice(user.indexOf('## Assignment'))).toBe(
			'## Assignment\n' +
				'Work STU-1 in the step "implement": do what your goal for this step says, deliver the result it names and end the step with finish_step. ' +
				'Refine the ticket (rewrite its scope, description or acceptance criteria) only in the refine step or when your goal asks for it. ' +
				'The internal context above is current: start with the work, not with `get_ticket`.'
		);
	});
});

describe('assignment without a step contract', () => {
	it('tells the agent to change nothing and not to call finish_step in a step without an agent role', () => {
		const w = world();
		const { user } = assemblePrompt(w.db, {
			ticketId: w.ticket('Waiting', 'Backlog'),
			profile: cloud
		});
		const assignment = user.slice(user.indexOf('## Assignment'));
		expect(assignment).toContain('Change nothing and do not call finish_step');
		expect(assignment).not.toMatch(/end the step with finish_step/);
	});
});

describe('internal context', () => {
	it('lists tasks with ids, relations with their reading, comments and linked notes', () => {
		const w = world();
		const { user: text } = assemble(w);
		const [done, open] = w.db
			.prepare('SELECT id FROM tasks WHERE ticket_id = ? ORDER BY id')
			.all(w.parser)
			.map((r) => r.id as number);
		expect(text).toContain(`- [x] ${done}: Parser reads key=value lines`);
		expect(text).toContain(`- [ ] ${open}: Parser rejects duplicate keys`);
		expect(text).toContain('- waits for STU-2 "Define the config format", still blocking');
		expect(text).toContain('- blocks STU-3 "Document the config file"');
		expect(text).toContain('Duplicate keys are an error, not a warning.');
		expect(text).toContain('Lines are key=value; # starts a comment.');
	});

	it('shows a note linked to the ticket twice once, with both relations', () => {
		const w = world();
		const { id } = w.db.prepare("SELECT id FROM notes WHERE slug = 'config-format'").get() as {
			id: number;
		};
		notes.linkTicket(w.db, user, id, w.parser, 'documents');
		const { user: context } = assemble(w);
		expect(context).toContain('#### config-format: About config-format (documents, references)');
		expect(context.match(/#### config-format:/g)).toHaveLength(1);
	});

	it('names the way to the full text of a comment longer than the preview', () => {
		const w = world();
		const { id } = board.addComment(w.db, user, w.parser, 'L'.repeat(2000));
		expect(assemble(w).user).toContain(`(cut; get_ticket {"comment": ${id}} reads it in full)`);
	});

	it('shows a related ticket of another project only by its ref', () => {
		const w = world();
		const otherProject = board.createProject(w.db, user, { key: 'OTH', name: 'Other' }).id;
		const foreign = board.createTicket(w.db, user, otherProject, { title: 'Foreign plan' }).id;
		board.linkRelation(w.db, user, foreign, w.parser, 'blocks');
		const { user: context } = assemble(w);
		expect(context).toContain('- waits for OTH-1 (other project)');
		expect(context).not.toContain('Foreign plan');
	});
});

describe('budget', () => {
	// The default context of 32k tokens gives a prompt budget of 11,468 tokens, about 45,800 characters.
	it('cuts note bodies to slug and title first and keeps every comment', () => {
		const w = world();
		w.note(w.parser, 'large-note', 'n'.repeat(48_000));
		tenComments(w);
		const prompt = assemble(w, local);
		expect(prompt.user).not.toContain('nnnn');
		expect(prompt.user).toContain('- large-note: About large-note (references)');
		expect(prompt.user).toContain('Keep the parser free of dependencies.');
		expect(prompt.user).toContain('Comment 10 ');
		expect(prompt.blocks.find((b) => b.name === 'notes')?.truncated).toBe(true);
		expect(prompt.blocks.find((b) => b.name === 'comments')?.truncated).toBe(false);
	});

	it('then keeps only the last 3 comments', () => {
		const w = world();
		w.note(w.parser, 'large-note', 'n'.repeat(16_000));
		w.setDescription(w.parser, 'd'.repeat(36_000));
		tenComments(w);
		const prompt = assemble(w, local);
		expect(prompt.user).not.toContain('Comment 7 ');
		expect(['Comment 8 ', 'Comment 9 ', 'Comment 10 '].every((c) => prompt.user.includes(c))).toBe(
			true
		);
		expect(prompt.blocks.find((b) => b.name === 'comments')?.truncated).toBe(true);
		expect(prompt.blocks.find((b) => b.name === 'ticket')?.truncated).toBe(false);
	});

	it('then leaves out all comments, and only then cuts the description at 8,000 characters', () => {
		const w = world();
		tenComments(w);
		w.setDescription(w.parser, 'd'.repeat(40_000));
		expect(assemble(w, local).user).not.toContain('Comment ');
		expect(assemble(w, local).user).toContain('d'.repeat(40_000));

		w.setDescription(w.parser, 'd'.repeat(60_000));
		const prompt = assemble(w, local);
		expect(prompt.user).toContain(`${'d'.repeat(8000)} [truncated`);
		expect(prompt.user).not.toContain('d'.repeat(8001));
		expect(prompt.blocks.find((b) => b.name === 'ticket')?.truncated).toBe(true);
	});

	it('never cuts tasks', () => {
		const w = world();
		board.addTasks(
			w.db,
			user,
			w.parser,
			Array.from({ length: 40 }, (_, i) => `Criterion ${i} `.padEnd(190, 'c'))
		);
		w.setDescription(w.parser, 'd'.repeat(60_000));
		const prompt = assemble(w, local);
		expect(prompt.user).toContain('Criterion 39 ');
		expect(prompt.blocks.filter((b) => b.name === 'tasks').every((b) => !b.truncated)).toBe(true);
	});

	it('refuses with prompt_too_large and a way out when even the cut prompt exceeds the budget', () => {
		const err = tooLargeError(() =>
			assemble(world(), { ...local, extra_prompt: 'r'.repeat(50_000) })
		);
		expect(err.code).toBe('prompt_too_large');
		expect(err.hint).toMatch(/Notes/);
		expect(err.hint).toMatch(/kleiner schneiden/);
		expect(err.hint).toMatch(/mehr Kontext/);
	});

	it("plans with the model's context: a 128k model fits what a 32k model cannot", () => {
		const profile = { ...local, model: 'qwen3.6-35b', extra_prompt: 'r'.repeat(50_000) };
		expect(() => assemble(world(), profile)).not.toThrow();
	});
});

describe('output nothing can produce', () => {
	// Board agents have no execution tool, so a prompt asking for test or command output gets invented output back.
	const ASKS_FOR_EXECUTION_OUTPUT: RegExp[] = [
		/verification output/i,
		/real output/i,
		/commands? you ran/i,
		/failing test/i,
		/a test that fails/i,
		/mutation that survives/i,
		/test-first/i,
		/\b(compile|execute|run) (it|the code|your code|the tests?)\b/i
	];

	/** Every default role reaches the model through the prompt of a ticket in its column, in both variants. */
	function promptsOfEveryDefaultRole() {
		const w = world();
		const variants = { DEF: 'software', KNW: 'knowledge' } as const;
		return Object.entries(variants).flatMap(([key, variant]) => {
			const projectId = board.createProject(w.db, user, { key, name: key }, variant).id;
			const columns = (
				w.db.prepare('SELECT id, name, step FROM columns WHERE project_id = ?').all(projectId) as {
					id: number;
					name: string;
					step: Step;
				}[]
			).filter(({ step }) => ROLES[step] !== undefined);
			return columns.flatMap(({ id, name }) => {
				const ticketId = board.createTicket(w.db, user, projectId, {
					title: `Ticket in ${name}`,
					column_id: id
				}).id;
				return [cloud, local].map((profile) => assemblePrompt(w.db, { ticketId, profile }));
			});
		});
	}

	it('is asked for by no part of any prompt: base prompts, handoff template, default roles or assignment', () => {
		const prompts = promptsOfEveryDefaultRole();
		expect(prompts).toHaveLength(14);
		expect(prompts.every((prompt) => prompt.system.includes('## Step: '))).toBe(true);
		const texts = [BASE_PROMPT.full, BASE_PROMPT.compact, HANDOFF_TEMPLATE].concat(
			prompts.map((prompt) => `${prompt.system}\n${prompt.user}`)
		);
		for (const text of texts)
			for (const pattern of ASKS_FOR_EXECUTION_OUTPUT) expect(text).not.toMatch(pattern);
	});
});

describe('variant and size', () => {
	it('keeps the compact base prompt within 500 and the full one within 1,200 tokens (characters / 4)', () => {
		expect(Math.ceil(BASE_PROMPT.compact.length / 4)).toBeLessThanOrEqual(500);
		expect(Math.ceil(BASE_PROMPT.full.length / 4)).toBeLessThanOrEqual(1200);
	});

	it.each(['compact', 'full'] as const)(
		'tells agents in the %s prompt which words the human reads for critique, acceptance and run',
		(variant) => {
			expect(BASE_PROMPT[variant]).toContain(
				'`critique` = review („Prüfen“), `acceptance` = approval („Freigabe“), run = run („Durchlauf“)'
			);
		}
	);

	it('uses the compact variant for the local pool and the full one otherwise', () => {
		const w = world();
		expect(assemble(w, local).system.startsWith(BASE_PROMPT.compact)).toBe(true);
		expect(assemble(w, cloud).system.startsWith(BASE_PROMPT.full)).toBe(true);
	});

	it('lets the profile parameter prompt_variant override the pool default', () => {
		const w = world();
		expect(
			assemble(w, { ...local, params: { prompt_variant: 'full' } }).system.startsWith(
				BASE_PROMPT.full
			)
		).toBe(true);
		expect(
			assemble(w, { ...cloud, params: { prompt_variant: 'compact' } }).system.startsWith(
				BASE_PROMPT.compact
			)
		).toBe(true);
	});
});

describe('coding agent', () => {
	/** The system prompt of a coding agent run on a new ticket in the step. */
	function systemIn(step: Step) {
		const w = world();
		const column = board.columns(w.db, w.projectId).find((c) => c.step === step)!;
		const ticketId = board.createTicket(w.db, user, w.projectId, {
			title: `Ticket in ${step}`,
			column_id: column.id
		}).id;
		return assemblePrompt(w.db, { ticketId, profile: coding }).system;
	}

	it.each(['refine', 'plan', 'implement', 'critique'] as const)(
		'is told in %s to read the repository, to change files only when implementing and what to do when refused',
		(step) => {
			const system = systemIn(step);
			expect(system).toMatchSnapshot();
			expect(system.startsWith(BASE_PROMPT.coding)).toBe(true);
			expect(system).toContain(
				'Read the repository in any step; change files only in the implement step, and only inside the worktree.'
			);
			expect(system).toContain('Do not work around a refusal');
			expect(system).toContain('Claim only what you really ran, with its real result.');
			expect(system).not.toContain('no file, shell');
			expect(system).not.toContain('Unverified: not compiled, run or tested');
		}
	);

	it('is told to commit on the current branch with real check results and to leave the repository safe when implementing', () => {
		const system = systemIn('implement');
		expect(system).toContain('a commit on the current branch with the subject `<what> (<REF>)`');
		expect(system).toContain('the real result of each check');
		expect(system).toContain('Do not push');
		expect(system).toContain('do not switch branches');
		expect(system).toContain('do not use `git reset --hard` or `git clean`');
		expect(system).toContain('stop every process you started');
		expect(system).toContain('finish_step with blocked and say what was refused');
	});

	it('is told as a critic to bring evidence from the repository and to change and commit nothing', () => {
		const system = systemIn('critique');
		expect(system).toContain(
			'evidence from the repository: a failing test or check with its output'
		);
		expect(system).toContain('Change no files and commit nothing.');
		expect(system).toContain(
			'Decide yourself and ask nobody for approval: end with finish_step, the human approves afterwards.'
		);
		expect(system).not.toContain('evidence you can give from the board');
	});

	it('gets the coding base prompt whatever prompt variant the profile asks for', () => {
		const w = world();
		for (const prompt_variant of ['full', 'compact']) {
			const { system } = assemble(w, { ...coding, params: { prompt_variant } });
			expect(system.startsWith(BASE_PROMPT.coding)).toBe(true);
		}
	});

	it('keeps the conventions and the handoff of the full base prompt within 1,200 tokens (characters / 4)', () => {
		const conventions = (base: string) => base.slice(base.indexOf('## Conventions'));
		expect(conventions(BASE_PROMPT.coding)).toBe(
			conventions(BASE_PROMPT.full).replace('Do not explore.', 'Do not explore the board.')
		);
		expect(BASE_PROMPT.coding).toContain(HANDOFF_TEMPLATE);
		expect(Math.ceil(BASE_PROMPT.coding.length / 4)).toBeLessThanOrEqual(1200);
	});

	it('shows call forms that the schema of each tool accepts', async () => {
		const w = world();
		const { tools } = (await asRunOf(w.db, w.parser, 'tools/list')) as {
			tools: { name: string; inputSchema: JsonSchemaType }[];
		};
		const forms = [...BASE_PROMPT.coding.matchAll(/^- `(\w+)` (\{.*\})/gm)];
		expect(forms.map(([, name]) => name)).toEqual([
			'add_tasks',
			'complete_tasks',
			'add_comment',
			'finish_step',
			'update_ticket',
			'request_human'
		]);
		for (const [, name, example] of forms) {
			const { inputSchema } = tools.find((tool) => tool.name === name)!;
			const validator = fromJsonSchema(inputSchema)['~standard'];
			const { issues } = await validator.validate(JSON.parse(example));
			expect(issues, name).toBeUndefined();
		}
		const finishStep = tools.find((tool) => tool.name === 'finish_step')!;
		const { result } = finishStep.inputSchema.properties as { result: { enum: string[] } };
		const allowed = result.enum.map((value) => `"${value}"`);
		expect(BASE_PROMPT.coding).toContain(
			`result is ${allowed.slice(0, -1).join(', ')} or ${allowed.at(-1)}`
		);
	});

	it('is told that only request_human reaches the human, not a question tool of its own', () => {
		expect(BASE_PROMPT.coding).toContain(
			'Only `request_human` reaches the human: nobody sees what you ask with a question tool of your own.'
		);
	});

	it('is told how to reach studio tools that are not listed one by one', () => {
		expect(BASE_PROMPT.coding).toContain(
			'If the studio tools are not listed one by one, call them through your tool that runs other tools'
		);
		expect(BASE_PROMPT.coding).toContain(
			'in opencode that is `execute` with the code `await tools.studio.complete_tasks({task_ids: [1]})`'
		);
	});

	it('is told every studio MCP tool by name', async () => {
		const w = world();
		const { tools } = (await asRunOf(w.db, w.parser, 'tools/list')) as {
			tools: { name: string }[];
		};
		expect(tools.length).toBeGreaterThan(0);
		for (const { name } of tools) expect(BASE_PROMPT.coding).toContain(`\`${name}\``);
	});
});

describe('blocks and estimate', () => {
	it('name every block in prompt order with its characters and whether it was cut', () => {
		const prompt = assemble(world(), { ...cloud, extra_prompt: 'Answer in short sentences.' });
		expect(prompt.blocks.map((b) => b.name)).toEqual([
			'base',
			'role',
			'override',
			'ticket',
			'tasks',
			'relations',
			'comments',
			'notes',
			'assignment'
		]);
		expect(prompt.blocks.every((b) => b.chars > 0 && b.truncated === false)).toBe(true);
		const separators = 2 * (prompt.blocks.length - 2);
		expect(prompt.blocks.reduce((sum, b) => sum + b.chars, 0) + separators).toBe(
			prompt.system.length + prompt.user.length
		);
		expect(prompt.estimate).toBe(Math.ceil((prompt.system.length + prompt.user.length) / 4));
	});
});

describe('tool names', () => {
	const SNAKE_CASE = /\b[a-z]+(?:_[a-z]+)+\b/g;
	// The context also quotes domain messages, so only the names it puts in backticks claim to be tools.
	const BACKTICKED_SNAKE_CASE = /(?<=`)[a-z]+(?:_[a-z]+)+(?=`)/g;

	async function registeredToolVocabulary() {
		const w = world();
		const { tools } = (await asRunOf(w.db, w.parser, 'tools/list')) as {
			tools: { name: string; inputSchema: { properties?: object } }[];
		};
		return new Set(tools.flatMap((t) => [t.name, ...Object.keys(t.inputSchema.properties ?? {})]));
	}

	it('names only registered studio MCP tools and their arguments, in the base prompt and the internal context, cut or not', async () => {
		const vocabulary = await registeredToolVocabulary();
		const cut = fullyCutPrompt();
		expect(cut.blocks.filter((b) => b.truncated).map((b) => b.name)).toEqual([
			'ticket',
			'comments',
			'notes'
		]);
		const inBase = [BASE_PROMPT.full, BASE_PROMPT.compact].flatMap(
			(text) => text.match(SNAKE_CASE) ?? []
		);
		const inContext = [assemble(world(), local).user, cut.user].flatMap(
			(text) => text.match(BACKTICKED_SNAKE_CASE) ?? []
		);
		expect(inContext).toContain('notes_get');
		const named = new Set([...inBase, ...inContext]);
		expect([...named].filter((name) => !vocabulary.has(name))).toEqual([]);
	});
});

describe('boundaries shared with get_ticket', () => {
	it('masks a stored secret in the context before it reaches the model', () => {
		const w = world();
		const secret = 'sk-test-prompt-secret-4711';
		setSecret(w.db, 'probe', secret, false, randomBytes(32));
		w.comment(w.parser, `the key is ${secret}`, 3);
		const { user: context } = assemble(w);
		expect(context).not.toContain(secret);
		expect(context).toContain('[secret:probe]');
	});

	it('leaves out a note of another project, even one a human linked to the ticket', () => {
		const w = world();
		const otherProject = board.createProject(w.db, user, { key: 'OTH', name: 'Other' }).id;
		const foreign = notes.createNote(w.db, user, {
			slug: 'foreign-plan',
			title: 'Foreign plan',
			body: 'confidential body',
			projectIds: [otherProject]
		}).id;
		notes.linkTicket(w.db, user, foreign, w.parser, 'references');
		const { user: context } = assemble(w);
		expect(context).not.toContain('foreign-plan');
		expect(context).not.toContain('confidential body');
	});

	it('leaves out an archived note', () => {
		const w = world();
		const old = notes.createNote(w.db, user, {
			slug: 'old-plan',
			title: 'Old plan',
			body: 'outdated body',
			projectIds: [w.projectId]
		}).id;
		notes.linkTicket(w.db, user, old, w.parser, 'references');
		notes.archiveNote(w.db, user, old);
		expect(assemble(w).user).not.toContain('old-plan');
	});

	it('writes nothing and announces nothing', () => {
		const w = world();
		const events: StudioEvent[] = [];
		const unsubscribe = subscribe((event) => events.push(event));
		const changes = () => (w.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
		const before = changes();
		assemble(w);
		unsubscribe();
		expect(changes()).toBe(before);
		expect(events).toEqual([]);
	});
});

/** Runs of STU-1 for the previous state; each one continues the run before it, as the runner queues a resumed run. */
function runsOf(w: World) {
	const profileId = runs.createProfile(w.db, user, {
		name: 'resuming',
		executor: 'builtin',
		provider: 'openai-compatible',
		model: 'm'
	}).id;
	const queued = (resumedFrom?: number) =>
		runs.createRun(w.db, user, {
			ticketId: w.parser,
			profileId,
			resumedFromRunId: resumedFrom,
			resumeReason: resumedFrom === undefined ? undefined : 'recovery'
		}).id;
	const started = (resumedFrom?: number) => {
		const id = queued(resumedFrom);
		runs.startRun(w.db, system, id);
		return id;
	};
	const event = (runId: number, e: Parameters<typeof runs.appendEvent>[3]) =>
		runs.appendEvent(w.db, { kind: 'agent', runId }, runId, e);
	const pause = (runId: number, handoff: { text: string; generated?: true }) => {
		event(runId, { type: 'message', key: 'handoff', payload: handoff });
		runs.finishRun(w.db, system, runId, { state: 'paused' });
	};
	/** The run `answerQuestion` queued to continue the paused run. */
	const followUp = (pausedRunId: number) =>
		(
			w.db
				.prepare("SELECT id FROM runs WHERE resumed_from_run_id = ? AND state = 'queued'")
				.get(pausedRunId) as { id: number }
		).id;
	return { queued, started, event, pause, followUp };
}

const assembleRun = (w: World, runId: number) =>
	assemblePrompt(w.db, { id: runId, ticketId: w.parser, profile: cloud });
const previousState = (prompt: AssembledPrompt) =>
	prompt.user.slice(
		prompt.user.indexOf('## Previous state'),
		prompt.user.indexOf('\n\n## Assignment')
	);

/** A run that asked the human, got stuck twice and was paused; the human answered its question. */
function answeredRun(w: World, r: ReturnType<typeof runsOf>) {
	const first = r.started();
	const intervention = (attempt: number, reason: string, hint: string) =>
		r.event(first, {
			type: 'intervention',
			payload: { kind: 'stagnation', attempt, max: 2, reason, hint }
		});
	intervention(1, 'The same search ran 6 times without progress.', 'Search once, then decide.');
	intervention(
		2,
		'The exact edit of src/parser.ts failed 3 times.',
		'Do not inspect bytes; replace by line number or rewrite the block.'
	);
	const question = requestHuman(w.db, { kind: 'agent', runId: first }, w.parser, {
		question: 'Reject or merge duplicate keys?',
		options: [
			{ label: 'Reject them', effect: 'a parse error names the line' },
			{ label: 'Merge them' }
		]
	}).id;
	r.pause(first, {
		text: 'Summary: the parser reads key=value lines.\nOpen: duplicate keys.\nNext: reject duplicate keys.'
	});
	answerQuestion(w.db, user, question, { option: 1 });
	return { first, question };
}

describe('previous state', () => {
	it("shows a resumed run the handoff, the human's answer and what not to try again of the run it continues", () => {
		const w = world();
		const r = runsOf(w);
		const { first } = answeredRun(w, r);
		runs.finishRun(w.db, system, r.followUp(first), { state: 'cancelled' });
		const prompt = assembleRun(w, r.queued(first));
		expect(previousState(prompt)).toMatchSnapshot();
		expect(previousState(prompt)).not.toContain('Search once');
		expect(prompt.blocks.map((b) => b.name).slice(-2)).toEqual(['previous_state', 'assignment']);
	});

	it('structures a chosen escalation option by its label, the same way as any other option answer', () => {
		const w = world();
		const r = runsOf(w);
		const first = r.started();
		const question = requestHuman(w.db, { kind: 'agent', runId: first }, w.parser, {
			question: 'Wie weiter?',
			options: [
				{ label: 'Neuer Versuch mit frischem Kontext und meinem Hinweis' },
				{ label: 'Aufgabe verkleinern: nur den nächsten prüfbaren Schritt' },
				{
					label: 'Aufhören: Stand als Kommentar festhalten, Ticket bleibt beim Menschen',
					stopsRun: true
				}
			]
		}).id;
		r.pause(first, { text: 'Handoff of the stuck run.' });
		answerQuestion(w.db, user, question, { option: 1 });
		const prompt = assembleRun(w, r.followUp(first));
		expect(previousState(prompt)).toContain(
			'Answer: 1. Neuer Versuch mit frischem Kontext und meinem Hinweis'
		);
	});

	it('tells a run that resumes a run the human halted why it paused; the halt dropped the unfinished step, so there is no handoff', () => {
		const w = world();
		const halted = runsOf(w).started();
		pauseRun(w.db, user, halted);
		const block = previousState(assembleRun(w, resumeRun(w.db, user, halted).id));
		expect(block).toBe(
			`## Previous state — continuation 1\nThis run continues run ${halted}, which paused because the human halted it. Go on from its state instead of starting over.`
		);
	});

	it('is left out for a run that continues no other run and for the preview without a run', () => {
		const w = world();
		const run = runsOf(w).started();
		expect(assembleRun(w, run).blocks.map((b) => b.name)).not.toContain('previous_state');
		expect(assemble(w).user).not.toContain('## Previous state');
	});

	it('shows only the handoff of the last run of a chain of three and counts the continuations', () => {
		const w = world();
		const r = runsOf(w);
		const first = r.started();
		r.pause(first, { text: 'Handoff of the first run.' });
		const second = r.started(first);
		r.pause(second, { text: 'Handoff of the second run.', generated: true });
		const block = previousState(assembleRun(w, r.queued(second)));
		expect(block).toContain('## Previous state — continuation 2');
		expect(block).toContain('Handoff of the second run.');
		expect(block).toContain('generated from its events');
		expect(block).not.toContain('Handoff of the first run.');
		expect(block.length / 4).toBeLessThanOrEqual(1500);
	});

	it('stays within 1,500 tokens by cutting the end of an overlong handoff, and keeps what not to try again', () => {
		const w = world();
		const r = runsOf(w);
		const { first } = answeredRun(w, r);
		w.db
			.prepare(
				"UPDATE run_events SET payload = json_object('text', ?) WHERE run_id = ? AND idempotency_key = 'handoff'"
			)
			.run('h'.repeat(20_000), first);
		const prompt = assembleRun(w, r.followUp(first));
		const block = prompt.blocks.find((b) => b.name === 'previous_state')!;
		expect(block.chars / 4).toBeLessThanOrEqual(1500);
		expect(block.truncated).toBe(true);
		expect(previousState(prompt)).toContain('replace by line number');
		expect(previousState(prompt)).toMatch(/h\n\[handoff cut to fit 1,500 tokens\]$/);
	});

	it('gives a resumed run only the short form of a long question, since the findings are in the comments', () => {
		const w = world();
		const r = runsOf(w);
		const first = r.started();
		const question = requestHuman(w.db, { kind: 'agent', runId: first }, w.parser, {
			question: `Which format?\n\nFindings:\n${'long finding text '.repeat(200)}`,
			options: [{ label: 'CSV' }]
		}).id;
		r.pause(first, { text: 'Summary: waiting.' });
		answerQuestion(w.db, user, question, { option: 1 });
		const state = previousState(assembleRun(w, r.followUp(first)));
		expect(state).toContain('Question: Which format?\n');
		expect(state).not.toContain('long finding text');
	});

	it("reads the human's answer without collecting it, so the human can still retract it until the run shows a first sign of life", () => {
		const w = world();
		const r = runsOf(w);
		const { first, question } = answeredRun(w, r);
		const resumed = r.followUp(first);
		const events: StudioEvent[] = [];
		const unsubscribe = subscribe((event) => events.push(event));
		const changes = () => (w.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
		const before = changes();
		const prompt = assembleRun(w, resumed);
		unsubscribe();
		expect(changes()).toBe(before);
		expect(events).toEqual([]);
		expect(prompt.user).toContain('Answer: ');
		expect(() => retractAnswer(w.db, user, question)).not.toThrow();
	});
});

describe('resume history', () => {
	const PLENTY = 100_000;
	type StoredEvent = Parameters<typeof runs.appendEvent>[3];
	const message = (step: number, text: string): StoredEvent => ({
		type: 'message',
		key: `step:${step}:message`,
		payload: { step, text }
	});
	const reasoning = (step: number, text: string): StoredEvent => ({
		type: 'reasoning',
		key: `step:${step}:reasoning`,
		payload: { step, text, charsTotal: text.length }
	});
	const toolCall = (step: number, id: string, tool: string, args: object): StoredEvent => ({
		type: 'tool_call',
		key: id,
		payload: { step, tool, args, target: '', reason: '', reason_source: '', next_hint: '' }
	});
	const toolResult = (step: number, id: string, tool: string, result: string, isError = false) =>
		({
			type: 'tool_result',
			key: `${id}:result`,
			payload: { step, tool, result, isError, result_summary: '' }
		}) satisfies StoredEvent;
	const stepEnd = (step: number): StoredEvent => ({
		type: 'log',
		key: `step:${step}`,
		payload: { kind: 'step', step, finishReason: 'tool-calls', ms: 1 }
	});

	/** A run of STU-1 that records `events`, then pauses and is continued for `reason` (null: after the human's answer). */
	function continuation(events: StoredEvent[], reason: ResumeReason | null = 'halt') {
		const w = world();
		const profileId = runs.createProfile(w.db, user, {
			name: 'resuming',
			executor: 'builtin',
			provider: 'openai-compatible',
			model: 'm'
		}).id;
		const previous = runs.createRun(w.db, user, { ticketId: w.parser, profileId }).id;
		runs.startRun(w.db, system, previous);
		for (const e of events) runs.appendEvent(w.db, { kind: 'agent', runId: previous }, previous, e);
		runs.finishRun(w.db, system, previous, { state: 'paused' });
		const resumed = runs.createRun(w.db, user, {
			ticketId: w.parser,
			profileId,
			resumedFromRunId: previous,
			resumeReason: reason ?? undefined
		}).id;
		return { w, previous, resumed };
	}

	/**
	 * A chain of runs on one ticket, each recording its own `events` and then pausing; each hop after the first resumes
	 * the one before it for `reason` (undefined: the first run has none). Returns the run ids, oldest first.
	 */
	function chainOf(hops: { events: StoredEvent[]; reason?: ResumeReason | null }[]) {
		const w = world();
		const profileId = runs.createProfile(w.db, user, {
			name: 'chain',
			executor: 'builtin',
			provider: 'openai-compatible',
			model: 'm'
		}).id;
		const ids: number[] = [];
		let previous: number | undefined;
		for (const hop of hops) {
			const id = runs.createRun(w.db, user, {
				ticketId: w.parser,
				profileId,
				resumedFromRunId: previous,
				resumeReason: previous === undefined ? undefined : (hop.reason ?? undefined)
			}).id;
			runs.startRun(w.db, system, id);
			for (const e of hop.events) runs.appendEvent(w.db, { kind: 'agent', runId: id }, id, e);
			runs.finishRun(w.db, system, id, { state: 'paused' });
			ids.push(id);
			previous = id;
		}
		return { w, ids };
	}

	const commentStep = [
		message(1, 'I will comment.'),
		toolCall(1, 'call-1', 'add_comment', { text: 'first' }),
		toolResult(1, 'call-1', 'add_comment', '{"comment_id":1}'),
		stepEnd(1)
	];
	const commentTurns = [
		{
			role: 'assistant',
			content: [
				{ type: 'text', text: 'I will comment.' },
				{
					type: 'tool-call',
					toolCallId: 'call-1',
					toolName: 'add_comment',
					input: { text: 'first' }
				}
			]
		},
		{
			role: 'tool',
			content: [
				{
					type: 'tool-result',
					toolCallId: 'call-1',
					toolName: 'add_comment',
					output: { type: 'text', value: '{"comment_id":1}' }
				}
			]
		}
	];

	/** A second run's single completed step, distinct from `commentStep`, for chain tests spanning more than one run. */
	const secondStep = [
		message(1, 'Second run here.'),
		toolCall(1, 'call-2', 'move_ticket', { column_id: 5 }),
		toolResult(1, 'call-2', 'move_ticket', '{"moved":true}'),
		stepEnd(1)
	];
	const secondTurns = [
		{
			role: 'assistant',
			content: [
				{ type: 'text', text: 'Second run here.' },
				{
					type: 'tool-call',
					toolCallId: 'call-2',
					toolName: 'move_ticket',
					input: { column_id: 5 }
				}
			]
		},
		{
			role: 'tool',
			content: [
				{
					type: 'tool-result',
					toolCallId: 'call-2',
					toolName: 'move_ticket',
					output: { type: 'text', value: '{"moved":true}' }
				}
			]
		}
	];

	it('gives a run that continues another its messages, tool calls with their arguments and tool results as turns', () => {
		const { w, resumed } = continuation([
			{ type: 'log', payload: { kind: 'prompt', estimate: 900, toolTokens: 1200, blocks: [] } },
			...commentStep,
			toolCall(2, 'call-2', 'move_ticket', { column_id: 99 }),
			toolResult(2, 'call-2', 'move_ticket', 'Spalte 99 gibt es nicht.', true),
			stepEnd(2),
			message(3, 'Stopped: the column is missing.'),
			stepEnd(3),
			{ type: 'message', key: 'handoff', payload: { text: 'Stopped: the column is missing.' } }
		]);
		expect(resumeHistoryOf(w.db, resumed, PLENTY)).toEqual([
			...commentTurns,
			{
				role: 'assistant',
				content: [
					{
						type: 'tool-call',
						toolCallId: 'call-2',
						toolName: 'move_ticket',
						input: { column_id: 99 }
					}
				]
			},
			{
				role: 'tool',
				content: [
					{
						type: 'tool-result',
						toolCallId: 'call-2',
						toolName: 'move_ticket',
						output: { type: 'error-text', value: 'Spalte 99 gibt es nicht.' }
					}
				]
			},
			{ role: 'assistant', content: [{ type: 'text', text: 'Stopped: the column is missing.' }] }
		]);
	});

	it('leaves the handoff out of the prompt of a run that gets the conversation, and says where it is', () => {
		const { w, previous, resumed } = continuation([
			...commentStep,
			{ type: 'message', key: 'handoff', payload: { text: 'Commented, next: the tests.' } }
		]);
		const prompt = assemblePrompt(
			w.db,
			{ id: resumed, ticketId: w.parser, profile: cloud },
			{ history: true }
		);
		expect(previousState(prompt)).toBe(
			[
				'## Previous state — continuation 1',
				`This run continues run ${previous}, which paused because the human halted it. Go on from its state instead of starting over.`,
				'',
				`### Conversation of run ${previous}`,
				`The turns before this message are the work of run ${previous} and the runs it continues, up to the last completed step.`
			].join('\n')
		);
		expect(previousState(assembleRun(w, resumed))).toContain('Commented, next: the tests.');
	});

	it('leaves out the reasoning of every step', () => {
		const { w, resumed } = continuation([
			reasoning(1, 'Let me think about the parser.'),
			...commentStep
		]);
		const history = resumeHistoryOf(w.db, resumed, PLENTY);
		expect(history).toEqual(commentTurns);
		expect(JSON.stringify(history)).not.toContain('Let me think');
	});

	it('replays only completed steps: the unfinished last step is left out with its text, calls and results', () => {
		const { w, resumed } = continuation([
			...commentStep,
			message(2, 'Commenting again.'),
			toolCall(2, 'call-2', 'add_comment', { text: 'second' }),
			toolResult(2, 'call-2', 'add_comment', '{"comment_id":2}'),
			toolCall(2, 'call-3', 'add_comment', { text: 'third' })
		]);
		expect(resumeHistoryOf(w.db, resumed, PLENTY)).toEqual(commentTurns);
	});

	it('pairs every tool call with its result by call id, in the order of the calls, and drops a call without a result', () => {
		const { w, resumed } = continuation([
			toolCall(1, 'call-a', 'get_ticket', {}),
			toolCall(1, 'call-b', 'notes_search', { query: 'config' }),
			toolCall(1, 'call-c', 'add_comment', { text: 'never answered' }),
			toolResult(1, 'call-b', 'notes_search', 'search result'),
			toolResult(1, 'call-a', 'get_ticket', 'ticket result'),
			stepEnd(1)
		]);
		const [assistant, tool] = resumeHistoryOf(w.db, resumed, PLENTY)!;
		expect(assistant.content).toMatchObject([
			{ type: 'tool-call', toolCallId: 'call-a' },
			{ type: 'tool-call', toolCallId: 'call-b' }
		]);
		expect(tool.content).toMatchObject([
			{ toolCallId: 'call-a', toolName: 'get_ticket', output: { value: 'ticket result' } },
			{ toolCallId: 'call-b', toolName: 'notes_search', output: { value: 'search result' } }
		]);
	});

	it('is undefined when the turns exceed the budget, so the run gets the handoff instead', () => {
		const { w, resumed } = continuation(commentStep);
		const tokens = Math.ceil(JSON.stringify(commentTurns).length / 4);
		expect(resumeHistoryOf(w.db, resumed, tokens)).toEqual(commentTurns);
		expect(resumeHistoryOf(w.db, resumed, tokens - 1)).toBeUndefined();
	});

	it('masks a secret that became known after the run recorded it', () => {
		const secret = 'sk-test-history-secret-4711';
		const { w, resumed } = continuation([
			message(1, `The key is ${secret}.`),
			toolCall(1, 'call-1', 'add_comment', { text: secret }),
			toolResult(1, 'call-1', 'add_comment', `stored ${secret}`),
			stepEnd(1)
		]);
		setSecret(w.db, 'probe', secret, false, randomBytes(32));
		const history = JSON.stringify(resumeHistoryOf(w.db, resumed, PLENTY));
		expect(history).not.toContain(secret);
		expect(history.match(/\[secret:probe\]/g)).toHaveLength(3);
	});

	it('is given after a halt, a quota pause and an answer, but not to a fresh run after the context filled up or the run got stuck', () => {
		const historyFor = (reason: ResumeReason | null) => {
			const { w, resumed } = continuation(commentStep, reason);
			return resumeHistoryOf(w.db, resumed, PLENTY);
		};
		expect([historyFor('halt'), historyFor('quota'), historyFor(null)]).toEqual([
			commentTurns,
			commentTurns,
			commentTurns
		]);
		expect([historyFor('context_budget'), historyFor('recovery')]).toEqual([undefined, undefined]);
	});

	it('is undefined for a run that continues no other run and for a run before any completed step', () => {
		const w = world();
		const first = runsOf(w).started();
		expect(resumeHistoryOf(w.db, first, PLENTY)).toBeUndefined();
		const { w: unfinished, resumed } = continuation([message(1, 'Starting.')]);
		expect(resumeHistoryOf(unfinished.db, resumed, PLENTY)).toBeUndefined();
	});

	it('continues a halted run with its conversation: the halt dropped only the unfinished step', () => {
		const w = world();
		const halted = runsOf(w).started();
		for (const e of [...commentStep, message(2, 'Half a thought')])
			runs.appendEvent(w.db, { kind: 'agent', runId: halted }, halted, e);
		pauseRun(w.db, user, halted);
		const resumed = resumeRun(w.db, user, halted).id;
		expect(resumeHistoryOf(w.db, resumed, PLENTY)).toEqual(commentTurns);
	});

	it('gives the third run of a chain with two resumes the completed steps of the first two, in order', () => {
		const secret = 'sk-test-chain-secret-0007';
		const { w, ids } = chainOf([
			{ events: [...commentStep, message(2, `Noted ${secret}.`), stepEnd(2)] },
			{ events: secondStep, reason: null },
			{ events: [], reason: 'halt' }
		]);
		setSecret(w.db, 'probe', secret, false, randomBytes(32));
		expect(resumeHistoryOf(w.db, ids[2], PLENTY)).toEqual([
			...commentTurns,
			{ role: 'assistant', content: [{ type: 'text', text: 'Noted [secret:probe].' }] },
			...secondTurns
		]);
	});

	it('stops collecting at a fresh run in the chain: its own steps still count, its predecessor’s do not', () => {
		const { w, ids } = chainOf([
			{ events: commentStep },
			{ events: secondStep, reason: 'context_budget' },
			{ events: [], reason: 'halt' }
		]);
		expect(resumeHistoryOf(w.db, ids[2], PLENTY)).toEqual(secondTurns);
	});

	it('drops the oldest run first when the budget is tight, and falls back to the handoff if even the direct predecessor alone does not fit', () => {
		const { w, ids } = chainOf([
			{ events: commentStep },
			{ events: secondStep, reason: null },
			{ events: [], reason: 'halt' }
		]);
		const tokensForSecondOnly = Math.ceil(JSON.stringify(secondTurns).length / 4);
		expect(resumeHistoryOf(w.db, ids[2], tokensForSecondOnly)).toEqual(secondTurns);
		expect(resumeHistoryOf(w.db, ids[2], tokensForSecondOnly - 1)).toBeUndefined();
	});

	it('still refuses history to a fresh run itself, even as the last of a longer chain', () => {
		const { w, ids } = chainOf([
			{ events: commentStep },
			{ events: secondStep, reason: null },
			{ events: [], reason: 'context_budget' }
		]);
		expect(resumeHistoryOf(w.db, ids[2], PLENTY)).toBeUndefined();
	});

	const thirdStep = [message(1, 'Third run here.'), stepEnd(1)];
	const thirdTurns = [{ role: 'assistant', content: [{ type: 'text', text: 'Third run here.' }] }];

	it('walks back past halt and quota resumes to the first run of a chain of four', () => {
		const { w, ids } = chainOf([
			{ events: commentStep },
			{ events: secondStep, reason: 'halt' },
			{ events: thirdStep, reason: 'quota' },
			{ events: [], reason: 'halt' }
		]);
		expect(resumeHistoryOf(w.db, ids[3], PLENTY)).toEqual([
			...commentTurns,
			...secondTurns,
			...thirdTurns
		]);
	});

	it('keeps the steps of a fresh run deeper in the chain and stops behind it', () => {
		const { w, ids } = chainOf([
			{ events: commentStep },
			{ events: secondStep, reason: 'recovery' },
			{ events: thirdStep, reason: 'halt' },
			{ events: [], reason: 'halt' }
		]);
		expect(resumeHistoryOf(w.db, ids[3], PLENTY)).toEqual([...secondTurns, ...thirdTurns]);
	});

	it('keeps every run while the whole chain fits the budget exactly, and drops the oldest at one token less', () => {
		const { w, ids } = chainOf([
			{ events: commentStep },
			{ events: secondStep, reason: null },
			{ events: [], reason: 'halt' }
		]);
		const all = [...commentTurns, ...secondTurns];
		const tokens = Math.ceil(JSON.stringify(all).length / 4);
		expect(resumeHistoryOf(w.db, ids[2], tokens)).toEqual(all);
		expect(resumeHistoryOf(w.db, ids[2], tokens - 1)).toEqual(secondTurns);
	});

	it('does not present the turns of several runs as the work of the direct predecessor alone', () => {
		const { w, ids } = chainOf([
			{ events: commentStep },
			{ events: secondStep, reason: null },
			{ events: [], reason: 'halt' }
		]);
		expect(resumeHistoryOf(w.db, ids[2], PLENTY)).toEqual([...commentTurns, ...secondTurns]);
		const prompt = assemblePrompt(
			w.db,
			{ id: ids[2], ticketId: w.parser, profile: cloud },
			{ history: true }
		);
		expect(previousState(prompt)).toContain(
			`The turns before this message are the work of run ${ids[1]} and the runs it continues, up to the last completed step.`
		);
	});
});

describe('the result of a coding agent in the prompt', () => {
	const stored: AgentResult = {
		branch: 'studio/STU-4',
		base: 'abc',
		commits: [{ hash: 'abc1234', subject: 'add the export' }],
		commitTotal: 3,
		stat: [' export.ts | 12 ++++'],
		fileTotal: 2,
		statSummary: '2 files changed, 12 insertions(+)',
		uncommitted: 1
	};

	function withResult(column: string, patch: Partial<AgentResult> = {}) {
		const w = world();
		const ticketId = w.ticket('Export the list', column);
		runs.setWorkspace(w.db, user, w.projectId, { machine: 'box', workspace: 'app' });
		const profileId = runs.createProfile(w.db, user, {
			name: 'coder',
			executor: 'acp',
			agent: 'coder',
			pool: 'runner:box'
		}).id;
		const runId = runs.createRun(w.db, user, { ticketId, profileId }).id;
		runs.startRun(w.db, system, runId);
		runs.appendEvent(w.db, system, runId, {
			type: 'log',
			key: 'result',
			payload: resultPayload('box', { ...stored, ...patch })
		});
		const prompt = (profile = cloud) => assemblePrompt(w.db, { ticketId, profile });
		return { w, ticketId, prompt };
	}

	const resultBlockOf = ({ user }: AssembledPrompt) =>
		/### Result of the coding agent[\s\S]*?(?=\n\n###? |$)/.exec(user)?.[0];

	it.each([
		['a model', cloud],
		['a coding agent', coding]
	])('shows the step critique branch, commits and stat for %s', (_, profile) => {
		expect(resultBlockOf(withResult('Prüfen').prompt(profile))).toMatchSnapshot();
	});

	it('puts every count behind its word, so that one of a kind reads right', () => {
		const { prompt } = withResult('Prüfen', { commitTotal: 3, fileTotal: 2 });

		const text = resultBlockOf(prompt())!;

		expect(text).toContain('Commits: 3, uncommitted changes: 1.');
		expect(text).toMatch(/^… more commits: \d$/m);
		expect(text).toMatch(/^… more files: 1$/m);
	});

	it('marks a result as older once a later run ended without one', () => {
		const { w, ticketId, prompt } = withResult('Prüfen', { commitTotal: 0, commits: [] });
		const earlier = w.db.prepare('SELECT max(id) AS id FROM runs').get()!.id as number;
		runs.finishRun(w.db, system, earlier, { state: 'succeeded' });
		const profileId = w.db.prepare('SELECT id FROM agent_profiles LIMIT 1').get()!.id as number;
		const later = runs.createRun(w.db, user, { ticketId, profileId }).id;
		runs.startRun(w.db, system, later);
		runs.setRunBranch(w.db, later, 'studio/STU-1');
		runs.finishRun(w.db, system, later, { state: 'succeeded' });

		const text = resultBlockOf(prompt())!;

		expect(text).toContain(`before run ${later}; the branch may have changed since`);
		expect(text).toContain('then had commits: 0');
		expect(text).not.toContain('Commits: 0');
	});

	it('is left out of every other step', () => {
		expect(resultBlockOf(withResult('Umsetzen').prompt())).toBeUndefined();
	});

	it('gives up its file list before the prompt is too large for a small model', () => {
		const long = Array(50).fill(` ${'a'.repeat(180)} | 1 +`);
		const { w, ticketId, prompt } = withResult('Prüfen', { stat: long, fileTotal: 50 });
		// tasks are never cut: they fill the budget up to where the file list no longer fits
		const room = (promptBudget(local) - prompt(local).estimate) * 4;
		board.addTasks(w.db, user, ticketId, [`fill ${'b'.repeat(room + 2000)}`]);

		const fitted = prompt(local);

		expect(resultBlockOf(fitted)).toContain('- abc1234 add the export');
		expect(resultBlockOf(fitted)).not.toContain('aaaa');
		expect(fitted.blocks.find((b) => b.name === 'result')).toMatchObject({ truncated: true });
	});
});
