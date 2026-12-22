import { page } from '$app/state';
import { translate, type MessageKey, type MessageParams } from './index.ts';

/** Translates into the locale the server resolved for this request; reactive, call it in markup. */
export const t = (key: MessageKey, params?: MessageParams): string =>
	translate(page.data.locale, key, params);

type PluralKey = {
	[K in MessageKey]: K extends `${infer Base}.other` ? Base : never;
}[MessageKey];

/** `key.one` or `key.other`, chosen by the plural rules of the request's language; `{count}` is filled in. */
export const tCount = (key: PluralKey, count: number, params?: MessageParams): string => {
	const form = new Intl.PluralRules(page.data.locale).select(count) === 'one' ? 'one' : 'other';
	return t(`${key}.${form}` as MessageKey, { count, ...params });
};
