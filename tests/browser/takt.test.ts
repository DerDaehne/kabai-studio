import { latestOpenQuestion } from '../../src/lib/server/domain/questions.ts';
import type { DatabaseSync } from 'node:sqlite';
import { expect, holdReloads, open, queueRun, test } from './fixtures.ts';

const lastRunState = (db: DatabaseSync, ticketId: number) =>
	(
		db
			.prepare('SELECT state FROM runs WHERE ticket_id = ? ORDER BY id DESC LIMIT 1')
			.get(ticketId) as { state: string }
	).state;

test('an agent question arrives live in Takt, 1 answers it and u takes the answer back while the resumed run works, which cancels that run', async ({
	page,
	db,
	seedTicket,
	fakeModel
}) => {
	const question = 'Should the export write CSV or JSON?';
	fakeModel.reply(
		{
			call: {
				name: 'request_human',
				args: { question, options: [{ label: 'CSV' }, { label: 'JSON' }] }
			}
		},
		'hang'
	);
	const ticket = seedTicket('Choose the export format');
	await open(page, '/activity');

	await queueRun(db, page, ticket.id, fakeModel);
	const card = page.getByRole('heading', { name: question });
	await expect(card).toBeVisible();

	await page.keyboard.press('1');
	await expect(page.getByText(`Antwort gesendet · ${ticket.ref} arbeitet weiter`)).toBeVisible();
	await expect(card).toBeHidden();
	await expect.poll(() => fakeModel.requests.length).toBe(2); // the resumed run waits on the model

	await page.keyboard.press('u');
	await expect(card).toBeVisible();
	expect(latestOpenQuestion(db, ticket.id)).toMatchObject({ question, answer: null });
	await expect.poll(() => lastRunState(db, ticket.id)).toBe('cancelled');
	await expect.poll(() => fakeModel.hangsClosed()).toBe(1); // the server aborted the working run, not only its row
});

test('the answer notice is a plain status notice: no countdown, a button that changes the answer, and resting on it asks the server for nothing', async ({
	page,
	db,
	seedTicket,
	fakeModel
}) => {
	const question = 'Plain notice?';
	fakeModel.reply(
		{
			call: {
				name: 'request_human',
				args: { question, options: [{ label: 'Yes' }, { label: 'No' }] }
			}
		},
		'hang'
	);
	const ticket = seedTicket('Answer notice');
	await open(page, '/activity');
	await queueRun(db, page, ticket.id, fakeModel);
	await expect(page.getByRole('heading', { name: question })).toBeVisible();
	await page.keyboard.press('1');
	const notice = page.locator('.rk-toast', { hasText: 'Antwort gesendet' });
	await expect(notice).toContainText(`Antwort gesendet · ${ticket.ref} arbeitet weiter`);
	await expect(notice.locator('.rk-toast-count')).toHaveCount(0);
	await expect(notice.locator('.rk-toast-sr')).toHaveCount(0);

	const posts: string[] = [];
	page.on('request', (request) => request.method() === 'POST' && posts.push(request.url()));
	await notice.hover();
	await notice.getByRole('button', { name: 'Antwort ändern' }).focus();
	await page.waitForTimeout(6_000); // long enough for any periodic request to show
	expect(posts).toEqual([]);

	await notice.getByRole('button', { name: 'Antwort ändern' }).click();
	await expect(page.getByRole('heading', { name: question })).toBeVisible();
});

test("the loop-guard escalation's three fixed options answer with 1, and its Run-Akte link opens the asking run's own trace", async ({
	page,
	db,
	seedTicket,
	fakeModel
}) => {
	const question = 'Wie soll es weitergehen?';
	const options = [
		{ label: 'Neuer Versuch mit frischem Kontext und meinem Hinweis' },
		{ label: 'Aufgabe verkleinern: nur den nächsten prüfbaren Schritt' },
		{ label: 'Aufhören: Stand als Kommentar festhalten, Ticket bleibt beim Menschen' }
	];
	fakeModel.reply({ call: { name: 'request_human', args: { question, options } } });
	const ticket = seedTicket('Escalate after the recovery chain is used up');
	await open(page, '/activity');

	await queueRun(db, page, ticket.id, fakeModel);
	const card = page.getByRole('heading', { name: question });
	await expect(card).toBeVisible();
	for (const option of options) await expect(page.getByText(option.label)).toBeVisible();

	const runId = (
		db
			.prepare('SELECT id FROM runs WHERE ticket_id = ? ORDER BY id DESC LIMIT 1')
			.get(ticket.id) as {
			id: number;
		}
	).id;
	const runAkte = page.getByRole('link', { name: 'Ticket' });
	await expect(runAkte).toHaveAttribute('href', `${ticket.path}?run=${runId}`);
	await runAkte.click();
	await expect(page.locator('a.tab', { hasText: `Durchlauf ${runId}` })).toHaveAttribute(
		'aria-current',
		'page'
	);

	await open(page, '/activity');
	await expect(page.getByRole('heading', { name: question })).toBeVisible();
	await page.keyboard.press('1');
	await expect(page.getByText(`Antwort gesendet · ${ticket.ref}`)).toBeVisible();
});

test('the live column catches up after a reload that the stream has overtaken', async ({
	page,
	db,
	seedTicket,
	fakeModel
}) => {
	const step = Promise.withResolvers<void>();
	const call = { name: 'no_such_tool', args: {} };
	fakeModel.reply({ call, after: step.promise }, 'hang');
	const ticket = seedTicket('Overtaken live column');
	await open(page, '/activity');
	await queueRun(db, page, ticket.id, fakeModel);
	await page.getByRole('tab', { name: /^läuft/ }).click();
	const ticker = page
		.getByTestId('live-runs')
		.getByRole('listitem')
		.filter({ hasText: ticket.ref })
		.locator('.ticker');
	await expect(ticker).toHaveText('noch kein Schritt');

	const reloads = await holdReloads(page);
	expect((await page.request.delete('/api/halt')).ok()).toBe(true); // any state change reloads
	await reloads.taken;
	step.resolve();
	await expect(ticker).toContainText('no_such_tool');
	await reloads.deliver();
	await page.waitForTimeout(300); // time for the older events to reach the column
	await expect(ticker).toContainText('no_such_tool');
});
