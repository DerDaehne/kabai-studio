import { describe, expect, it, vi } from 'vitest';
import { strings } from '#lib/rekta/rekta.js';
import { rektaWords } from './rekta-words.ts';

const locale = vi.hoisted(() => ({ current: 'de' }));
vi.mock('$app/state', () => ({
	page: {
		data: {
			get locale() {
				return locale.current;
			}
		}
	}
}));

/** Words of parts that studio has none of; a part taken into use moves its words to `rektaWords`. */
const unused =
	`undo redo ok cancel live since any field noValue reload undoWindow bannerStill hide bannerHidden chosen
	selected columnWidth cellRefused paletteEmpty saveFailed guardWhat guardTitle guardText move inBack nothingToUndo
	undone justNow secondsAgo minutesAgo at updated heldUpdated staleFor offlineSince updatesWaiting chartName
	chartNumbers installed newVersion noMatch nothingYet needAttention pickedUp putDown putBack position loadFailed
	keyMeta cannotAct back copied notCopied copyHint`.split(/\s+/);

const say = (word: unknown) => (typeof word === 'function' ? word('X', 2) : word) as string;

describe("Rekta's words", () => {
	it('are each translated or named as unused, so a new one of Rekta does not slip through', () => {
		const known = [...Object.keys(rektaWords()), ...unused];
		expect(known.sort()).toEqual(Object.keys(strings).sort());
	});

	it.each(['de', 'en'])('are all there in %s', (language) => {
		locale.current = language;
		for (const [key, word] of Object.entries(rektaWords())) {
			expect(say(word), key).toMatch(/\S/);
			expect(say(word), key).not.toMatch(/\{|^rekta\./);
		}
	});

	it('follow the language of the request', () => {
		locale.current = 'de';
		const german = rektaWords();
		locale.current = 'en';
		expect(say(german.stepLast)).toBe('der letzte Schritt');
		expect(say(rektaWords().stepLast)).toBe('the last step');
	});
});
