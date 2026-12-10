// Adapted from talents/server/codegraph-export.ts. See vendor/talents-codegraph/PROVENANCE.json.
import { DatabaseSync, backup } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { isTestPath } from './codegraph-query.mjs';
export class IncompleteIndex extends Error {
    state;
    constructor(state){
        super('CodeGraph index is incomplete (' + (state ?? 'unknown') + '); finish indexing before exporting'), this.state = state;
    }
}
const checksum = (bytes)=>createHash('sha256').update(bytes).digest('hex');
function revision(repository) {
    try {
        return execFileSync('git', [
            'rev-parse',
            'HEAD'
        ], {
            cwd: repository,
            encoding: 'utf8',
            timeout: 10_000,
            stdio: [
                'ignore',
                'pipe',
                'ignore'
            ]
        }).trim();
    } catch  {
        return '';
    }
}
export async function exportSnapshot({ repository, projectId, output, root, prune = false, stamp }) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/.test(projectId)) throw new Error('Invalid project id: ' + projectId);
    const temp = mkdtempSync(resolve(tmpdir(), 'talents-codegraph-'));
    const databasePath = resolve(temp, 'codegraph.db');
    const live = new DatabaseSync(resolve(repository, '.codegraph/codegraph.db'), {
        readOnly: true
    });
    let db;
    try {
        await backup(live, databasePath);
        live.close();
        db = new DatabaseSync(databasePath, {
            readOnly: true
        });
        db.exec('BEGIN');
        for (const [table, fields] of Object.entries({
            nodes: [
                'id',
                'kind',
                'file_path',
                'start_line'
            ],
            edges: [
                'id',
                'source',
                'target',
                'kind',
                'provenance'
            ],
            files: [
                'path',
                'content_hash',
                'errors'
            ]
        })){
            const columns = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c)=>c.name));
            if (fields.some((f)=>!columns.has(f))) throw new Error(`Unsupported CodeGraph schema: ${table}`);
        }
        const meta = Object.fromEntries(db.prepare('SELECT key, value FROM project_metadata').all().map((r)=>[
                r.key,
                r.value
            ]));
        if (meta.index_state !== 'complete') throw new IncompleteIndex(meta.index_state);
        const nodes = db.prepare(`SELECT id, kind, name, language, qualified_name AS qualifiedName, file_path AS filePath,
      start_line AS startLine, end_line AS endLine, signature FROM nodes ORDER BY id`).all().map((n)=>({
                ...n,
                test: isTestPath(n.filePath)
            }));
        const ids = new Set(nodes.map((n)=>n.id));
        const edges = db.prepare('SELECT id, source, target, kind, line, provenance FROM edges ORDER BY id').all();
        for (const e of edges)if (!ids.has(e.source) || !ids.has(e.target)) throw new Error(`Dangling edge ${e.id}`);
        const files = db.prepare('SELECT path, content_hash, errors FROM files ORDER BY path').all();
        const sources = Object.create(null);let attachedBytes=0;
        const digest = createHash('sha256');
        for (const f of files){
            if(typeof f.path!=='string'||f.path.includes('\\')||f.path.split('/').some(p=>p==='..'||p==='.')||!/^[a-f0-9]{64}$/i.test(f.content_hash))throw new Error('Invalid indexed file identity');
            const path = resolve(repository, f.path);
            if (!path.startsWith(repository + sep)) throw new Error(`Invalid source path ${f.path}`);
            try {
                if(!realpathSync(path).startsWith(realpathSync(repository)+sep))throw new Error('Source symlink escapes repository');if(statSync(path).size>2000000)throw new Error('Indexed source exceeds 2 MB');const bytes = readFileSync(path);attachedBytes+=bytes.length;if(attachedBytes>60000000)throw new Error('CodeGraph source snapshot exceeds 60 MB');
                if (checksum(bytes) === f.content_hash) sources[f.path] = bytes.toString('utf8');
            } catch (error) {
                if (error.code !== 'ENOENT') throw error;
            }
            digest.update(f.path).update('\0').update(f.content_hash).update('\0');
        }
        const count = (list)=>list.reduce((a, n)=>({
                    ...a,
                    [n.kind]: (a[n.kind] ?? 0) + 1
                }), {});
        const sourceDigest = digest.digest('hex');
        const indexedAt = new Date(Number(db.prepare('SELECT max(indexed_at) AS t FROM files').get().t)).toISOString();
        const metadata = {
            project: projectId,
            root,
            toolVersion: meta.indexed_with_version,
            indexedAt,
            exportedAt: new Date().toISOString(),
            revision: revision(repository),
            sourceDigest,
            snapshotId: createHash('sha256').update(JSON.stringify([
                meta.indexed_with_version,
                meta.indexed_with_extraction_version,
                indexedAt,
                sourceDigest,
                nodes,
                edges
            ])).digest('hex').slice(0, 16),
            files: files.length,
            nodes: nodes.length,
            edges: edges.length,
            parseErrors: files.filter((f)=>f.errors && JSON.parse(f.errors).length).length,
            unresolved: Number(db.prepare('SELECT count(*) AS n FROM unresolved_refs').get().n),
            nodeKinds: count(nodes),
            edgeKinds: count(edges)
        };
        db.exec('COMMIT');
        const snapshots = resolve(output, 'snapshots'), destination = resolve(snapshots, metadata.snapshotId);
        if (!existsSync(destination)) {
            const staging = resolve(snapshots, '.' + metadata.snapshotId + '.tmp');
            rmSync(staging, {
                recursive: true,
                force: true
            });
            mkdirSync(staging, {
                recursive: true
            });
            writeFileSync(resolve(staging, 'graph.json'), JSON.stringify({
                schemaVersion: 1,
                metadata,
                nodes,
                edges,
                sources
            }) + '\n');
            renameSync(staging, destination);
        }
        writeFileSync(resolve(output, 'current.json.tmp'), JSON.stringify({
            schemaVersion: 1,
            snapshotId: metadata.snapshotId,
            ...stamp ? {
                stamp
            } : {}
        }, null, 2) + '\n');
        renameSync(resolve(output, 'current.json.tmp'), resolve(output, 'current.json'));
        if (prune) {
            for (const name of readdirSync(snapshots))if (name !== metadata.snapshotId) rmSync(join(snapshots, name), {
                recursive: true,
                force: true
            });
        }
        return metadata;
    } finally{
        db?.close();
        if (live.isOpen) live.close();
        rmSync(temp, {
            recursive: true,
            force: true
        });
    }
}
