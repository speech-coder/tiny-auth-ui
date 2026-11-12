/** A text the person must accept, as tiny-auth-ws lists it (design 11). */
export interface ConsentText {
	id: string;
	version: string;
	title: string;
	text: string;
}

/** Which screen the card shows. */
export type Step = 'email' | 'code' | 'consent' | 'done';

/** What the person accepted: the id and version of each text they were shown. */
export interface Acceptance {
	id: string;
	version: string;
}
