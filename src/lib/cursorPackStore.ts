/**
 * Cursor Pack Store
 *
 * Manages the user's cursor pack library with persistent storage.
 *
 * Supports: add, remove, rename, duplicate, export of custom cursor packs.
 * User packs survive page reloads via localStorage.
 */

import type { CursorPack } from "./cursorPack";
import {
  registerCursorPack,
  unregisterCursorPack,
  getImportedPacks,
} from "./cursorPack";

const STORAGE_KEY = "screenrec_cursor_packs";

interface StoredPack {
  id: string;
  name: string;
  author: string;
  version: string;
  description: string;
  category: CursorPack["category"];
  createdAt: number;
  updatedAt: number;
  packData: CursorPack;
}

function loadStoredPacks(): StoredPack[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as StoredPack[];
  } catch {
    return [];
  }
}

function saveStoredPacks(packs: StoredPack[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(packs));
  } catch {
    // Storage full or unavailable
  }
}

function storedToPack(stored: StoredPack): CursorPack {
  return {
    ...stored.packData,
    id: stored.id,
    name: stored.name,
    author: stored.author,
    version: stored.version,
    description: stored.description,
    category: stored.category,
  };
}

function packToStored(pack: CursorPack): StoredPack {
  return {
    id: pack.id,
    name: pack.name,
    author: pack.author,
    version: pack.version,
    description: pack.description,
    category: pack.category,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    packData: pack,
  };
}

export function loadUserPackLibrary(): CursorPack[] {
  const stored = loadStoredPacks();
  return stored.map(storedToPack);
}

export function addUserPack(pack: CursorPack): void {
  const stored = loadStoredPacks();
  const existing = stored.findIndex((p) => p.id === pack.id);
  if (existing >= 0) {
    stored[existing] = packToStored({ ...pack, updatedAt: Date.now() } as any);
    stored[existing].updatedAt = Date.now();
  } else {
    stored.push(packToStored(pack));
  }
  saveStoredPacks(stored);
  registerCursorPack(pack);
}

export function removeUserPack(packId: string): void {
  const stored = loadStoredPacks().filter((p) => p.id !== packId);
  saveStoredPacks(stored);
  unregisterCursorPack(packId);
}

export function renameUserPack(packId: string, newName: string): void {
  const stored = loadStoredPacks();
  const entry = stored.find((p) => p.id === packId);
  if (entry) {
    entry.name = newName;
    entry.updatedAt = Date.now();
    saveStoredPacks(stored);

    const pack = storedToPack(entry);
    registerCursorPack(pack);
  }
}

export function duplicateUserPack(packId: string): CursorPack | null {
  const stored = loadStoredPacks();
  const entry = stored.find((p) => p.id === packId);
  if (!entry) return null;

  const newId = `${packId}-copy-${Date.now()}`;
  const newPack: StoredPack = {
    ...entry,
    id: newId,
    name: `${entry.name} (Copy)`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    packData: {
      ...entry.packData,
      id: newId,
      name: `${entry.name} (Copy)`,
    },
  };

  stored.push(newPack);
  saveStoredPacks(stored);

  const pack = storedToPack(newPack);
  registerCursorPack(pack);
  return pack;
}

export function exportUserPack(packId: string): string | null {
  const stored = loadStoredPacks();
  const entry = stored.find((p) => p.id === packId);
  if (!entry) return null;

  return JSON.stringify(entry.packData, null, 2);
}

export function getUserPackCount(): number {
  return loadStoredPacks().length;
}

export function initializeUserPackLibrary(): void {
  const stored = loadStoredPacks();
  for (const s of stored) {
    registerCursorPack(storedToPack(s));
  }
}
