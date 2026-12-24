import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import process from 'node:process';

const baseline = new Set(
    JSON.parse(
        readFileSync(
            new URL('./security-audit-baseline.json', import.meta.url),
            'utf8'
        )
    )
);

const result = spawnSync('bun', ['audit', '--json'], {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
});

let audit;
try {
    audit = JSON.parse(result.stdout);
} catch {
    process.stderr.write(`${result.stderr || result.stdout}\n`);
    process.exit(1);
}

const newIssues = [];
for (const [pkg, advisories] of Object.entries(audit)) {
    for (const advisory of advisories) {
        if (
            (advisory.severity === 'high' ||
                advisory.severity === 'critical') &&
            !baseline.has(advisory.url)
        ) {
            newIssues.push(`${pkg}: ${advisory.title} (${advisory.url})`);
        }
    }
}

if (newIssues.length > 0) {
    process.stderr.write('New high/critical dependency vulnerabilities found:\n');
    for (const issue of newIssues) process.stderr.write(`  - ${issue}\n`);
    process.exit(1);
}

process.stdout.write('No new high/critical dependency vulnerabilities found.\n');
