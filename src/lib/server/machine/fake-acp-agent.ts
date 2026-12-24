// A coding agent for tests: speaks just enough of the Agent Client Protocol on stdio and does what its prompt says, one
// command per line. Plain Node, no SDK; it is not part of the image.
//
// on <step> <command> (only in that step) · tool <name> <json> (a studio tool over MCP)
// write <file> <text> · commit <message> · env <file> · mcp · say <text> · partial <text> (no line end) · garbage
// stderr <text> · flood <bytes> · deep (a message nested too deeply) · pump <count> (messages of 100 KB, counted in the file "pumped") · deaf (stop reading)
// child · detached (start a process that stays) · ignore-sigterm · wait <ms> · exit <code> · hang (never answer)
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { appendFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';

type Message = { id?: number; method?: string; params?: Record<string, any> };
type McpServer = { url: string; headers: { name: string; value: string }[] };

if (process.env.FAKE_AGENT_MARKER)
	appendFileSync(process.env.FAKE_AGENT_MARKER, `${process.pid}\n`);

const send = (message: object) =>
	process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const say = (text: string) =>
	send({
		method: 'session/update',
		params: {
			sessionId: 'fake',
			update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }
		}
	});

let mcp: McpServer | undefined;
let step: string | undefined;

function callMcp(method: string, params?: object) {
	const headers = Object.fromEntries(mcp!.headers.map(({ name, value }) => [name, value]));
	return fetch(mcp!.url, {
		method: 'POST',
		headers: {
			...headers,
			'content-type': 'application/json',
			accept: 'application/json, text/event-stream'
		},
		body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
	});
}

async function callTool(argument: string) {
	const [name, ...json] = argument.split(' ');
	const response = await callMcp('tools/call', { name, arguments: JSON.parse(json.join(' ')) });
	say(`${name} ${await response.text()}\n`);
}

function startChild(detached: boolean) {
	const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
		detached,
		stdio: 'ignore'
	});
	say(`${detached ? 'detached' : 'child'} ${child.pid}\n`);
}

async function run(line: string) {
	const [name, ...rest] = line.split(' ');
	await commands[name]?.(rest.join(' '));
}

const commands: Record<string, (argument: string) => unknown> = {
	on: (argument) => {
		const [only, ...command] = argument.split(' ');
		return only === step ? run(command.join(' ')) : undefined;
	},
	tool: callTool,
	write: (argument) => {
		const [file, ...text] = argument.split(' ');
		writeFileSync(file, text.join(' '));
	},
	commit: (message) => {
		execFileSync('git', ['add', '-A']);
		execFileSync('git', ['commit', '-qm', message]);
	},
	env: (file) => writeFileSync(file, JSON.stringify(process.env)),
	mcp: async () => say(`mcp ${(await callMcp('initialize')).status}\n`),
	say: (text) => say(`${text}\n`),
	partial: say,
	stderr: (text) => process.stderr.write(`${text}\n`),
	garbage: () => process.stdout.write('this is no message\n'),
	flood: (bytes) => process.stdout.write('x'.repeat(Number(bytes))),
	pump: async (count) => {
		for (let sent = 1; sent <= Number(count); sent++) {
			// random, so that no compression on the way can make room
			if (!say(randomBytes(75_000).toString('base64'))) await once(process.stdout, 'drain');
			writeFileSync('pumped', String(sent));
		}
	},
	deaf: () => process.stdin.pause(),
	deep: () => {
		let rawInput: object = {};
		for (let depth = 0; depth < 100; depth++) rawInput = { rawInput };
		const update = { sessionUpdate: 'tool_call', toolCallId: 't', title: 't', rawInput };
		send({ method: 'session/update', params: { sessionId: 'fake', update } });
	},
	child: () => startChild(false),
	detached: () => startChild(true),
	'ignore-sigterm': () => process.on('SIGTERM', () => {}),
	wait: (ms) => sleep(Number(ms)),
	exit: (code) => process.exit(Number(code)),
	hang: () => new Promise(() => {})
};

async function prompt(text: string) {
	step = /^## Step: (\S+)/m.exec(text)?.[1];
	for (const line of text.split('\n')) await run(line);
}

async function answer({ id, method, params }: Message) {
	if (method === 'initialize') return send({ id, result: { protocolVersion: 1 } });
	if (method === 'session/new') {
		mcp = params!.mcpServers[0];
		return send({ id, result: { sessionId: 'fake' } });
	}
	if (method !== 'session/prompt') return;
	await prompt(params!.prompt.map((block: { text: string }) => block.text).join('\n'));
	send({ id, result: { stopReason: 'end_turn' } });
}

createInterface({ input: process.stdin }).on('line', (line) => void answer(JSON.parse(line)));
// keeps running when stdin closes, like an agent that does not notice
setInterval(() => {}, 1000);
