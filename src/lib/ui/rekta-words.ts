import type { setStrings } from '#lib/rekta/rekta.js';
import { t } from '#lib/i18n/t.ts';

/** The words Rekta's script shows that studio has a part for, in the language of the request. */
export const rektaWords = (): NonNullable<Parameters<typeof setStrings>[0]> => ({
	guardKicker: t('rekta.unsaved'),
	discardTitle: t('dialog.discard.title'),
	guardKeep: t('dialog.discard.keep'),
	guardDiscard: t('dialog.discard.confirm'),
	you: t('rekta.you'),
	send: t('rekta.send'),
	stop: t('rekta.stop'),
	writing: t('rekta.writing'),
	isWriting: (name: string) => t('rekta.isWriting', { name }),
	stopped: t('rekta.stopped'),
	newBelow: t('rekta.newBelow'),
	stepOf: (at: number, of: number) => t('rekta.stepOf', { at, of }),
	stepNext: (word: string) => t('rekta.stepNext', { word }),
	stepLast: t('rekta.stepLast'),
	stepDone: t('rekta.stepDone'),
	copy: t('rekta.copy')
});
