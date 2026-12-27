"""Deterministic checks on locally verified evidence. No model or network required."""
import re
from urllib.parse import urlsplit

SECTIONS = {
    3: ('需求映射', '存储', '权限', '回退'),
    4: ('成功', '失败', '越权', '恢复'),
    6: ('验证范围', '验证结果'),
}


# Normalize only supported headings before duplicate detection.
ENGLISH_SECTIONS = {
    3: ('Requirements mapping', 'Storage', 'Permissions', 'Rollback'),
    4: ('Success', 'Failure', 'Unauthorized access', 'Recovery'),
    6: ('Verification scope', 'Verification results'),
}
ALIASES = {name.casefold(): SECTIONS[stage][i] for stage, names in ENGLISH_SECTIONS.items()
           for i, name in enumerate(names)}


def _body(value):
    if not isinstance(value, str):
        return ''
    value = re.sub(r'<!--.*?(?:-->|$)', '', value, flags=re.S)
    return re.sub(r'^\s*#{1,6}\s+.*$', '', value, flags=re.M).strip()


def _meaningful(value):
    body = _body(value)
    if re.search(r'\b(?:TODO|TBD|FIXME)\b|待填写|待补充|请填写|占位符|\{\{.+?\}\}', body, re.I):
        return False
    chars = re.sub(r'[\W_]', '', body)
    return len(chars) >= 8 and len(set(chars.casefold())) >= 4


def _sections(text):
    """Reject repeated sections and headings hidden inside comments/code fences."""
    if not isinstance(text, str):
        return {}
    text = text.replace('\r\n', '\n')
    text = re.sub(r'<!--.*?(?:-->|$)', '', text, flags=re.S)
    text = re.sub(r'^(\x60{3,}|~{3,}).*?(?:^\1\s*$|\Z)', '', text, flags=re.M | re.S)
    parts = re.split(r'^##[ \t]+(.+?)[ \t]*$', text, flags=re.M)
    values = {}
    for key, body in zip(parts[1::2], parts[2::2]):
        key = ALIASES.get(key.casefold(), key)
        values[key] = body.strip() if key not in values else ''
    return values


def _https(url):
    if not isinstance(url, str) or re.search(r'[\s\\]', url):
        return False
    try:
        info = urlsplit(url)
        return (info.scheme == 'https' and bool(info.hostname) and info.username is None
                and info.port in (443, None))
    except ValueError:
        return False


def _stages(value):
    return isinstance(value, list) and all(type(i) is int and 0 <= i < 8 for i in value)


def _criterion_text(stage, index, text, evidence):
    """Search only authored evidence. Headings, comments and code are never keyword evidence."""
    if stage in SECTIONS and index < len(SECTIONS[stage]):
        text = _sections(text).get(SECTIONS[stage][index])
    elif (stage, index) in ((2, 2), (6, 3)):
        text = evidence.get('review')
    elif (stage, index) == (5, 3):
        text = _body(text) + '\n' + _body(evidence.get('review'))
    elif (stage, index) == (8, 0):
        text = evidence.get('knowledge')
    return re.sub(r'^(`{3,}|~{3,}).*?(?:^\1\s*$|\Z)', '', _body(text), flags=re.M | re.S).casefold()


