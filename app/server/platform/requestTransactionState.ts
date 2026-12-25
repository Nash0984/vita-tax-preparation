import type { Request } from 'express';

export const requestTransactionFailed = Symbol.for(
  'jawn.vita.requestTransactionFailed',
);

const requestAfterRollbackTasks = Symbol.for(
  'jawn.vita.requestAfterRollbackTasks',
);

type RequestWithTransactionTasks = Request & {
  [requestAfterRollbackTasks]?: Array<() => Promise<void>>;
};

export function deferUntilAfterRollback(
  req: Request,
  task: () => Promise<void>,
): void {
  const state = req as RequestWithTransactionTasks;
  (state[requestAfterRollbackTasks] ??= []).push(task);
}

export async function runAfterRollbackTasks(req: Request): Promise<void> {
  const state = req as RequestWithTransactionTasks;
  const tasks = state[requestAfterRollbackTasks] ?? [];
  state[requestAfterRollbackTasks] = [];
  for (const task of tasks) await task();
}