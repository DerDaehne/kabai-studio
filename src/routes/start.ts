import { refNumber, ticketHref } from '#lib/links.ts';
import type { LiveRun, ProjectRef, QueuedQuestion, WaitingTicket } from '#lib/live.ts';
import type { Tone } from '#lib/ui/rekta/tone.ts';

export type TileState = LiveRun['state'] | 'question' | 'failed';

/** A live tile of the "now" section; its size follows its importance, its tone its state. */
export type NowTile = {
	key: string;
	state: TileState;
	size: '1x1' | '2x1' | '2x2';
	tone: Tone;
	project: ProjectRef;
	ticket: string;
	/** The Run-Akte of exactly this run. */
	href: string;
	/** The run `x` would cancel; unset where no run can be cancelled. */
	runId?: number;
	question?: QueuedQuestion;
	run?: LiveRun;
	waiting?: WaitingTicket;
};

// ponytail: the tile states stand in for the derived states (waits for you, at work, open) of the coming per-ticket
// read model; derive tone and size from it once it exists.
const RUN_TONE: Record<LiveRun['state'], Tone> = {
	queued: 'neutral',
	running: 'info',
	waiting: 'warning',
	paused: 'warning'
};

function questionTile(question: QueuedQuestion): NowTile {
	return {
		key: `question-${question.id}`,
		state: 'question',
		size: '2x2',
		tone: 'warning',
		project: question.project,
		ticket: question.ticket.ref,
		href: ticketHref(question.project.code, question.ticket.number, { run: question.runId }),
		runId: question.runId ?? undefined,
		question
	};
}

function runTile(run: LiveRun): NowTile {
	const busy = run.state === 'running' || run.state === 'waiting';
	return {
		key: `run-${run.id}`,
		state: run.state,
		size: busy ? '2x1' : '1x1',
		tone: RUN_TONE[run.state],
		project: run.project,
		ticket: run.ticket,
		href: ticketHref(run.project.code, refNumber(run.ticket), { run: run.id }),
		runId: run.id,
		run
	};
}

function waitingTile(ticket: WaitingTicket): NowTile {
	const failed = ticket.reason === 'failure';
	return {
		key: `waiting-${ticket.id}`,
		state: failed ? 'failed' : 'waiting',
		size: '2x1',
		tone: failed ? 'error' : 'warning',
		project: ticket.project,
		ticket: ticket.ref,
		href: ticketHref(ticket.project.code, ticket.number, { run: ticket.runId }),
		runId: ticket.reason === 'approval' ? (ticket.runId ?? undefined) : undefined,
		waiting: ticket
	};
}

/** Questions first, then the other tickets that wait for the human, then the runs; a ticket gets one tile. */
export function nowTiles(
	questions: QueuedQuestion[],
	runs: LiveRun[],
	waiting: WaitingTicket[]
): NowTile[] {
	// a question has a tile of its own, which an answer removes before the reload
	const others = waiting.filter((ticket) => ticket.reason !== 'question');
	const listed = new Set([
		...questions.map((question) => question.ticket.ref),
		...others.map((ticket) => ticket.ref)
	]);
	return [
		...questions.map(questionTile),
		...others.map(waitingTile),
		...runs.filter((run) => !listed.has(run.ticket)).map(runTile)
	];
}
