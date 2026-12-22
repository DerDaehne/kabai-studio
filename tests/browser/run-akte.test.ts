import { ticket as ticketOf } from '../../src/lib/server/domain/board.ts';
import { expect, holdReloads, open, queueRun, test } from './fixtures.ts';
import { translate } from '../../src/lib/i18n/index.ts';

test('o adds a task, and > and < step the ticket to the next and back to the previous column', async ({
	page,
	db,
	seedTicket
}) => {
	const ticket = seedTicket('Write the changelog', 'Präzisieren');
	const columnName = () => translate('de', `step.${ticketOf(db, ticket.id).column_step}`);
	await open(page, ticket.path);

	await page.keyboard.press('o');
	await expect(page.getByLabel('Neuer Task')).toBeFocused();
	await page.keyboard.type('Draft the entry');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('checkbox', { name: 'Draft the entry' })).not.toBeChecked();
	await page.keyboard.press('Escape');

	const facts = page.getByTestId('facts');
	await expect(facts).toContainText('Umfang klären');
	await page.keyboard.press('>');
	await expect(facts).toContainText('Vorgehen festlegen');
	expect(columnName()).toBe('Planen');
	await page.keyboard.press('<');
	await expect(facts).toContainText('Umfang klären');
	expect(columnName()).toBe('Präzisieren');
});

test('the trace catches up after a reload that the stream has overtaken', async ({
	page,
	db,
	seedTicket,
	fakeModel
}) => {
	const step = Promise.withResolvers<void>();
	const call = { name: 'no_such_tool', args: {} };
	fakeModel.reply({ call, after: step.promise }, 'hang');
	const ticket = seedTicket('Overtaken trace');
	await open(page, `${ticket.path}?facet=spur`);
	await queueRun(db, page, ticket.id, fakeModel);
	await expect(page.getByText('Noch keine Schritte.')).toBeVisible();

	const reloads = await holdReloads(page);
	expect((await page.request.delete('/api/halt')).ok()).toBe(true); // any state change reloads
	await reloads.taken;
	step.resolve();
	await expect(page.getByText('no_such_tool').first()).toBeVisible();
	await reloads.deliver();
	await page.waitForTimeout(300); // time for the older events to reach the trace
	await expect(page.getByText('no_such_tool').first()).toBeVisible();
});
