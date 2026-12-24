// Each tab is its own copy of the client modules, fed by the real event route: domain → bus → /api/events → store.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { createOwner, createSession } from '#lib/server/auth.ts';
import { db } from '#lib/server/db.ts';
import * as board from '#lib/server/domain/board.ts';
import { haltRuns, pauseRuns, releaseHalt, resumeAll } from '#lib/server/domain/halt.ts';
import type { Actor } from '#lib/server/domain/core.ts';
import * as questions from '#lib/server/domain/questions.ts';
import * as runs from '#lib/server/domain/runs.ts';
import { liveState } from '#lib/server/live.ts';
import { GET as events } from '../../routes/api/events/+server';
import { haltDetail, haltWord } from './halt';
import type { AgentChip } from './shell.svelte';

vi.mock('$app/state', () => ({ page: { data: { locale: 'de' } } }));

const tmp = mkdtempSync(join(tmpdir(), 'studio-live-'));
process.env.STUDIO_DATA_DIR = tmp; // db() reads the directory on its first call
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const user: Actor = { kind: 'user' };
const system: Actor = { kind: 'system' };
const session = createSession(db(), createOwner(db(), 'owner', 'scrypt$unused')!.id);
const projectId = board.createProject(db(), user, { key: 'STU', name: 'Studio' }).id;
const profileId = runs.createProfile(db(), user, {
	name: 'qwen',
	executor: 'builtin',
	provider: 'openai-compatible',
	model: 'm',
	base_url: 'http://127.0.0.1:1'
}).id;
const decoder = new TextDecoder();

/** An `EventSource` that reads the real event route with the owner's session, as the browser would. */
class RouteEventSource {
	static instances: RouteEventSource[] = [];
	url: string;
	onopen: (() => void) | null = null;
	onmessage: ((ev: MessageEvent) => void) | null = null;
	onerror: (() => void) | null = null;
	private reader: ReadableStreamDefaultReader<Uint8Array> | undefined;

	constructor(url: string) {
		this.url = url;
		RouteEventSource.instances.push(this);
		void this.read();
	}

	private async read() {
		const request = { url: new URL(this.url, 'http://localhost'), cookies: { get: () => session } };
		const response = (await events(request as never)) as Response;
		this.reader = response.body!.getReader();
		this.onopen?.();
		for (let chunk = await this.reader.read(); !chunk.done; chunk = await this.reader.read()) {
			const text = decoder.decode(chunk.value);
			if (text.startsWith('data: ')) this.onmessage?.({ data: text.slice(6, -2) } as MessageEvent);
		}
	}

	/** The heartbeat is the only named event; the tests never wait for one. */
	addEventListener() {}

	close() {
		void this.reader?.cancel();
	}

	/** The network drops: the stream ends and the browser reports an error. */
	drop() {
		this.close();
		this.onerror?.();
	}
}

vi.stubGlobal('EventSource', RouteEventSource);
vi.stubGlobal('window', new EventTarget());
const tabs: { close(): void }[] = [];
afterEach(() => {
	tabs.splice(0).forEach((connection) => connection.close());
	db().exec('DELETE FROM tickets'); // the runs and questions of a test must not show up in the next one
});

/** Loads the page in a new tab: fresh client modules, the layout load, then the tab's one connection. */
async function openTab() {
	vi.resetModules();
	const store = await import('./live.svelte');
	const { shell } = await import('./shell.svelte');
	const reload = vi.fn(() => store.showLive(liveState(db())));
	reload();
	const connection = store.connectLive(reload);
	tabs.push(connection);
	return { ...store, shell, reload };
}

function startRun() {
	const ticketId = board.createTicket(db(), user, projectId, {
		title: 'T',
		column_id: board.columns(db(), projectId).find((c) => c.step === 'implement')!.id
	}).id;
	const runId = runs.createRun(db(), system, { ticketId, profileId }).id;
	runs.startRun(db(), system, runId);
	return { ticketId, runId };
}

const chip = (runId: number, state: AgentChip['state']): AgentChip => ({
	id: runId,
	name: 'qwen',
	location: 'lokal',
	project: { id: projectId, code: 'STU', name: 'Studio', palette: 1 },
	ticket: expect.any(String) as string,
	state
});

