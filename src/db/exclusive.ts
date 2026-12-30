import { type SQLiteDatabase } from 'expo-sqlite';

/**
 * Every screen shares one SQLite connection, so a transaction would take in whatever else the app
 * happened to write meanwhile, and undo it on a rollback. This makes the app's own statements wait
 * while a transaction runs, and a transaction wait for the statements already under way.
 */
interface Gate {
  /** Resolves once the last transaction asked for has ended. */
  tail: Promise<void>;
  waiting: number;
  statements: Set<Promise<unknown>>;
  direct: SQLiteDatabase;
}

const gates = new WeakMap<SQLiteDatabase, Gate>();
const GATED = ['execAsync', 'runAsync', 'getFirstAsync', 'getAllAsync'] as const;

/** Call once, before anything else uses the database. */
export function installGate(db: SQLiteDatabase): void {
  if (gates.has(db)) return;
  const direct = Object.create(db) as SQLiteDatabase;
  const gate: Gate = { tail: Promise.resolve(), waiting: 0, statements: new Set(), direct };
  const gated = db as unknown as Record<string, unknown>;
  const ungated = direct as unknown as Record<string, unknown>;

  for (const name of GATED) {
    const original = (db[name] as (...args: unknown[]) => Promise<unknown>).bind(db);
    ungated[name] = original;
    gated[name] = async (...args: unknown[]) => {
      while (gate.waiting > 0) await gate.tail;
      const running = original(...args);
      gate.statements.add(running);
      try {
        return await running;
      } finally {
        gate.statements.delete(running);
      }
    };
  }
  gated.withTransactionAsync = () => Promise.reject(new Error('Use exclusive() for transactions.'));
  gates.set(db, gate);
}

/** Throw from a transaction to undo it and still return a value. */
class Undo<T> {
  constructor(readonly value: T) {}
}

/**
 * Runs `task` as one transaction with nothing else from the app inside it. The task must use the
 * handle it is given: the shared one would wait for the task itself.
 */
export function exclusive<T>(
  db: SQLiteDatabase,
  task: (tx: SQLiteDatabase, undoAndReturn: (value: T) => never) => Promise<T>
): Promise<T> {
  const gate = gates.get(db);
  if (!gate) throw new Error('installGate() has not run for this database.');

  const run = async (): Promise<T> => {
    while (gate.statements.size > 0) await Promise.allSettled([...gate.statements]);
    const tx = gate.direct;
    await tx.execAsync('BEGIN IMMEDIATE');
    try {
      const result = await task(tx, (value) => {
        throw new Undo(value);
      });
      await tx.execAsync('COMMIT');
      return result;
    } catch (error) {
      // Some failures (a full disk) have already rolled back, which makes this fail in turn.
      await tx.execAsync('ROLLBACK').catch(() => {});
      if (error instanceof Undo) return error.value as T;
      throw error;
    }
  };

  gate.waiting++;
  const result = gate.tail.then(run).finally(() => {
    gate.waiting--;
  });
  gate.tail = result.then(
    () => {},
    () => {}
  );
  return result;
}
