import { LIVE_DEPENDENCY } from '#lib/live.ts';
import { db } from '#lib/server/db.ts';
import { attempt } from '#lib/server/domain-failure.ts';
import { openQuestions } from '#lib/server/live.ts';
import { runner } from '#lib/server/runner.ts';
import { startView } from '#lib/server/start-view.ts';
import type { Actions, PageServerLoad } from './$types';

// Questions, queue and finished runs change on the same events as the root layout's data.live, so they ride the
// same stream; answers go to the Takt's own actions, so both places take them back the same way.
export const load: PageServerLoad = ({ depends }) => {
	depends(LIVE_DEPENDENCY);
	return {
		questions: openQuestions(db()),
		...startView(db())
	};
};

export const actions: Actions = {
	stop: async ({ request }) => {
		const runId = Number((await request.formData()).get('runId'));
		return attempt(() => runner().cancel(runId, { kind: 'user' }));
	}
};
