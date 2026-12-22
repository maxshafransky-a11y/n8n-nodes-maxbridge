import type { INodeProperties } from 'n8n-workflow';
import { show } from './shared';

const profile = ['user_id', 'first_name', 'last_name', 'username', 'is_bot'];
const pictures = ['last_activity_time', 'name', 'avatar_url', 'full_avatar_url'];

export const botOutput = {
	id: 'user_id',
	simple: [...profile, 'description', 'commands'],
	extra: pictures,
};
export const memberOutput = {
	id: 'user_id',
	simple: [...profile, 'is_owner', 'is_admin', 'join_time', 'permissions', 'alias'],
	extra: [...pictures, 'description', 'last_access_time'],
};
export const chatOutput = {
	id: 'chat_id',
	simple: ['chat_id', 'type', 'status', 'title', 'description', 'participants_count', 'is_public',
		'link', 'owner_id', 'dialog_with_user'],
	extra: ['icon', 'last_event_time', 'participants', 'messages_count', 'pinned_message'],
};

export function outputFields(resource: string, operations: string[], fields: typeof chatOutput): INodeProperties[] {
	// Reuse the saved boolean for both node types, including legacy tools with Simplify turned off.
	return [
		{
			displayName: 'Simplify',
			name: 'simplify',
			type: 'boolean',
			default: true,
			description: 'Whether to return a simplified version of the response instead of the raw data',
			displayOptions: show(resource, operations, { '@tool': [false] }),
		},
		{
			displayName: 'Output',
			name: 'simplify',
			type: 'options',
			options: [
				{ name: 'Simplified', value: true, description: 'Return commonly used fields' },
				{ name: 'Raw', value: false, description: 'Return all fields received from MAX' },
				{ name: 'Selected Fields', value: 'selectedFields', description: 'Return the ID and fields you choose' },
			],
			default: true,
			displayOptions: show(resource, operations, { '@tool': [true] }),
		},
		{
			displayName: 'Fields to Include',
			name: 'selectedFields',
			type: 'multiOptions',
			options: [...fields.simple, ...fields.extra]
				.filter(key => key !== fields.id)
				.map(value => ({
					name: value.split('_').map(word => word === 'id' || word === 'url'
						? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)).join(' '),
					value,
				}))
				.sort((a, b) => a.name.localeCompare(b.name)),
			default: [],
			description: 'The ID is always included when returned by MAX. Leave empty for the ID alone.',
			displayOptions: show(resource, operations, { '@tool': [true], simplify: ['selectedFields'] }),
		},
	];
}
