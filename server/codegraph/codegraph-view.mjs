// Adapted from talents/server/codegraph-view.ts. See vendor/talents-codegraph/PROVENANCE.json.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { HttpError } from './support.mjs';
import { localMinute } from './support.mjs';
import { exportSnapshot, IncompleteIndex } from './codegraph-export.mjs';
export const sourceKey = (sourceId)=>createHash('sha256').update(sourceId).digest('hex').slice(0, 16);
const parsed = new Map();
export function readSnapshot(dir, projectId) {
    if (!existsSync(join(dir, 'current.json'))) return null;
    const current = JSON.parse(readFileSync(join(dir, 'current.json'), 'utf8'));
    if (current.schemaVersion !== 1 || !/^[a-f0-9]{16}$/.test(current.snapshotId)) throw new Error('CodeGraph 快照指针无效');
    const path = join(dir, 'snapshots', current.snapshotId, 'graph.json');
    const stat = statSync(path), stamp = `${current.snapshotId}:${stat.mtimeMs}:${stat.size}`, cached = parsed.get(dir);
    if (cached?.stamp === stamp) return cached.data;
    const data = JSON.parse(readFileSync(path, 'utf8'));
    if (data.schemaVersion !== 1 || data.metadata.project !== projectId || data.metadata.snapshotId !== current.snapshotId) throw new Error('CodeGraph 快照格式无效');
    parsed.set(dir, {
        stamp,
        data
    });
    return data;
}
export function indexStamp(repository) {
    const parts = [];
    for (const name of [
        'codegraph.db',
        'codegraph.db-wal'
    ]){
        try {
            const s = statSync(join(repository, '.codegraph', name));
            if (s.size || name === 'codegraph.db') parts.push(`${name}:${s.mtimeMs}:${s.size}`);
        } catch  {
            if (name === 'codegraph.db') return null;
        }
    }
    return parts.join('|');
}
export class CodegraphViews {
    directory;
    exporter;
    pending = new Map();
    constructor(directory, exporter = exportSnapshot){
        this.directory = directory;
        this.exporter = exporter;
    }
    dir(projectId, sourceId) {
        return join(this.directory, projectId, sourceKey(sourceId));
    }
    cached(projectId, sourceId) {
        return readSnapshot(this.dir(projectId, sourceId), projectId);
    }
    async refresh(projectId, sourceId, repository) {
        const dir = this.dir(projectId, sourceId), stamp = indexStamp(repository);
        if (!stamp) throw new HttpError('代码仓中还没有 CodeGraph 索引', 404);
        const running = this.pending.get(dir);
        if (running) return running;
        const last = this.cached(projectId, sourceId);
        if (last && JSON.parse(readFileSync(join(dir, 'current.json'), 'utf8')).stamp === stamp) return last.metadata;
        const job = this.exporter({
            repository,
            projectId,
            output: dir,
            root: repository,
            prune: false,
            stamp
        }).finally(()=>this.pending.delete(dir));
        this.pending.set(dir, job);
        return job;
    }
    async view(projectId, sourceId, repository) {
        try {
            await this.refresh(projectId, sourceId, repository);
        } catch (error) {
            const last = this.cached(projectId, sourceId), when = last && localMinute(last.metadata.indexedAt);
            if (error instanceof IncompleteIndex) {
                if (!last) throw new HttpError('索引正在构建或更新，请稍后刷新', 409);
                return {
                    graph: last,
                    notice: '索引正在更新，显示的是 ' + when + ' 的索引'
                };
            }
            if (error instanceof HttpError && error.status === 404) return last && {
                graph: last,
                notice: '代码仓中已没有 CodeGraph 索引，显示的是 ' + when + ' 的索引'
            };
            throw error;
        }
        return {
            graph: this.cached(projectId, sourceId)
        };
    }
}
