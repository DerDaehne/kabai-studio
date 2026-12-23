// The ACP executor inside a real run, against a machine with the real channel, the real gate and an SDK agent.
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as board from '../domain/board';
import { mcpEndpoint } from '../mcp';
import { acpWorld, user, type World } from './acp.fixture';
import { studioTools } from './studio-mcp-client';

let world: World;
afterEach(async () => {
	vi.useRealTimers();
	await world.close();
});

const settled = async (id: number) => {
	await vi.waitFor(() =>
		expect(['queued', 'running', 'waiting_approval']).not.toContain(world.run(id).state)
	);
	return world.run(id);
};

const chunk = (text: string) => ({
	sessionUpdate: 'agent_message_chunk',
	content: { type: 'text', text }
});

/** Calls a studio tool the way an agent does: over MCP with the token of its session. */
async function studioCall(token: string, name: string, args: object) {
	const studio = await studioTools(mcpEndpoint(world.db), token, new AbortController().signal);
	const call = studio.tools[name].execute!(args, { toolCallId: 't', messages: [], context: {} });
	await call;
	await studio.close();
}

describe('a run of a coding agent', () => {
	it('fills the trace from the agent, stores the branch and ends succeeded', async () => {
		world = await acpWorld();
		let prompt: string[] = [];
		world.machine.script.prompt = async (turn) => {
			prompt = turn.prompt;
			await turn.update(chunk('Exported the list.'));
			await turn.update({
				sessionUpdate: 'tool_call',
				toolCallId: 'a',
				title: 'read',
				kind: 'read',
				status: 'completed',
				rawInput: { filePath: 'list.csv' },
				content: [{ type: 'content', content: { type: 'text', text: 'id,title' } }]
			});
			return { usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 } };
		};

		const id = world.start();
		const run = await settled(id);

		expect(run).toMatchObject({
			state: 'succeeded',
			branch: 'studio/STU-1',
			tokens_in: 120,
			tokens_out: 30
		});
		expect(prompt).toHaveLength(2);
		expect(prompt[1]).toContain('Export the list');
		const types = world.events(id).map((event) => event.type);
		expect(types).toEqual(expect.arrayContaining(['message', 'tool_call', 'tool_result', 'log']));
		expect(world.events(id).find((event) => event.key === 'handoff')!.payload.text).toBe(
			'Exported the list.'
		);
	});

	it('keeps the note that the machine dropped output too large for a frame', async () => {
		world = await acpWorld();
		world.machine.script.prompt = async (turn) => {
			await turn.update({
				sessionUpdate: 'tool_call',
				toolCallId: 'a',
				title: 'read',
				kind: 'read'
			});
			world.machine.sendUnchecked(1, {
				jsonrpc: '2.0',
				method: 'session/update',
				params: {
					sessionId: 'session-1',
					update: {
						sessionUpdate: 'tool_call_update',
						toolCallId: 'a',
						status: 'completed',
						truncated: true
					}
				}
			});
			await turn.update(chunk('Done.'));
			return {};
		};

		const id = world.start();
		await settled(id);

		const result = world.events(id).find((event) => event.type === 'tool_result')!;
		expect(result.payload.result).toContain('[output too large to transfer]');
	});

	it('ends the agent before the run ends, also after a normal turn', async () => {
		world = await acpWorld();

		await settled(world.start());

		expect(world.machine.frames.map((frame) => frame.type)).toContain('end');
	});

	it('sets the default mode before the prompt when the agent starts in another one', async () => {
		world = await acpWorld();
		world.machine.script.modes = {
			currentModeId: 'bypassPermissions',
			availableModes: [{ id: 'default', name: 'Default' }]
		};

		const run = await settled(world.start());

		expect(run.state).toBe('succeeded');
		const methods = world.machine.toAgent.flatMap((m) => ('method' in m ? [m.method] : []));
		expect(methods).toEqual(['initialize', 'session/new', 'session/set_mode', 'session/prompt']);
	});

	it('leaves the mode of an agent alone that starts in default or names none', async () => {
		world = await acpWorld();
		world.machine.script.modes = { currentModeId: 'default', availableModes: [] };

		await settled(world.start());

		const methods = world.machine.toAgent.flatMap((m) => ('method' in m ? [m.method] : []));
		expect(methods).not.toContain('session/set_mode');
	});

	it('queues the run of the next step after finish_step and starts a new session for it', async () => {
		world = await acpWorld();
		const prompts: string[] = [];
		world.machine.script.prompt = async (turn) => {
			prompts.push(turn.prompt.join('\n'));
			if (prompts.length === 1)
				await studioCall(turn.token, 'finish_step', { result: 'done', summary: 'Exported.' });
			return {};
		};
		const ticketId = world.newTicket();

		const first = world.start(ticketId);
		await settled(first);
		await vi.waitFor(() => expect(prompts).toHaveLength(2));

		expect(world.run(first).state).toBe('succeeded');
		expect(board.ticket(world.db, ticketId).column_step).toBe('critique');
	});
});
