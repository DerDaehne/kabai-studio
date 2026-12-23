import { error, fail, redirect } from '@sveltejs/kit';
import { translate, type MessageKey } from '#lib/i18n/index.ts';
import { RUNNERS_DEPENDENCY } from '#lib/live.ts';
import { choiceValue, type MachineChoice } from '#lib/machine-choice.ts';
import { MODEL_ROLES } from '#lib/agents/model-catalog.ts';
import {
	defaultPool,
	NEW_PROFILE,
	PROVIDERS,
	type ProfileValues,
	type ProviderId
} from '#lib/agents/profile-defaults.ts';
import { db } from '#lib/server/db.ts';
import { domainFail } from '#lib/server/domain-failure.ts';
import { isDomainError } from '#lib/server/domain/error.ts';
import {
	createProfile,
	getProfile,
	openRunsOfProfile,
	RUNNER_POOL_PREFIX,
	updateProfile,
	type Profile
} from '#lib/server/domain/runs.ts';
import { DEFAULT_MAX_STEPS } from '#lib/server/executors/builtin.ts';
import { chosen, machineChoices } from '#lib/server/machine-choices.ts';
import { listModels } from '#lib/server/model-list.ts';
import { limits } from '#lib/server/runner.ts';
import { listSecrets, setSecret } from '#lib/server/secrets.ts';
import type { Actions, PageServerLoad } from './$types';

const USER = { kind: 'user' } as const;
/** The form field that a domain error concerns. */
const FIELD_OF: Record<string, keyof ProfileValues> = {
	name_taken: 'name',
	missing_field: 'model',
	invalid_secret_ref: 'api_key_ref'
};
type FieldError = { field: string; message: string };
type ProfileInput = Partial<Profile> & Pick<Profile, 'name' | 'executor'>;

// The API key itself never appears here: the profile holds a reference, the secret field sends the value only once.
export const load: PageServerLoad = ({ params, depends }) => {
	depends(RUNNERS_DEPENDENCY);
	const stored = params.id === 'new' ? null : storedProfile(params.id);
	const agent = stored?.executor === 'acp' ? agentChoiceOf(stored) : null;
	return {
		id: params.id,
		kind: agent ? ('agent' as const) : ('model' as const),
		values: stored && !agent ? valuesOf(stored) : NEW_PROFILE,
		agentValues: {
			name: agent ? stored!.name : '',
			agent: agent ? choiceValue(agent) : '',
			extra_prompt: agent ? stored!.extra_prompt : ''
		},
		agentChoices: machineChoices(db(), 'agents', agent),
		secretNames: listSecrets(db()).map((secret) => secret.name),
		defaultMaxSteps: DEFAULT_MAX_STEPS,
		poolLimits: limits().pools
	};
};

export const actions: Actions = {
	save: async ({ request, params, locals }) => {
		const stored = params.id === 'new' ? null : storedProfile(params.id);
		const form = await request.formData();
		const kind = form.get('kind') === 'agent' ? ('agent' as const) : ('model' as const);
		const input =
			kind === 'agent'
				? agentProfileFrom(form, stored, locals.locale)
				: profileFrom(form, stored?.params ?? {});
		if ('field' in input) return fail(400, { ...input, kind });
		try {
			if (stored) updateProfile(db(), USER, stored.id, input);
			else createProfile(db(), USER, input);
		} catch (err) {
			return domainFail(err, (e) => ({
				field: FIELD_OF[e.code] ?? '',
				message:
					e.code === 'profile_in_use'
						? translate(locals.locale, 'profiles.openRuns', {
								runs: openRunsOfProfile(db(), stored!.id).join(', ')
							})
						: wayOut(e.message, e.hint),
				kind
			}));
		}
		redirect(303, '/settings/profiles');
	},
	models: async ({ request }) => {
		const form = await request.formData();
		const apiKeyRef = String(form.get('api_key_ref') ?? '').trim();
		return listModels(db(), {
			baseUrl: String(form.get('base_url') ?? ''),
			apiKeyRef: apiKeyRef || null
		});
	},
	setSecret: async ({ request }) => {
		const form = await request.formData();
		const name = String(form.get('name') ?? '');
		try {
			setSecret(db(), name, String(form.get('value') ?? ''));
		} catch (err) {
			return domainFail(err, (e) => ({
				secretError: { code: e.code, message: e.message, hint: e.hint }
			}));
		}
		return { savedSecret: name };
	}
};

const wayOut = (message: string, hint: string) => `${message} Ausweg: ${hint}`;

function storedProfile(id: string) {
	try {
		return getProfile(db(), Number(id));
	} catch (err) {
		if (!isDomainError(err)) throw err;
	}
	error(
		404,
		'Dieses Profil gibt es nicht. Die Liste unter Einstellungen → Agent-Profile zeigt alle.'
	);
}

