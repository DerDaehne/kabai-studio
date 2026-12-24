<script lang="ts">
	import { t } from '#lib/i18n/t.ts';
	import type { TicketResult } from '#lib/server/domain/agent-result.ts';
	import Button from '#lib/ui/Button.svelte';
	import { toast } from '#lib/ui/toast.svelte.ts';

	let { result: ticket, ticketRef }: { result: TicketResult; ticketRef: string } = $props();
	const latest = $derived(ticket.latest);
	const result = $derived(latest?.result);
	// a newer run left no result, so this one says nothing about the branch as it is now
	const olderRun = $derived(ticket.missingRunId ? latest?.runId : undefined);
	// built from the ticket, never from what the machine reports: safe to paste into any shell
	const branch = $derived(`studio/${ticketRef}`);
	// `heads/` keeps git from taking a tag of the same name
	const command = $derived(`git merge heads/${branch}`);
	type Counted = 'result.commits' | 'result.uncommitted' | 'result.older.uncommitted';
	const count = (key: Counted, n: number) => t(`${key}.${n === 1 ? 'one' : 'other'}`, { count: n });

	async function copy() {
		try {
			await navigator.clipboard.writeText(command);
			toast(t('result.copied'), 'success');
		} catch {
			toast(t('result.copyFailed'), 'error');
		}
	}
</script>

{#if latest || ticket.missingRunId}
	<section aria-labelledby="agent-result">
		<h3 id="agent-result">{t('result.heading')}</h3>
		{#if ticket.missingRunId}
			<p>{t('result.missing', { run: ticket.missingRunId })}</p>
		{/if}
		{#if latest && result}
			<p class="muted">
				{t('result.origin', { branch: result.branch, machine: latest.machine, run: latest.runId })}
			</p>
			{#if olderRun}<p>{t('result.older', { run: olderRun })}</p>{/if}
			{#if result.otherBranch}
				{@const key = olderRun ? 'result.older.otherBranch' : 'result.otherBranch'}
				<p>{t(key, { branch: result.otherBranch, expected: branch })}</p>
			{/if}
			{#if result.uncommitted}
				{@const key = olderRun ? 'result.older.uncommitted' : 'result.uncommitted'}
				<p>{count(key, result.uncommitted)}</p>
			{/if}
			{#if result.commitTotal}
				<p>{count('result.commits', result.commitTotal)}</p>
				<ul class="commits">
					<!-- by position: a machine may report one hash twice -->
					{#each result.commits as commit, position (position)}
						<li><code>{commit.hash}</code> {commit.subject}</li>
					{/each}
					{#if result.commitTotal > result.commits.length}
						<li class="muted">
							{t('result.more', { count: result.commitTotal - result.commits.length })}
						</li>
					{/if}
				</ul>
				<pre>{[
						...result.stat,
						...(result.fileTotal > result.stat.length
							? [t('result.more', { count: result.fileTotal - result.stat.length })]
							: []),
						result.statSummary
					].join('\n')}</pre>
				<p>{t('result.merge', { machine: latest.machine })}</p>
				<p class="command">
					<code>{command}</code>
					<Button size="sm" onclick={copy}>{t('result.copy')}</Button>
				</p>
			{:else}
				<p>{t(olderRun ? 'result.older.noCommits' : 'result.noCommits')}</p>
			{/if}
		{/if}
	</section>
{/if}

<style>
	section {
		margin-bottom: var(--space-4);
		overflow-wrap: anywhere;
	}
	h3 {
		margin: 0 0 var(--space-2);
	}
	p {
		margin: var(--space-2) 0;
	}
	.commits {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	pre {
		margin: var(--space-2) 0;
		white-space: pre-wrap;
		font-size: var(--text-sm);
	}
	.command {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
	.muted {
		color: var(--text-muted);
	}
</style>
