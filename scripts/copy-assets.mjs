// Copies the node icons and codex file next to the compiled JavaScript in dist/.
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
let copied = 0;
for (const dir of ['credentials', 'nodes/Preternix']) {
	mkdirSync(join(root, 'dist', dir), { recursive: true });
	for (const name of readdirSync(join(root, dir))) {
		if (!/\.(svg|png|node\.json)$/.test(name)) continue;
		copyFileSync(join(root, dir, name), join(root, 'dist', dir, name));
		copied += 1;
	}
}
console.log(`Copied ${copied} assets into dist/.`);
