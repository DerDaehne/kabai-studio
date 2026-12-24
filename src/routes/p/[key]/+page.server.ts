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
import {
	projectStaff,
	setStaffing,
	STAFF_ROLES,
	workerOf,
	type ProjectStaff,
	type StaffRole
} from '#lib/server/domain/staffing.ts';
import type { Worker } from '#lib/worker.ts';
import { chosen, machineChoices } from '#lib/server/machine-choices.ts';
import type { Actions, PageServerLoad } from './$types';

const HUMAN: Actor = { kind: 'user' };

export type ProjectPage = {
	project: ProjectRef;
	variant: Variant;
	steps: readonly Step[];
	/** Only software projects have one: coding agents work in it. */
	workspace: { selected: string; choices: MachineChoices } | null;
	staffing: StaffingField[];
};

/** One field of the staffing: what can be chosen, what is saved and what applies while nothing is. */
export type StaffingField = {
	role: StaffRole;
	selected: string;
	options: (Worker & { id: number })[];
	fallback: Worker | null;
	/** Nobody at all could work the field's step. */
	idle: boolean;
	/** Coding agents need a workspace before any of them can be chosen. */
	needsWorkspace: boolean;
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

/** The step whose worker shows what applies while a field is empty. */
const STEP_OF_ROLE = { model: 'refine', coding: 'implement', critique: 'critique' } as const;

function staffingField(staff: ProjectStaff, role: StaffRole): StaffingField {
	const fallback = staff.worker(STEP_OF_ROLE[role], role);
	// without a coding agent the model implements, which the coding field words as none
	const applies = role !== 'coding' || fallback?.executor === 'acp' ? fallback : undefined;
	return {
		role,
		selected: String(staff.chosen(role)?.id ?? ''),
		options: staff.candidates(role).map((p) => ({ id: p.id, ...workerOf(p) })),
		fallback: applies ? workerOf(applies) : null,
		idle: !fallback,
		needsWorkspace: role === 'coding' && !staff.hasWorkspace
	};
}

function staffingFields(projectId: number): StaffingField[] {
	const staff = projectStaff(db(), projectId);
	const roles = STAFF_ROLES.filter((role) => role !== 'coding' || staff.variant === 'software');
	return roles.map((role) => staffingField(staff, role));
}

const chosenId = (form: FormData, role: StaffRole) => Number(form.get(role)) || null;

// ponytail: name and steps only, no tickets; the board's ticket list replaces this page once it exists.
export const load: PageServerLoad = ({ params, depends }): ProjectPage => {
	depends(RUNNERS_DEPENDENCY);
	const project = requireProject(params.key);
	return {
		project: projectRef(project),
		variant: project.variant,
		steps: VARIANTS[project.variant],
		workspace: project.variant === 'software' ? workspaceChoices(project.id) : null,
		staffing: staffingFields(project.id)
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
	setStaffing: async ({ request, params }) => {
		const project = requireProject(params.key);
		const form = await request.formData();
		try {
			setStaffing(db(), HUMAN, project.id, {
				model: chosenId(form, 'model'),
				coding: chosenId(form, 'coding'),
				critique: chosenId(form, 'critique')
			});
		} catch (err) {
			return domainFail(err, (e) => ({ staffingError: `${e.message} Ausweg: ${e.hint}` }));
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
