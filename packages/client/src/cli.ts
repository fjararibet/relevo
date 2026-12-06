#!/usr/bin/env node
import {spawn} from 'node:child_process';
import {constants} from 'node:os';
import {parseArgs} from 'node:util';
import {cancel, openSession, withTurn} from './index.js';

function run(command: string[], signal: AbortSignal): Promise<number> {
  signal.throwIfAborted();
  const child = spawn(command[0], command.slice(1), {stdio: 'inherit'});
  let force: ReturnType<typeof setTimeout>;
  const interrupt = () => {
    child.kill(signal.reason === 'SIGINT' ? 'SIGINT' : 'SIGTERM');
    force = setTimeout(() => child.kill('SIGKILL'), 2000);
  };
  signal.addEventListener('abort', interrupt, {once: true});
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, killedBy) => {
      clearTimeout(force);
      signal.removeEventListener('abort', interrupt);
      resolve(code ?? (killedBy ? 128 + constants.signals[killedBy] : 1));
    });
  });
}

async function main(args: string[]) {
  const separator = args.indexOf('--');
  const usage = 'Uso: relevo-ai run --client <nombre> [--label <texto>] -- <comando...>';
  if (args[0] !== 'run' || separator < 1 || !args[separator + 1]) throw new Error(usage);
  const {values} = parseArgs({args: args.slice(1, separator), options: {
    client: {type: 'string'}, label: {type: 'string'},
  }});
  if (!values.client) throw new Error(usage);

  const stop = new AbortController();
  const interrupt = () => stop.abort('SIGINT');
  const terminate = () => stop.abort('SIGTERM');
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    const session = await openSession({client: values.client, label: values.label});
    try {
      return await withTurn(session, signal => run(args.slice(separator + 1), signal), stop.signal);
    } finally {
      await cancel(session);
    }
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (error === 'SIGINT' || error === 'SIGTERM') {
    process.exitCode = 128 + constants.signals[error];
  } else {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
