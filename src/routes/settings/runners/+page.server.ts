import { RUNNERS_DEPENDENCY } from '#lib/live.ts';
import { db } from '#lib/server/db.ts';
import { attempt } from '#lib/server/domain-failure.ts';
import { disconnectRunner, issuePairingCode, listRunners } from '#lib/server/domain/runners.ts';
import { runnerChannel } from '#lib/server/runner-channel.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ depends }) => {
	depends(RUNNERS_DEPENDENCY);
	const connected = runnerChannel().connected();
	return {
		runners: listRunners(db()).map((runner) => {
			const live = connected.get(runner.name);
			return {
				...runner,
				connection: live ? { ...live, connectedAt: new Date(live.connectedAt).toISOString() } : null
			};
		})
	};
};

export const actions: Actions = {
	connect: ({ url }) => {
		const { code } = issuePairingCode();
		return { pairing: { code, command: `kabai-studio runner pair ${url.origin} ${code}` } };
	},
	disconnect: async ({ request }) => {
		const id = Number((await request.formData()).get('id'));
		const name = listRunners(db()).find((runner) => runner.id === id)?.name;
		return attempt(
			() => {
				disconnectRunner(db(), id);
				if (name) runnerChannel().revoke(name);
			},
			() => ({ id })
		);
	}
};
