import { NodeOperationError } from 'n8n-workflow';
import { getMaxNode } from '../maxNodeContext';
import { buildKeyboard, keyboardFromJson, type ButtonInput, type Fail } from './keyboard';
import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';

export const splitMessageText = (
	text: string,
	fail: Fail = (message) => {
		throw new Error(message);
	},
): string[] => {
	if (text.length <= 4000) return [text];
	const Segmenter = (
		Intl as unknown as {
			Segmenter: new (
				locale: undefined,
				options: { granularity: 'grapheme' },
			) => { segment: (value: string) => Iterable<{ index: number; segment: string }> };
		}
	).Segmenter;
	const segmenter = new Segmenter(undefined, { granularity: 'grapheme' });
	// Mark grapheme starts. A break inside an emoji or a combining sequence is never valid.
	const starts = new Uint8Array(text.length + 1);
	const content = 2;
	for (const { index, segment } of segmenter.segment(text)) {
		if (segment.length > 4000) fail('A text character exceeds the 4000 character limit.');
		starts[index] = segment.trim() ? content : 1;
	}

	// Keep only starts from which the entire suffix can be sent in nonblank parts.
	// The earliest usable end must include at least one non-whitespace grapheme.
	let nextStart = text.length;
	let earliestEnd = Infinity;
	starts[text.length] = 1;
	for (let i = text.length - 1; i >= 0; i--) {
		if (!starts[i]) continue;
		if (starts[i] === content) earliestEnd = nextStart;
		if (earliestEnd - i <= 4000) nextStart = i;
		else starts[i] = 0;
	}
	if (!starts[0]) fail('Cannot split this text without a whitespace-only message. Shorten the run of spaces or line breaks.');

	const parts: string[] = [];
	let start = 0;
	while (text.length - start > 4000) {
		let cut = start + 4000;
		while (!starts[cut]) cut--;
		const part = text.slice(start, cut);
		// Prefer paragraph and word boundaries when both sides still have content.
		for (const separator of ['\n\n', '\n', '. ', ' ']) {
			const at = part.lastIndexOf(separator);
			const end = at + separator.length;
			if (at >= 2000 && starts[start + end] && part.slice(0, end).trim()) {
				cut = start + end;
				break;
			}
		}
		parts.push(text.slice(start, cut));
		start = cut;
	}
	parts.push(text.slice(start));
	return parts;
};

export function buildInlineKeyboard(
	value: unknown,
	fail: Fail = (message) => {
		throw new Error(message);
	},
): IDataObject | undefined {
	const rows = (value as { rows?: unknown })?.rows;
	if (rows === undefined) return undefined;
	if (!Array.isArray(rows)) fail('Keyboard rows must be an array.');
	return keyboardFromJson(
		rows.map((row) => (Array.isArray(row?.buttons) ? row.buttons : row?.buttons?.button)),
		fail,
	);
}

export function keyboardFromParams(ctx: IExecuteFunctions, itemIndex: number): IDataObject | undefined {
	const mode = ctx.getNodeParameter('keyboard', itemIndex, 'none');
	const fail: Fail = (message) => {
		throw new NodeOperationError(getMaxNode(ctx), message, { itemIndex });
	};
	if (mode === 'buttons') {
		const { button = [] } = ctx.getNodeParameter('buttons', itemIndex, {}) as { button?: ButtonInput[] };
		return buildKeyboard(button, fail);
	}
	if (mode === 'json') return keyboardFromJson(ctx.getNodeParameter('keyboardJson', itemIndex, ''), fail);
	return buildInlineKeyboard(mode, fail);
}
