import hrJson from "./data/hr.json" with { type: "json" };
import type { Person } from "./types";

export const people: readonly Person[] = hrJson.people as Person[];

export function personById(id: string): Person | undefined {
  return people.find((p) => p.id === id);
}

export function requirePerson(id: string): Person {
  const p = personById(id);
  if (!p) throw new Error(`Unknown person: ${id}`);
  return p;
}

/** Finds a person by id, full name or first name (case-insensitive). Used by the dev identity switch. */
export function findPerson(nameOrId: string): Person | undefined {
  const q = nameOrId.trim().toLowerCase();
  return (
    people.find((p) => p.id === q) ??
    people.find((p) => p.name.toLowerCase() === q) ??
    people.find((p) => p.name.toLowerCase().split(" ")[0] === q)
  );
}

export function personByTelegramId(userId: string): Person | undefined {
  return people.find((p) => p.telegramUserId === userId);
}

export function personBySlackId(userId: string): Person | undefined {
  return people.find((p) => p.slackUserId === userId);
}
