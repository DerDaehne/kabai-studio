import { backupStatus, RETENTION } from '#lib/server/backup.ts';
import { backupDir } from '#lib/server/db.ts';
import { isPrerelease } from '#lib/version.ts';
import type { PageServerLoad } from './$types';

// ponytail: the backup status is read right here until a system check takes it over as one of its checks.
export const load: PageServerLoad = ({ locals }) => ({
	user: locals.user!, // the guard in hooks.server.ts guarantees the session
	backup: backupStatus(backupDir()),
	retention: RETENTION,
	version: __STUDIO_VERSION__,
	buildDate: __STUDIO_BUILD_DATE__,
	prerelease: isPrerelease(__STUDIO_VERSION__)
});
