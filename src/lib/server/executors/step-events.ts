import { deriveTrace, summarizeResult, type ToolCall } from '../agents/trace';
import { mask } from '../secrets';
import type { EmitRunEvent } from './contract';

/** The run events of a step that every executor writes in the same shape, so that the trace reads them alike. */
type StepEvent = Parameters<EmitRunEvent>[0];

export const REASONING_LIMIT = 20_000;
export const RESULT_LIMIT = 8_000;

export function reasoningEvent(
	step: number,
	reasoning: string,
	charsTotal = reasoning.length
): StepEvent {
	// masked before cutting, so that a secret cut in half is still recognised; the end of the reasoning leads to the step's action
	const text = mask(reasoning).slice(-REASONING_LIMIT);
	return {
		type: 'reasoning',
		key: `step:${step}:reasoning`,
		payload: { step, text, charsTotal }
	};
}

export const messageEvent = (step: number, text: string): StepEvent => ({
	type: 'message',
	key: `step:${step}:message`,
	payload: { step, text }
});

/** `spoken` is what the step wrote and thought before the call; the trace takes the call's reason from it. */
export function toolCallEvent(
	key: string,
	step: number,
	call: ToolCall,
	spoken: { text: string; reasoning: string }
): StepEvent {
	const trace = deriveTrace(spoken.text, spoken.reasoning, call);
	return { type: 'tool_call', key, payload: { step, ...call, ...trace } };
}

export function toolResultEvent(
	callKey: string,
	step: number,
	call: ToolCall,
	result: string,
	isError: boolean
): StepEvent {
	const payload = {
		step,
		tool: call.tool,
		result: mask(result).slice(0, RESULT_LIMIT),
		isError,
		...summarizeResult(call, result, isError)
	};
	return { type: 'tool_result', key: `${callKey}:result`, payload };
}
