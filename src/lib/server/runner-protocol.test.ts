import { describe, expect, it } from 'vitest';
import { parseRunnerFrame, type EndedFrame } from './runner-protocol';

const ended = { type: 'ended', run: 1, reason: 'killed', exitCode: null, stderrTail: '' };
const parse = (patch: object) => parseRunnerFrame(JSON.stringify({ ...ended, ...patch }));
const resultOf = (result: unknown) => (parse({ result }) as EndedFrame).result;

const result = {
	branch: 'studio/KS-1',
	base: 'abc',
	commits: [{ hash: 'abc1234', subject: 'add it' }],
	commitTotal: 1,
	stat: [' a | 1 +'],
	fileTotal: 1,
	statSummary: '1 file changed',
	uncommitted: 0
};

describe('the result of an ended run in a frame', () => {
	it('is absent from the frame of a runner that sends none', () => {
		expect(parse({})).toEqual(ended);
	});

	it('is passed on as sent, null included, and unknown fields are dropped', () => {
		expect(resultOf(result)).toEqual(result);
		expect(resultOf({ ...result, extra: 1, otherBranch: 'x' })).toEqual({
			...result,
			otherBranch: 'x'
		});
		expect(resultOf(null)).toBeNull();
	});

	it.each([
		'text',
		[],
		{ ...result, commits: 'x' },
		{ ...result, stat: null },
		{ ...result, commitTotal: -1 },
		{ ...result, fileTotal: '1' },
		{ ...result, uncommitted: 1.5 }
	])('counts as unreadable, and keeps the end of the run, when it is %j', (broken) => {
		expect(parse({ result: broken })).toEqual({ ...ended, result: null });
	});

	it('is capped and shows what would hide or reorder a line as a replacement character', () => {
		const long = 'x'.repeat(5000);
		const many = {
			...result,
			commits: Array(25).fill({ hash: 'h', subject: `a\u001b[31m\u202eb\nc${long}` }),
			stat: Array(60).fill(long)
		};

		const parsed = resultOf(many)!;

		expect(parsed.commits).toHaveLength(20);
		expect(parsed.stat).toHaveLength(50);
		expect(parsed.commits[0].subject.startsWith('a\uFFFD[31m\uFFFDb\uFFFDc')).toBe(true);
		expect(parsed.commits[0].subject).toHaveLength(2000);
		expect(parsed.stat[0]).toHaveLength(2000);
	});
});
