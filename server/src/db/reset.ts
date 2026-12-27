import { rmSync } from 'node:fs';
import { config } from '../config';
import { Repository } from './repository';
import { sampleCases } from './samples';

for (const suffix of ['', '-shm', '-wal']) rmSync(config.databasePath + suffix, { force: true });
const repository = new Repository(config.databasePath);
for (const sample of sampleCases()) repository.createCase(sample.title, sample.data);
console.log(`Recreated ${config.databasePath} with ${repository.countCases()} synthetic cases`);
repository.close();
