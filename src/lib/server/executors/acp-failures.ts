// Why a run on a machine ended without a result, as text for the human with a way out. Only studio's own words are
// shown: of the machine's and the agent's, a code studio knows, the exit code and the cleaned end of stderr.
import { stripVTControlCharacters } from 'node:util';
import { catalogue, translate, type MessageKey, type MessageParams } from '../../i18n';
import { DomainError } from '../domain/error';
import { UNPRINTABLE, type EndedFrame } from '../runner-protocol';

const unprintable = new RegExp(UNPRINTABLE.source, 'gu');

const isMessage = (key: string): key is MessageKey => Object.hasOwn(catalogue('de'), key);

export function runFailure(code: string, params: MessageParams = {}): DomainError {
	const known = isMessage(`runs.end.${code}`) ? code : 'machine_error';
	const own = `runs.end.${known}.wayOut`;
	// a refusal the terminal words well enough shares its way out with it
	const wayOut = isMessage(own) ? own : (`cli.runner.start.wayOut.${known}` as MessageKey);
	const message = translate('de', `runs.end.${known}` as MessageKey, params);
	return new DomainError(known, message, translate('de', wayOut));
}

const readable = (stderr: string) =>
	stripVTControlCharacters(stderr)
		.replace(unprintable, (char) => (char === '\n' ? char : ''))
		.trim();

/** The end of the run as the machine reports it, when the agent ended before its answer. */
export function endedFailure({ code, exitCode, stderrTail }: EndedFrame): DomainError {
	if (code !== undefined) return runFailure(code);
	const tail = readable(stderrTail);
	return runFailure(tail ? 'agent_exited' : 'agent_exited_quietly', {
		exit:
			exitCode === null
				? translate('de', 'runs.end.endedBySignal')
				: translate('de', 'runs.end.exitCode', { code: exitCode }),
		tail
	});
}
