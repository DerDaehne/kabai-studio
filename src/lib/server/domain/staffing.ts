import type { DatabaseSync } from 'node:sqlite';
import { planFrom, shownKey, type PlannedWorker, type Worker } from '#lib/worker.ts';
import { hostOf, worksLocally } from './locality';
import { DomainError, tx, type Actor } from './core';
import { getProfile, listProfiles, RUNNER_POOL_PREFIX, type Profile } from './runs';
import { VARIANTS, type Step, type Variant } from './variants';

/** The three places a project can fill by hand: thinking steps, implementing and reviewing. */
export const STAFF_ROLES = ['model', 'coding', 'critique'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export type Staffing = Record<StaffRole, number | null>;

type ProjectRow = Staffing & { id: number; key: string; variant: Variant; machine: string | null };
type StaffProfile = Profile & { id: number };
/** The newest run that used a profile in a project, keyed by {@link useKey}. */
type Uses = Map<string, number>;

const useKey = (projectId: number, profileId: number) => `${projectId}/${profileId}`;

// ?1 is null for every project at once, so that a list of projects costs the same three statements as one
const PROJECTS = `SELECT id, key, variant, machine, model_profile_id AS model,
	coding_profile_id AS coding, critique_profile_id AS critique
	FROM projects WHERE ?1 IS NULL OR id = ?1`;

// Runs of the review step do not count as use, or the review profile would turn into the model profile.
const USES = `SELECT t.project_id AS projectId, r.agent_profile_id AS profileId, max(r.id) AS newest
	FROM runs r JOIN tickets t ON t.id = r.ticket_id LEFT JOIN columns c ON c.id = r.column_id
	WHERE (?1 IS NULL OR t.project_id = ?1) AND r.one_off_profile = 0 AND c.step IS NOT 'critique'
	GROUP BY t.project_id, r.agent_profile_id`;

/** Coding agents work only on software, in a workspace on the machine their profile names. */
function fitsRole(project: ProjectRow, role: StaffRole, profile: StaffProfile): boolean {
	if (role !== 'coding') return profile.executor === 'builtin';
	if (project.variant !== 'software' || project.machine === null) return false;
	return profile.executor === 'acp' && profile.pool === `${RUNNER_POOL_PREFIX}${project.machine}`;
}

/** Who can work in one project. `profiles` come ordered by name. */
export class ProjectStaff {
	readonly #project: ProjectRow;
	readonly #profiles: StaffProfile[];
	readonly #uses: Uses;

	constructor(project: ProjectRow, profiles: StaffProfile[], uses: Uses) {
		this.#project = project;
		this.#profiles = profiles;
		this.#uses = uses;
	}

	get key() {
		return this.#project.key;
	}

	get variant() {
		return this.#project.variant;
	}

	get hasWorkspace() {
		return this.#project.machine !== null;
	}

	/** The profiles that can fill a role, the default first: the one used last here, else the first by name. */
	candidates(role: StaffRole): StaffProfile[] {
		const newest = (p: StaffProfile) => this.#uses.get(useKey(this.#project.id, p.id)) ?? 0;
		return this.#profiles
			.filter((profile) => fitsRole(this.#project, role, profile))
			.sort((a, b) => newest(b) - newest(a));
	}

	/** What the human chose, as far as it still fits; a profile that no longer does counts as not chosen. */
	chosen(role: StaffRole): StaffProfile | undefined {
		return this.candidates(role).find((profile) => profile.id === this.#project[role]);
	}

	/** The chosen profile of a role, else its default; a review has no default of its own. */
	#filled(role: StaffRole): StaffProfile | undefined {
		return this.chosen(role) ?? (role === 'critique' ? undefined : this.candidates(role)[0]);
	}

	/** Who works a step, with `empty` left to its default as if nothing was chosen for it. */
	worker(step: Step, empty?: StaffRole): StaffProfile | undefined {
		const filled = (role: StaffRole) => {
			if (role !== empty) return this.#filled(role);
			return role === 'critique' ? undefined : this.candidates(role)[0];
		};
		const [model, coding] = [filled('model'), filled('coding')];
		if (step === 'implement') return coding ?? model;
		if (step === 'critique') return filled('critique') ?? model ?? coding;
		return model ?? coding;
	}

	planned(profileId: number): PlannedWorker | undefined {
		const profile = this.#profiles.find((candidate) => candidate.id === profileId);
		return profile && { id: profile.id, ...workerOf(profile) };
	}

	/**
	 * Everyone the runs from `step` on can put to work, each once. A step can send the ticket back, so the work steps
	 * before it count too.
	 */
	chain(step: Step): PlannedWorker[] {
		const work = VARIANTS[this.variant].slice(1, -2);
		const from = Math.max(0, work.indexOf(step));
		const ids = [...work.slice(from), ...work.slice(0, from)].map((s) => this.worker(s)?.id);
		return [...new Set(ids)].flatMap((id) => (id === undefined ? [] : [this.planned(id)!]));
	}
}

/** The step „Zurückgeben“ sends a ticket to: the work step before the review. */
export const returnStep = (variant: Variant) =>
	VARIANTS[variant][VARIANTS[variant].indexOf('critique') - 1];

/** Refuses a start whose page named others than it would now put to work: nobody starts unseen. */
export class StaffingChanged extends DomainError {
	readonly plan: PlannedWorker[];

	constructor(plan: PlannedWorker[]) {
		const names = plan.map((worker) => `„${worker.name}“`).join(', ');
		super(
			'staffing_changed',
			`Die Besetzung hat sich geändert, jetzt ${names ? `arbeiten ${names}` : 'gibt es kein Profil'}. Nichts ist gestartet.`,
			'Sieh dir an, wer jetzt arbeiten würde, und starte dann noch einmal.'
		);
		this.plan = plan;
	}
}

/** `shown` is what the page sent; callers that show nothing, such as scripts, pass none. */
export function assertShown(
	staff: ProjectStaff,
	step: Step,
	first: number | undefined,
	shown: string | undefined
): PlannedWorker[] {
	const picked = first === undefined ? undefined : staff.planned(first);
	const plan = planFrom(picked, staff.chain(step));
	if (shown !== undefined && shown !== shownKey(plan)) throw new StaffingChanged(plan);
	return plan;
}

/** The staff of one project, or of all of them. */
export function projectStaffs(db: DatabaseSync, projectId?: number): Map<number, ProjectStaff> {
	const only = projectId ?? null;
	const profiles = listProfiles(db);
	const uses: Uses = new Map(
		db
			.prepare(USES)
			.all(only)
			.map((row) => [
				useKey(row.projectId as number, row.profileId as number),
				row.newest as number
			])
	);
	const projects = db.prepare(PROJECTS).all(only) as ProjectRow[];
	return new Map(projects.map((p) => [p.id, new ProjectStaff(p, profiles, uses)]));
}

export function projectStaff(db: DatabaseSync, projectId: number): ProjectStaff {
	const staff = projectStaffs(db, projectId).get(projectId);
	if (!staff)
		throw new DomainError('not_found', `Projekt ${projectId} gibt es nicht.`, 'Prüfe die ID.');
	return staff;
}

/** The profile that works a step of the project unless the human picks another one for a single run. */
export const profileForStep = (db: DatabaseSync, projectId: number, step: Step) =>
	projectStaff(db, projectId).worker(step)?.id;

export function noProfile(db: DatabaseSync, projectId: number): DomainError {
	const { key, variant } = projectStaff(db, projectId);
	const hasAgent = listProfiles(db).some((profile) => profile.executor === 'acp');
	const workspace =
		hasAgent && variant === 'software'
			? ` Oder wähle auf /p/${key} unter „Workspace“ einen Workspace auf dem Rechner deines Coding-Agents.`
			: '';
	return new DomainError(
		'no_profile',
		'Es gibt kein Agent-Profil, mit dem ein Durchlauf starten könnte.',
		`Lege unter Einstellungen → Profile ein Modell-Profil an, dann erneut „Starten“.${workspace}`
	);
}

/** Only the human: it decides who spends money and who changes files. */
export function setStaffing(db: DatabaseSync, actor: Actor, projectId: number, next: Staffing) {
	tx(db, (emit) => {
		if (actor.kind !== 'user')
			throw new DomainError(
				'requires_human',
				'Die Besetzung eines Projekts wählt nur der Mensch.',
				'Brauchst du ein anderes Profil: frag den Menschen (requestHuman).'
			);
		const staff = projectStaff(db, projectId);
		for (const role of STAFF_ROLES) assertFits(db, staff, role, next[role]);
		db.prepare(
			`UPDATE projects SET model_profile_id = ?, coding_profile_id = ?, critique_profile_id = ?
			WHERE id = ?`
		).run(next.model, next.coding, next.critique, projectId);
		emit({ type: 'project.staffed', projectId, actor });
	});
}

function assertFits(db: DatabaseSync, staff: ProjectStaff, role: StaffRole, id: number | null) {
	if (id === null || staff.candidates(role).some((profile) => profile.id === id)) return;
	throw new DomainError(
		'profile_not_fitting',
		`Das Profil „${getProfile(db, id).name}“ passt nicht an diese Stelle.`,
		'Modell- und Prüf-Profil sind Modelle; ein Coding-Agent braucht ein Software-Projekt mit Workspace auf seinem Rechner.'
	);
}

export function workerOf(profile: Profile): Worker {
	const { name, executor, pool } = profile;
	const machine = executor === 'acp' ? pool.slice(RUNNER_POOL_PREFIX.length) : null;
	const local = worksLocally(profile);
	const host = machine === null && !local ? hostOf(profile) : undefined;
	return { name, machine, local, host };
}
