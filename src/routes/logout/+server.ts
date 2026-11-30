import { redirect } from '@sveltejs/kit';
import { SESSION_COOKIE, clearSessionCookie, deleteSession } from '#lib/server/auth.ts';
import { db } from '#lib/server/db.ts';
import type { RequestHandler } from './$types';

// POST only (form), so SvelteKit's origin check protects it against CSRF.
export const POST: RequestHandler = ({ cookies, url }) => {
	const token = cookies.get(SESSION_COOKIE);
	if (token) deleteSession(db(), token);
	clearSessionCookie(cookies, url);
	redirect(303, '/login');
};
