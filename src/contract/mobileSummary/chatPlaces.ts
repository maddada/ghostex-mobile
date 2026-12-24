/** The `chatPlaces` of a computer's summary, drawn by contract/chatPlaces.ts. */

import { isObject } from './json';

export type OwnLinePlace = {
  lane: string;
  /** The `globalRef` of the chat that stands on it. */
  chat: string;
  /** The name the user gave it; the chat's title without one. */
  name?: string;
  /** The Space it was moved to; Other when `id` is empty. Its project's Space without one. */
  space?: { id: string; name: string };
  hidden?: boolean;
  /** The lane it stands under, '' for the top of the list; under its own project without one. */
  under?: string;
};

export type ChatPlaces = {
  /** Spaces are on, so Home leads them (spaces/homeSpace.ts). */
  home: boolean;
  /** The folders of Ask Ghostex AI's chats, which are listed with Ghostex AI. */
  helpHomes: string[];
  /** The lane each project is, by project id. */
  projects: Record<string, string>;
  /** The lane each group of projects is, by collection id. */
  groups: Record<string, string>;
  /** The lane each chat was put in, by its `globalRef`. */
  chats: Record<string, string>;
  /** Every chat's own line, in the order they stand among those under the same lane. */
  own: OwnLinePlace[];
};

/** On a project that is no project but a chat's own line in the list (`withChatPlaces`). */
export type OwnLine = {
  /** The project its chat came from, whose Space it is in until it is moved to another. */
  homeProjectId: string;
  place: OwnLinePlace;
};

function texts(value: unknown): Record<string, string> {
  if (!isObject(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

export function parseChatPlaces(value: unknown): ChatPlaces | undefined {
  if (!isObject(value)) return undefined;
  const own = (Array.isArray(value.own) ? value.own : []).flatMap((row): OwnLinePlace[] => {
    if (!isObject(row) || typeof row.lane !== 'string' || typeof row.chat !== 'string') return [];
    const space = isObject(row.space) ? row.space : null;
    return [
      {
        lane: row.lane,
        chat: row.chat,
        ...(typeof row.name === 'string' ? { name: row.name } : {}),
        ...(space === null
          ? {}
          : {
              space: {
                id: typeof space.id === 'string' ? space.id : '',
                name: typeof space.name === 'string' ? space.name : '',
              },
            }),
        ...(row.hidden === true ? { hidden: true } : {}),
        ...(typeof row.under === 'string' ? { under: row.under } : {}),
      },
    ];
  });
  return {
    home: value.home === true,
    helpHomes: typeof value.helpHome === 'string' ? [value.helpHome] : [],
    projects: texts(value.projects),
    groups: texts(value.groups),
    chats: texts(value.chats),
    own,
  };
}
