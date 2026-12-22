import { error, fail, redirect } from '@sveltejs/kit';
import { translate } from '#lib/i18n/index.ts';
import { RUNNERS_DEPENDENCY, type ProjectRef } from '#lib/live.ts';
import { ticketHref } from '#lib/links.ts';
import { choiceValue, type MachineChoices } from '#lib/machine-choice.ts';
import { db } from '#lib/server/db.ts';
import { domainFail } from '#lib/server/domain-failure.ts';
import { createTicket } from '#lib/server/domain/board.ts';
import type { Actor } from '#lib/server/domain/core.ts';
import { getWorkspace, setWorkspace } from '#lib/server/domain/runs.ts';
import { VARIANTS, type Step, type Variant } from '#lib/server/domain/variants.ts';
import { projectRef } from '#lib/server/live.ts';
import { chosen, machineChoices } from '#lib/server/machine-choices.ts';
import type { Actions, PageServerLoad } from './$types';

const HUMAN: Actor = { kind: 'user' };

export type ProjectPage = {
	project: ProjectRef;
	variant: Variant;
	steps: readonly Step[];
	/** Only software projects have one: coding agents work in it. */
	workspace: { selected: string; choices: MachineChoices } | null;
};

function requireProject(key: string) {
	const row = db().prepare('SELECT id, key, name, variant FROM projects WHERE key = ?').get(key) as
		{ id: number; key: string; name: string; variant: Variant } | undefined;
	if (!row) error(404, `Ein Projekt ${key} gibt es nicht.`);
	return row;
}

function workspaceChoices(projectId: number) {
	const current = getWorkspace(db(), projectId);
	const saved = current && { machine: current.machine, name: current.workspace };
	return {
		selected: saved ? choiceValue(saved) : '',
		choices: machineChoices(db(), 'workspaces', saved)
	};
}

// ponytail: name and steps only, no tickets; the board's ticket list replaces this page once it exists.
export const load: PageServerLoad = ({ params, depends }): ProjectPage => {
	depends(RUNNERS_DEPENDENCY);
	const project = requireProject(params.key);
	return {
		project: projectRef(project),
		variant: project.variant,
		steps: VARIANTS[project.variant],
		workspace: project.variant === 'software' ? workspaceChoices(project.id) : null
	};
};

export const actions: Actions = {
	setWorkspace: async ({ request, params, locals }) => {
		const project = requireProject(params.key);
		const value = String((await request.formData()).get('workspace') ?? '');
		const choice = chosen(workspaceChoices(project.id).choices, value);
		if (value && !choice)
			return fail(400, {
				workspaceError: translate(locals.locale, 'projects.workspace.notOffered')
			});
		try {
			setWorkspace(
				db(),
				HUMAN,
				project.id,
				choice ? { machine: choice.machine, workspace: choice.name } : null
			);
		} catch (err) {
			return domainFail(err, (e) => ({ workspaceError: `${e.message} Ausweg: ${e.hint}` }));
		}
	},
	createTicket: async ({ request, params }) => {
		const project = requireProject(params.key);
		const title = String((await request.formData()).get('title') ?? '');
		let number: number;
		try {
			number = createTicket(db(), HUMAN, project.id, { title }).number;
		} catch (err) {
			return domainFail(err, (e) => ({ title, message: `${e.message} Ausweg: ${e.hint}` }));
		}
		redirect(303, ticketHref(project.key, number));
	}
};