const agentChoiceOf = (profile: Profile): MachineChoice => ({
	machine: profile.pool.slice(RUNNER_POOL_PREFIX.length),
	name: profile.agent!
});

function agentProfileFrom(
	form: FormData,
	stored: Profile | null,
	locale: App.Locals['locale']
): ProfileInput | FieldError {
	const text = (field: string) => String(form.get(field) ?? '').trim();
	const refused = (field: string, key: MessageKey) => ({ field, message: translate(locale, key) });
	if (!text('name')) return refused('name', 'profiles.agent.nameMissing');
	const saved = stored?.executor === 'acp' ? agentChoiceOf(stored) : null;
	const agent = chosen(machineChoices(db(), 'agents', saved), String(form.get('agent') ?? ''));
	if (!agent) return refused('agent', 'profiles.agent.notOffered');
	return {
		name: text('name'),
		executor: 'acp',
		agent: agent.name,
		pool: `${RUNNER_POOL_PREFIX}${agent.machine}`,
		extra_prompt: text('extra_prompt')
	};
}

function valuesOf(profile: Profile): ProfileValues {
	const { params } = profile;
	return {
		name: profile.name,
		provider: (profile.provider ?? 'openai-compatible') as ProviderId,
		base_url: profile.base_url ?? '',
		model: profile.model ?? '',
		api_key_ref: profile.api_key_ref ?? '',
		pool: profile.pool,
		role: MODEL_ROLES.find((role) => role === params.role) ?? '',
		thinking: params.thinking === true ? 'on' : params.thinking === false ? 'off' : '',
		max_tokens: `${profile.max_tokens ?? ''}`,
		prompt_variant:
			params.prompt_variant === 'compact' || params.prompt_variant === 'full'
				? params.prompt_variant
				: '',
		temperature: `${params.temperature ?? ''}`,
		max_steps: `${profile.max_steps ?? ''}`,
		extra_prompt: profile.extra_prompt
	};
}

function profileFrom(form: FormData, previousParams: Profile['params']): ProfileInput | FieldError {
	const text = (field: string) => String(form.get(field) ?? '').trim();
	const provider = PROVIDERS.find(({ id }) => id === text('provider'))?.id;
	if (!provider)
		return {
			field: 'provider',
			message: wayOut('Diesen Provider gibt es nicht.', 'einen aus der Liste wählen.')
		};
	if (!text('name'))
		return {
			field: 'name',
			message: wayOut('Der Name fehlt.', 'einen Namen wie „Lokal schnell“ eintragen.')
		};
	const numbers = numbersFrom(text);
	if ('field' in numbers) return numbers;
	return {
		name: text('name'),
		executor: 'builtin',
		provider,
		base_url: provider === 'openai-compatible' ? text('base_url') || null : null,
		model: text('model') || null,
		api_key_ref: text('api_key_ref') || null,
		pool: text('pool') || defaultPool(provider),
		max_steps: numbers.max_steps,
		max_tokens: numbers.max_tokens,
		params: paramsFrom(text, previousParams, numbers.temperature),
		extra_prompt: text('extra_prompt')
	};
}

function numbersFrom(text: (field: string) => string) {
	const positive = (value: string) =>
		value === '' ? null : /^\d+$/.test(value) && +value > 0 ? +value : NaN;
	const max_steps = positive(text('max_steps'));
	const max_tokens = positive(text('max_tokens'));
	const raw = text('temperature');
	const temperature = raw === '' ? undefined : +raw >= 0 && +raw <= 2 ? +raw : NaN;
	const invalid = (field: string, rule: string): FieldError => ({
		field,
		message: wayOut(
			`${field} muss ${rule} sein.`,
			'korrigieren oder leer lassen, dann gilt der Default.'
		)
	});
	if (Number.isNaN(max_steps)) return invalid('max_steps', 'eine ganze Zahl über 0');
	if (Number.isNaN(max_tokens)) return invalid('max_tokens', 'eine ganze Zahl über 0');
	if (Number.isNaN(temperature)) return invalid('temperature', 'eine Zahl von 0 bis 2');
	return { max_steps, max_tokens, temperature };
}

/** Sets the parameters this form manages and keeps all others, e.g. sampling values set elsewhere. */
function paramsFrom(
	text: (field: string) => string,
	previous: Profile['params'],
	temperature?: number
) {
	const params = { ...previous };
	const set = (key: string, value: unknown) => {
		if (value === undefined) delete params[key];
		else params[key] = value;
	};
	set(
		'role',
		MODEL_ROLES.find((role) => role === text('role'))
	);
	set('thinking', ({ on: true, off: false } as Record<string, boolean>)[text('thinking')]);
	set(
		'prompt_variant',
		['compact', 'full'].find((variant) => variant === text('prompt_variant'))
	);
	set('temperature', temperature);
	return params;
}
