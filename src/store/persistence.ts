import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { CircuitDoc } from '../circuit/types';

export interface ExperimentRecord {
  id: string;
  name: string;
  doc: CircuitDoc;
  createdAt: number;
  updatedAt: number;
}

export interface AutosaveRecord {
  key: 'current';
  doc: CircuitDoc;
  experimentId: string | null;
  name: string;
  savedAt: number;
}

interface LabDB extends DBSchema {
  experiments: { key: string; value: ExperimentRecord; indexes: { updatedAt: number } };
  session: { key: string; value: AutosaveRecord };
}

const DB_NAME = 'electricity-lab';
let dbPromise: Promise<IDBPDatabase<LabDB>> | null = null;

function db(): Promise<IDBPDatabase<LabDB>> {
  if (!dbPromise) {
    dbPromise = openDB<LabDB>(DB_NAME, 1, {
      upgrade(database) {
        const store = database.createObjectStore('experiments', { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt');
        database.createObjectStore('session', { keyPath: 'key' });
      },
    });
  }
  return dbPromise;
}

/** For tests: forget the cached connection. */
export function resetPersistenceCache(): void {
  dbPromise = null;
}

export async function listExperiments(): Promise<ExperimentRecord[]> {
  const all = await (await db()).getAllFromIndex('experiments', 'updatedAt');
  return all.reverse();
}

export async function getExperiment(id: string): Promise<ExperimentRecord | undefined> {
  return (await db()).get('experiments', id);
}

export async function saveExperiment(rec: { id?: string | null; name: string; doc: CircuitDoc }): Promise<ExperimentRecord> {
  const d = await db();
  const now = Date.now();
  const existing = rec.id ? await d.get('experiments', rec.id) : undefined;
  const record: ExperimentRecord = {
    id: existing?.id ?? rec.id ?? `exp_${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    name: rec.name,
    doc: structuredClone(rec.doc),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await d.put('experiments', record);
  return record;
}

export async function deleteExperiment(id: string): Promise<void> {
  await (await db()).delete('experiments', id);
}

export async function saveAutosave(doc: CircuitDoc, experimentId: string | null, name: string): Promise<void> {
  await (await db()).put('session', { key: 'current', doc: structuredClone(doc), experimentId, name, savedAt: Date.now() });
}

export async function loadAutosave(): Promise<AutosaveRecord | undefined> {
  return (await db()).get('session', 'current');
}
