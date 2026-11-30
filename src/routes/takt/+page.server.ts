import { LIVE_DEPENDENCY } from '#lib/live.ts';
import { db } from '#lib/server/db.ts';
import type { Actor } from '#lib/server/domain/core.ts';
import { attempt } from '#lib/server/domain-failure.ts';
import { answerQuestion, type Answer } from '#lib/server/domain/questions.ts';
import { runner } from '#lib/server/runner.ts';
import { taktView } from '#lib/server/takt-view.ts';
import type { Actions, PageServerLoad } from './$types';

const HUMAN: Actor = { kind: 'user' };

// The layout reloads LIVE_DEPENDENCY on every question event, so new questions arrive without a reload of their own.
export const load: PageServerLoad = ({ depends }) => {
	depends(LIVE_DEPENDENCY);
	return taktView(db());
};

function answerFrom(form: FormData): Answer {
	const text = form.get('text');
	return text === null ? { option: Number(form.get('option')) } : { text: String(text) };
}

export const actions: Actions = {
	answer: async ({ request }) => {
		const form = await request.formData();
		return attempt(() =>
			answerQuestion(db(), HUMAN, Number(form.get('question')), answerFrom(form))
		);
	},
	retract: async ({ request }) => {
		const form = await request.formData();
		return attempt(() => {
			runner().retractAnswer(Number(form.get('question')), HUMAN);
		});
	}
};