it('shows an agent chip when a run starts and drops it when the run ends, in every open tab without a page reload', async () => {
	const open = [await openTab(), await openTab()];
	const ticketId = board.createTicket(db(), user, projectId, {
		title: 'T',
		column_id: board.columns(db(), projectId).find((c) => c.step === 'implement')!.id
	}).id;
	const runId = runs.createRun(db(), system, { ticketId, profileId }).id;
	for (const tab of open) {
		await vi.waitFor(() => expect(tab.live.runs.map((run) => run.state)).toEqual(['queued']));
		expect(tab.shell.agents).toEqual([]); // a queued run has no agent at work yet
	}

	runs.startRun(db(), system, runId);
	for (const tab of open)
		await vi.waitFor(() => expect(tab.shell.agents).toEqual([chip(runId, 'running')]));

	runs.finishRun(db(), system, runId, { state: 'succeeded' });
	for (const tab of open) await vi.waitFor(() => expect(tab.shell.agents).toEqual([]));
});

it('on request_human the chip holds, the Takt counter rises by one and the wave runs once; the answer lowers the counter', async () => {
	const tab = await openTab();
	const { ticketId, runId } = startRun();
	await vi.waitFor(() => expect(tab.shell.agents).toEqual([chip(runId, 'running')]));
	const signals = tab.shell.signals;

	const asked = questions.requestHuman(db(), { kind: 'agent', runId }, ticketId, {
		question: 'A oder B?'
	});
	await vi.waitFor(() => expect(tab.live.openQuestions).toBe(1));
	expect(tab.shell.agents).toEqual([chip(runId, 'waiting')]);
	expect(tab.shell.signals).toBe(signals + 1); // once, although the comment and the move arrive with it
	expect(tab.openQuestionsLabel(1)).toBe('1 offene Frage');
	expect(tab.openQuestionsLabel(2)).toBe('2 offene Fragen');

	const reloads = tab.reload.mock.calls.length;
	runs.finishRun(db(), system, runId, { state: 'paused' });
	await vi.waitFor(() => expect(tab.reload).toHaveBeenCalledTimes(reloads + 1));
	expect(tab.shell.agents).toEqual([chip(runId, 'waiting')]); // still holds: the question is open

	questions.answerQuestion(db(), user, asked.id, { text: 'A' });
	await vi.waitFor(() => expect(tab.live.openQuestions).toBe(0));
	expect(tab.shell.agents).toEqual([]);
	expect(tab.shell.signals).toBe(signals + 1); // an answer is no new signal
});

it('reloads after a reconnect, so no chip of a run that ended during the outage stays behind', async () => {
	const tab = await openTab();
	const { runId } = startRun();
	await vi.waitFor(() => expect(tab.shell.agents).toEqual([chip(runId, 'running')]));

	RouteEventSource.instances.at(-1)!.drop();
	runs.finishRun(db(), system, runId, { state: 'succeeded' }); // nobody listens: this event is lost
	expect(tab.shell.agents).toEqual([chip(runId, 'running')]);

	await vi.waitFor(() => expect(tab.shell.agents).toEqual([]), { timeout: 3000 }); // reconnect after 1 s
});

it('serves every view from the one connection of its tab: views subscribe with onLiveEvent', async () => {
	const connectionsBefore = RouteEventSource.instances.length;
	const tab = await openTab();
	const stellwerk = vi.fn();
	const spur = vi.fn();
	tab.onLiveEvent(stellwerk);
	const leaveSpur = tab.onLiveEvent(spur);

	const { runId } = startRun();
	runs.appendEvent(db(), { kind: 'agent', runId }, runId, { type: 'message', payload: 'hallo' });
	const runEvent = expect.objectContaining({ type: 'run.event', runId });
	await vi.waitFor(() => expect(stellwerk).toHaveBeenCalledWith(runEvent));
	expect(spur).toHaveBeenCalledWith(runEvent);

	leaveSpur();
	runs.finishRun(db(), system, runId, { state: 'succeeded' });
	const runEnd = expect.objectContaining({ type: 'run.state_changed', to: 'succeeded' });
	await vi.waitFor(() => expect(stellwerk).toHaveBeenCalledWith(runEnd));
	expect(spur).not.toHaveBeenCalledWith(runEnd);
	expect(RouteEventSource.instances.slice(connectionsBefore).map((es) => es.url)).toEqual([
		'/api/events'
	]);
});

it('shows the stop with the number of waiting runs in every open tab and drops it on release, without a page reload', async () => {
	const open = [await openTab(), await openTab()];
	const ticketId = board.createTicket(db(), user, projectId, {
		title: 'T',
		column_id: board.columns(db(), projectId).find((c) => c.step === 'implement')!.id
	}).id;
	runs.createRun(db(), system, { ticketId, profileId });
	const queued = db().prepare("SELECT count(*) AS n FROM runs WHERE state = 'queued'").get()!
		.n as number;
	for (const tab of open)
		await vi.waitFor(() =>
			expect(tab.live.runs.filter((run) => run.state === 'queued')).toHaveLength(queued)
		);

	haltRuns(db(), user); // no run is active, so only the halt event itself can reach the tabs
	for (const tab of open) {
		await vi.waitFor(() => expect(tab.live.halt).toBe('stop'));
		expect(haltWord('stop')).toBe('Gestoppt');
		expect(haltDetail('stop', tab.live.runs)).toBe(`${queued} wartend`);
	}

	releaseHalt(db(), user);
	for (const tab of open) await vi.waitFor(() => expect(tab.live.halt).toBeNull());
});

