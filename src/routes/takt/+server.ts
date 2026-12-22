import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

// 308 keeps method and body, so an answer sent from a tab opened before the rename still arrives
export const fallback: RequestHandler = ({ url }) => redirect(308, `/activity${url.search}`);
