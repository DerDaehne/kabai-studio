// The result a coding agent run left, as stored with its events and read back for the ticket and the review step.
import type { DatabaseSync } from 'node:sqlite';
import type { AgentResult } from '../../agent-result';
import { mask } from '../secrets';

const MAX_TEXT = 200;

/** The payload of the `log` event under the key `result`. */
export type ResultPayload = { kind: 'result'; machine: string; result: AgentResult | null };

/** Masked before it is cut, so that no half of a secret is left over. */
export function resultPayload(machine: string, result: AgentResult | null): ResultPayload {
	const cut = (_: string, value: unknown) =>
		typeof value === 'string' && value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value;
	return { kind: 'result', machine, result: JSON.parse(JSON.stringify(mask(result)), cut) };
}

export type TicketResult = {
	/** The newest result of the ticket, whichever run left it. */
	latest?: { runId: number; machine: string; result: AgentResult };
	/** The newest ended run on a machine, if it left no result. */
	missingRunId?: number;
};

export function ticketResult(db: DatabaseSync, ticketId: number): TicketResult {
	const latest = latestResult(db, ticketId);
	const ended = db
		.prepare(
			`SELECT id FROM runs WHERE ticket_id = ? AND branch IS NOT NULL
				AND state NOT IN ('queued', 'running', 'waiting_approval')
			ORDER BY id DESC LIMIT 1`
		)
		.get(ticketId) as { id: number } | undefined;
	const missing = ended && ended.id > (latest?.runId ?? 0);
	return { ...(latest && { latest }), ...(missing && { missingRunId: ended.id }) };
}

function latestResult(db: DatabaseSync, ticketId: number): TicketResult['latest'] {
	const row = db
		.prepare(
			`SELECT e.run_id AS runId, e.payload FROM run_events e JOIN runs r ON r.id = e.run_id
			WHERE r.ticket_id = ? AND e.type = 'log' AND e.idempotency_key = 'result'
				AND json_extract(e.payload, '$.result') IS NOT NULL
			ORDER BY r.id DESC LIMIT 1`
		)
		.get(ticketId) as { runId: number; payload: string } | undefined;
	if (!row) return undefined;
	const { machine, result } = JSON.parse(row.payload) as ResultPayload;
	return { runId: row.runId, machine, result: result! };
}