it('shows a pause with the number of paused runs and no agent at work in every open tab, and drops it once all resume, without a page reload', async () => {
	const open = [await openTab(), await openTab()];
	const { runId } = startRun();
	for (const tab of open)
		await vi.waitFor(() => expect(tab.shell.agents).toEqual([chip(runId, 'running')]));

	pauseRuns(db(), user);
	for (const tab of open) {
		await vi.waitFor(() => expect(tab.live.halt).toBe('pause'));
		expect(haltWord('pause')).toBe('Angehalten');
		expect(haltDetail('pause', tab.live.runs)).toBe('1 Durchlauf');
		expect(tab.shell.agents).toEqual([]);
	}

	resumeAll(db(), user);
	for (const tab of open) {
		await vi.waitFor(() => expect(tab.live.halt).toBeNull());
		expect(tab.live.runs.filter((run) => run.state === 'paused')).toEqual([]);
	}
});

it('names the runner in the bar: a halt, then a question, then another waiting ticket, then work', async () => {
	const { runnerState } = await import('./live.svelte');
	const count = (working: number, waiting = 0, questions = 0) => ({ working, waiting, questions });
	const asked = count(1, 2, 1);
	expect(runnerState('stop', asked)).toEqual({ word: 'gestoppt', tone: 'error' });
	expect(runnerState('pause', asked)).toEqual({ word: 'angehalten', tone: 'warning' });
	expect(runnerState(null, asked)).toEqual({ word: '1 Frage wartet', tone: 'warning' });
	expect(runnerState(null, count(0, 2, 2)).word).toBe('2 Fragen warten');
	expect(runnerState(null, count(1, 1))).toEqual({
		word: '1 Durchlauf braucht dich',
		tone: 'warning'
	});
	expect(runnerState(null, count(0, 3)).word).toBe('3 Durchläufe brauchen dich');
	expect(runnerState(null, count(1))).toEqual({ word: '1 arbeitet', tone: 'info' });
	expect(runnerState(null, count(2)).word).toBe('2 arbeiten');
	expect(runnerState(null, count(0))).toEqual({ word: 'frei', tone: 'neutral' });
	expect(runnerState(null, count(1), 'offline')).toEqual({ word: 'getrennt', tone: 'warning' });
	expect(runnerState(null, count(1), 'expired')).toEqual({ word: 'abgemeldet', tone: 'error' });
	expect(runnerState('pause', count(0), 'offline').word).toBe('angehalten');
	expect(runnerState('stop', count(0), 'expired').word).toBe('gestoppt');
});

it('names the runs a stop cancels in its confirmation, and how the waiting ones go on', async () => {
	const { stopQuestion } = await import('./halt');
	expect(stopQuestion(0)).toBe(
		'Gerade läuft kein Durchlauf. Wartende Durchläufe bleiben in der Warteschlange, bis du fortsetzt (:fortsetzen all).'
	);
	expect(stopQuestion(1)).toBe(
		'1 Durchlauf läuft und wird sofort abgebrochen. Wartende Durchläufe bleiben in der Warteschlange, bis du fortsetzt (:fortsetzen all).'
	);
	expect(stopQuestion(3)).toBe(
		'3 Durchläufe laufen und werden sofort abgebrochen. Wartende Durchläufe bleiben in der Warteschlange, bis du fortsetzt (:fortsetzen all).'
	);
});

it('names the runs a pause halts in its confirmation, what they lose and how everything goes on', async () => {
	const { pauseQuestion } = await import('./halt');
	expect(pauseQuestion(0)).toBe(
		'Gerade läuft kein Durchlauf. Wartende Durchläufe bleiben in der Warteschlange, bis du fortsetzt (:fortsetzen all).'
	);
	expect(pauseQuestion(2)).toBe(
		'2 Durchläufe laufen und werden sofort angehalten. Der angefangene Schritt wird verworfen, :fortsetzen all setzt die Arbeit fort. Wartende Durchläufe bleiben in der Warteschlange, bis du fortsetzt (:fortsetzen all).'
	);
});
