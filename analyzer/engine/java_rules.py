"""Static, reviewable Java facts. Never execute code or infer a successful transaction."""
import hashlib
import re
from collections import defaultdict
from java_introspection import masked, split_args


def compact(text):
    return ' '.join(text.split())


def guards(statements, parents=()):
    """Retain branch polarity. Do not invert a reject predicate into a success condition."""
    for stmt in statements:
        kind = stmt['kind']
        if kind == 'if':
            condition = compact(stmt['condition'])
            for branch, positive in [('yes', True), ('no', False)]:
                if branch not in stmt:
                    continue
                child = stmt[branch]
                path = (*parents, dict(condition=condition, when=positive))
                body = child.get('children', [child])
                if body and body[-1]['kind'] == 'statement':
                    text = body[-1]['text']
                    outcome = re.match(r'(throw|return|continue|break)\b', masked(text))
                    if outcome:
                        yield stmt['start'], path, outcome[1], text
                yield from guards(body, path)
        elif kind == 'block':
            yield from guards(stmt['children'], parents)
        elif kind == 'try':
            yield from guards([stmt['yes']], parents)
            for _, child in stmt['catches']:
                yield from guards([child], parents)
            if stmt.get('final'):
                yield from guards([stmt['final']], parents)
        elif 'yes' in stmt:
            yield from guards([stmt['yes']], parents)


def extract(index, behaviors, traces, controllers, rules, nodes, edges, evidence):
    from enrich_models import SourceFlow
    by_id = {n['id']: n for n in nodes}
    components = {r['evidence'][0]['path']: r for r in rules if r.get('declaredClass')}
    users = defaultdict(list)
    for behavior in behaviors:
        methods = [controllers.get(behavior['id']), *traces.get(behavior['id'], [])]
        for method in methods:
            if method:
                users[method['id']].append(behavior)
    for method in index.methods:
        cls = method['cls']
        code = cls['mask']
        callers = users[method['id']]
        if not callers and not (re.search(r'@(Service|Component|Entity|RestController)\b', code)
                or re.search(r'(?:Service|Policy|Validator|Calculator|Handler|UseCase|Processor|Listener|Facade)$', cls['name'])
                or '/domain/' in cls['key']):
            continue
        body = masked(method['body'])
        start = method['bodyStart'] + 1
        def anchor(offset):
            return evidence(cls['path'], code.count('\n', 0, start + offset) + 1)
        name = cls['name'] + '.' + method['name']
        signature = name + '(' + ','.join(re.sub(r'\s+\w+$','',compact(p)) for p in split_args(method['params'])) + ')'
        annotations = masked(method['annotations'])
        tx = re.search(r'@Transactional\b(?:\s*\(([^)]*)\))?', annotations)
        scope = 'method'
        if not tx:
            head = re.split(r'\b(?:class|record|interface)\s+' + re.escape(cls['name']) + r'\b', code, maxsplit=1)[0]
            tx = re.search(r'@Transactional\b(?:\s*\(([^)]*)\))?', head)
            scope = 'class'
        facts = dict(symbol=name, signature=signature, line=method['line'])
        if tx:
            propagation = re.search(r'propagation\s*=\s*(?:Propagation\.)?(\w+)', tx[1] or '')
            facts['transaction'] = dict(propagation=propagation[1] if propagation else 'DEFAULT',
                                        scope=scope, declaration=compact(tx[0]))
        for key, pattern in (
            ('stateWrites', r'\b(?:this\.)?(?:status|state)\s*=(?!=)\s*[\w.]+|\bset(?:Status|State)\s*\([\w.]+\)'),
            ('idempotencyHints', r'\b\w*(?:[Ii]dempoten\w*|[Dd]edup\w*)\b'),
            ('outboundCalls', r'\b\w+(?:Client|Gateway|Port|Publisher|Template|Producer)\s*\.\s*\w+(?=\s*\()'),
            ('exceptions', r'\bthrow\s+new\s+[\w.]+'),
            ('calculations', r'\b(?:return\s+|\w+\s*=(?!=)\s*)[^;{}]{1,160}?(?:\.multiply\(|\.divide\(|\.setScale\(| [*/+-] )[^;{}]{1,160};')):
            matches = list(dict.fromkeys(compact(x[0]) for x in re.finditer(pattern, body)))
            if matches:
                facts[key] = matches
        if len(facts) > 3:
            facts['evidence'] = [evidence(cls['path'], method['line'])]
            component = components.get(cls['key'])
            if component:
                component.setdefault('implementationFacts', []).append(facts)
                by_id[component['id']]['implementationFacts'] = component['implementationFacts']
            for b in callers:
                b.setdefault('implementationFacts', []).append(facts)
                by_id[b['id']]['implementationFacts'] = b['implementationFacts']
        if not re.search(r'\bif\s*\(', body):
            continue
        statements = SourceFlow(method, evidence).block()
        seen = defaultdict(int)
        for offset, path, outcome, text in guards(statements):
            predicate = path[-1]['condition']
            if not predicate:
                continue
            exc = re.search(r'throw\s+new\s+([\w.]+)', masked(text))
            reason = re.search(r'\(\s*"([A-Z][A-Z0-9_.-]+)"', text)
            result = dict(kind=outcome.upper(), when=path[-1]['when'])
            if exc:
                result.update(exception=exc[1])
                if reason:
                    result['code'] = reason[1]
            if outcome=='return':
                result['value'] = compact(text[6:]).rstrip(';')[:240]
            fingerprint = repr((cls['key'], signature, path, result))
            seen[fingerprint] += 1
            key = hashlib.sha256((fingerprint + str(seen[fingerprint])).encode()).hexdigest()[:20]
            rid = 'RULE-' + key
            title = name + ' · ' + (result.get('code') or result.get('exception') or result.get('value') or outcome)[:88]
            rule = dict(id=rid, name=title, context=cls['context'], ruleType='VALIDATION' if exc else 'DECISION',
                        extraction='java-guard', expression=predicate, branchPath=list(path), outcome=result,
                        description='静态分支候选，需结合前序分支和调用条件核验。', implementationType='JAVA',
                        formalizationStatus='STATIC_BRANCH', reviewRequired=True, implementationFacts=[facts],
                        evidence=[anchor(offset)], reusedBy=[b['id'] for b in callers])
            rules.append(rule)
            nodes.append(dict(rule, model='M3', label=title))
            for b in callers:
                b['appliedRules'].append(rid)
                edges.append(dict(source=b['id'], target=rid, label='静态路径条件', status='MAPPED', evidence=rule['evidence']))
            if not callers:
                edges.append(dict(source='CTX-'+cls['context'], target=rid, label='模块条件', status='CODE', evidence=rule['evidence']))
