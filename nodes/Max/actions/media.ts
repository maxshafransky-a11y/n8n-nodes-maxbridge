import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { getMaxNode } from '../maxNodeContext';
import type { MaxApiCredentialsShape } from '../transport/maxApiRequest';
import { uploadTypeFromMime, type MaxUploadType as UploadType } from '../uploads/maxUpload';
import { keyboardFromParams } from './compose';
import { linkButtonUrl } from './keyboard';
import { uploadAttachment } from './upload';

export interface AttachmentInput {
	source: 'binary' | 'url' | 'token' | 'sticker' | 'location';
	binaryPropertyName?: string;
	mediaType?: 'auto' | UploadType;
	fileName?: string;
	url?: string;
	tokenType?: UploadType;
	fileRef?: string;
	code?: string;
	latitude?: number;
	longitude?: number;
}

export async function messageAttachments(
	ctx: IExecuteFunctions,
	credentials: MaxApiCredentialsShape,
	itemIndex: number,
	body: IDataObject,
	fields: IDataObject,
	editing: boolean,
	split: boolean,
): Promise<{ media: IDataObject[]; keyboard?: IDataObject }> {
	const fail = (message: string): never => {
		throw new NodeOperationError(getMaxNode(ctx), message, { itemIndex });
	};
	const mode = editing ? ctx.getNodeParameter('attachmentsMode', itemIndex, 'keep') : 'replace';
	const existing = Array.isArray(body.attachments) ? ([...body.attachments] as IDataObject[]) : [];
	if (mode === 'remove') return { media: [] };
	// Preserve custom button types and extra fields in legacy Attachments JSON.
	for (const [index, entry] of existing.entries()) {
		if (entry.type !== 'inline_keyboard') continue;
		const rows = (entry.payload as IDataObject | undefined)?.buttons;
		if (!Array.isArray(rows) || !rows.length) return fail('Keyboard buttons must be a non-empty array of rows.');
		const buttons = rows.map((row: unknown) => {
			if (!Array.isArray(row) || !row.length) return fail('Each keyboard row needs a button.');
			return row.map((button) => {
				if (!button || typeof button !== 'object' || Array.isArray(button) ||
					typeof button.text !== 'string' || button.text.length > 128 || !button.text.trim())
					fail('Button text must be 1–128 characters long.');
				if (button?.type === 'open_app' && button.payload !== undefined && typeof button.payload !== 'string')
					fail('Open Mini App payload must be a string.');
				return button.type === 'link' ? { ...button, url: linkButtonUrl(button.url, fail) } : button;
			});
		});
		existing[index] = { ...entry, payload: { ...(entry.payload as IDataObject), buttons } };
	}
	const strictJson = getMaxNode(ctx).typeVersion >= 2;
	const validateCount = (count: number) => {
		if (count > 12) fail('Maximum 12 attachments per message including the keyboard.');
	};
	const validateGroup = (allTypes: unknown[], hasVisualInputs = false) => {
		if (allTypes.length > 1 && allTypes.includes('sticker'))
			fail('A sticker must be the only attachment.');
		const types = allTypes.filter((type) => type !== 'inline_keyboard');
		if (strictJson && allTypes.length - types.length > 1)
			fail('Use only one inline keyboard per message. Combine all button rows in one inline_keyboard attachment.');
		if ((strictJson || hasVisualInputs) && types.length > 1 && types.some((type) => type !== 'image' && type !== 'video'))
			fail('Only images and videos can be grouped. Send files, audio, locations and stickers separately.');
	};
	if (mode === 'keep') {
		if (strictJson) validateCount(existing.length);
		validateGroup(existing.map((entry) => entry.type));
		return { media: existing };
	}
	const keyboard = keyboardFromParams(ctx, itemIndex);
	const collection = ctx.getNodeParameter('attachments', itemIndex, {}) as { attachment?: AttachmentInput[] };
	const inputs = [...(collection.attachment ?? [])];
	if (!editing && fields.binaryProperty)
		inputs.push({
			source: 'binary',
			binaryPropertyName: fields.binaryProperty as string,
			mediaType: (fields.binaryType ?? 'file') as UploadType,
		});
	const count = existing.length + inputs.length;
	validateCount(count + (keyboard && !split ? 1 : 0));
	if (editing && !count && !keyboard) fail('Add attachments or a keyboard, or choose Remove All.');
	if (keyboard && existing.some((entry) => entry.type === 'inline_keyboard'))
		fail('Choose one inline keyboard per message.');
	if (!editing && fields.forwardMessageId && (body.text || count || keyboard))
		fail('A forwarded message must be sent on its own.');
	// Validate the entire collection before requesting the first upload slot.
	const prepared = inputs.map(
		(input): { type: UploadType; field: string; name?: string } | { value: IDataObject } => {
			switch (input.source) {
				case 'binary': {
					const field = typeof input.binaryPropertyName === 'string' ? input.binaryPropertyName : '';
					if (!field.trim()) fail('Input Binary Field must resolve to a non-empty field name.');
					const data = ctx.helpers.assertBinaryData(itemIndex, field);
					const type =
						!input.mediaType || input.mediaType === 'auto'
							? uploadTypeFromMime(data.mimeType)
							: input.mediaType;
					return { type, field, name: input.fileName };
				}
				case 'url': {
					const url = input.url?.trim() ?? '';
					if (!/^https?:\/\//i.test(url) || !URL.canParse(url))
						fail('Image URL must be an HTTP or HTTPS URL.');
					return { value: { type: 'image', payload: { url } } };
				}
				case 'token': {
					const token = input.fileRef?.trim();
					if (!token) fail('Attachment token is required.');
					return { value: { type: input.tokenType || 'image', payload: { token } } };
				}
				case 'sticker': {
					const code = input.code?.trim();
					if (!code) fail('Sticker code is required.');
					return { value: { type: 'sticker', payload: { code } } };
				}
				case 'location': {
					const latitude = Number(input.latitude),
						longitude = Number(input.longitude);
					if (
						!Number.isFinite(latitude) ||
						!Number.isFinite(longitude) ||
						Math.abs(latitude) > 90 ||
						Math.abs(longitude) > 180
					)
						fail('Enter valid latitude and longitude.');
					return { value: { type: 'location', latitude, longitude } };
				}
				default:
					return fail('Unknown attachment source.');
			}
		},
	);
	const requireFile = !editing && fields.requireFile === true;
	const fileTypes = ['image', 'video', 'audio', 'file'];
	const hasInvalidPhotos = (entry: IDataObject): boolean => {
		const payload = entry.payload;
		if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !('photos' in payload)) return false;
		const photos = payload.photos;
		return entry.type !== 'image' || photos === null || typeof photos !== 'object' ||
			Array.isArray(photos) || Object.entries(photos).length === 0 ||
			!Object.entries(photos).every(([key, photo]) =>
				key.trim().length > 0 && photo !== null && typeof photo === 'object' && !Array.isArray(photo) &&
				typeof photo.token === 'string' && photo.token.trim().length > 0,
			);
	};
	const isFile = (entry: IDataObject): boolean => {
		const payload = entry.payload;
		if (!fileTypes.includes(String(entry.type)) || !payload || typeof payload !== 'object' || Array.isArray(payload) || hasInvalidPhotos(entry)) return false;
		const filePayload = payload as IDataObject;
		return 'photos' in filePayload || (typeof filePayload.token === 'string' && !!filePayload.token.trim()) ||
			(entry.type === 'image' && typeof filePayload.url === 'string' &&
				/^https?:\/\//i.test(filePayload.url) && URL.canParse(filePayload.url));
	};
	if (requireFile) {
		if (existing.some(hasInvalidPhotos)) fail('Require File is enabled, but a file attachment has invalid photos.');
		if (existing.some(entry => fileTypes.includes(String(entry.type)) && entry.type !== 'image' &&
			!isFile(entry) && typeof (entry.payload as IDataObject | undefined)?.url === 'string'))
			fail('Require File accepts URLs only for images. Upload other files and use the returned token.');
		const validExisting = existing.some(isFile);
		const validPrepared = prepared.some((entry) =>
			fileTypes.includes(String('value' in entry ? entry.value.type : entry.type)),
		);
		if (!validExisting && !validPrepared) fail('Require File is enabled, but no file attachment was provided.');
	}
	const allTypes = [
		...existing.map((entry) => entry.type),
		...prepared.map((p) => ('value' in p ? p.value.type : p.type)),
		...(keyboard && !split ? ['inline_keyboard'] : []),
	];
	validateGroup(allTypes, inputs.length > 0);
	const media = existing;
	for (const p of prepared) {
		if ('value' in p) media.push(p.value);
		else {
			const uploaded = await uploadAttachment(ctx, credentials, itemIndex, p.type, p.field, p.name);
			const attachment = uploaded.attachment as IDataObject;
			if (requireFile && (!isFile(attachment) ||
				(p.type === 'image' && hasInvalidPhotos({ type: p.type, payload: uploaded.uploadResult })))) {
				fail('Require File is enabled, but the uploaded file attachment is invalid.');
			}
			media.push(attachment);
		}
	}
	return { media, keyboard };
}
