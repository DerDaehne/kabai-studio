import { describe, expect, it, vi } from 'vitest';
import { migrate, openDb } from './db';
import { issuePairingCode, pairRunner } from './domain/runners';
import { machineChoices } from './machine-choices';

const connected = new Map([['workstation', { agents: ['claude'], workspaces: ['site'] }]]);
vi.mock('./runner-channel', () => ({ runnerChannel: () => ({ connected: () => connected }) }));

describe('the choice of a machine', () => {
	it('says that the connected machine no longer reports the saved workspace', () => {
		const db = openDb(':memory:');
		migrate(db);
		pairRunner(db, { code: issuePairingCode().code, name: 'workstation' });
		const saved = { machine: 'workstation', name: 'old-site' };

		const choices = machineChoices(db, 'workspaces', saved);

		expect(choices.problem).toEqual({ ...saved, kind: 'gone' });
		expect(choices.options).toEqual([saved, { machine: 'workstation', name: 'site' }]);
	});
});