def evaluate(stage, evidence, rubric=None, *, candidate=False):
    """A rubric can raise quality requirements but cannot replace trusted stage evidence."""
    if type(stage) is not int or not 0 <= stage <= 8 or not isinstance(evidence, dict):
        raise ValueError('Invalid stage evidence')
    if type(candidate) is not bool or candidate and stage not in (1, 2):
        raise ValueError('Only requirements and prototype can await a decision')
    get = evidence.get
    if 'stage' in evidence and (type(get('stage')) is not int or stage != get('stage')):
        raise ValueError('Stage mismatch')
    text = get('text')
    if stage == 8 and isinstance(text, str):
        text = re.split(r'(?i)^##[ \t]+(?:阶段记录|Stage records)[ \t]*$', text, maxsplit=1, flags=re.M)[0]
    doc = _meaningful(text)
    review = _meaningful(get('review'))
    checks = {}
    if stage == 0:
        environment, goal = get('environment'), get('goal')
        checks = {
            '任务目标': isinstance(goal, str) and bool(goal.strip()),
            '环境清单': isinstance(environment, dict) and bool(environment),
            '环境检测结果': isinstance(environment, dict) and any(
                isinstance(v, str) and v.strip() or v is True for v in environment.values()),
            '初始化记录': doc,
        }
    elif stage == 1:
        checks = {'需求文档': doc, '原型文件': get('html') is True,
                  '预览图': get('preview') is True, '需求确认': get('approved') is True}
    elif stage == 2:
        checks = {'原型记录': doc, '可预览原型': get('html') is True and get('preview') is True,
                  '交互评审': review, '原型确认': get('approved') is True}
    elif stage in SECTIONS:
        parts = _sections(text)
        for name in SECTIONS[stage]:
            value = parts.get(name)
            checks[name] = _meaningful(value) and list(parts.values()).count(value) == 1
        if stage == 6:
            checks.update({'回归通过': type(get('test')) is int and get('test') == 0, '集成评审': review})
    elif stage == 5:
        files = get('changed')
        checks = {
            '改动文件': isinstance(files, list) and bool(files) and all(isinstance(f, str) and f.strip() for f in files),
            '失败复现': type(get('red')) is int and get('red') != 0,
            '修复通过': type(get('green')) is int and get('green') == 0,
            '实现与评审记录': doc and review,
        }
    elif stage == 7:
        deployment = get('deployment')
        checks = {
            '发布授权': get('approved') is True and get('authorized') is True,
            '本人私有站点': get('audience') == 'private' and _https(get('url')),
            '发布后核验': get('verified') is True,
            '部署记录': doc and isinstance(deployment, str) and bool(deployment.strip()),
        }
    elif stage == 8:
        done, skipped = get('completed'), get('skipped')
        checks = {
            '知识沉淀': _meaningful(get('knowledge')),
            '完成阶段': _stages(done) and bool(done),
            '阶段无遗漏或重复': _stages(done) and _stages(skipped) and sorted(done + skipped) == list(range(8)),
            '归档记录': doc,
        }
    issues = [name for name, passed in checks.items() if not passed]
    gate_results = list(checks.values())
    keyword_misses = []
    weights = [25] * 4
    threshold = 100
    if rubric is not None:
        from rubrics import validate
        product = get('product', rubric.get('product') if isinstance(rubric, dict) else None)
        rule = validate(stage, product, rubric)
        weights, threshold = rule['weights'], rule['threshold']
        scored = {}
        for index, (gate, criterion) in enumerate(zip(checks.values(), rule['criteria'])):
            keywords = criterion['keywords']
            matched = True
            if keywords:
                content = _criterion_text(stage, index, text, evidence)
                matched = any(word.casefold() in content for word in keywords)
            if not matched:
                keyword_misses.append(index)
            scored[criterion['label']] = bool(gate and matched)
        checks = scored
    mask = sum(1 << i for i, passed in enumerate(checks.values()) if passed)
    score = sum(w for i, w in enumerate(weights) if mask & (1 << i))
    # Keep the original blocking reasons, especially 需求确认 and 原型确认. The engine
    # uses those to distinguish a valid pending decision from an incomplete submission.
    keyword_issues = [label + '（缺少约定关键词）' for i,label in enumerate(checks) if i in keyword_misses]
    if not issues and score < threshold:
        issues = keyword_issues
    result = dict(score=score, passed=not issues, issues=issues, checks=checks, mask=mask)
    if candidate:
        # Both preflight stages reserve the fourth position for the decision. Check
        # reachability, never synthesize approval or change the actual observed score.
        blockers = [item for item in issues if item not in ('需求确认','原型确认')]
        available = sum(weight for i, weight in enumerate(weights)
                        if (gate_results[i] or i == 3) and i not in keyword_misses)
        result['draft_issues'] = blockers or (keyword_issues if available < threshold else [])
    return result
