#!/usr/bin/env node
import {homedir} from 'node:os';
import {join} from 'node:path';

process.env.DATA_DIR ||= join(homedir(), '.relevo', 'data');
await import('../dist/server.js');
