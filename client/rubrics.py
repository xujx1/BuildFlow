"""Local originals for the 18 BuildFlow artifact rubrics and Langfuse evaluators.

Each row follows the four fixed evidence positions in artifact_quality. Remote
text prompts can adjust scoring data, never define evidence probes or code.
"""
import re

STAGES = ('init', 'requirements', 'prototype', 'design', 'cases', 'code', 'verify', 'release', 'archive')

# Per artifact: weights, score threshold, evidence descriptions in bit order.
_DEFAULTS = {
    'b': (
        ((30, 20, 30, 20), 85, ('企业业务目标已指定', '企业开发工具清单已登记', '工具可用性有实测结果', '业务项目初始化有记录')),
        ((40, 15, 10, 35), 85, ('业务流程需求有正文', '业务原型有离线文件', '流程预览图已生成', '业务需求已获确认')),
        ((20, 15, 35, 30), 85, ('业务操作步骤有记录', '流程演示文件与预览图齐备', '业务交互有评审结论', '流程原型已获确认')),
        ((20, 25, 35, 20), 85, ('业务需求已映射到方案', '业务数据存储方案完整', '角色权限边界已说明', '业务数据回退有步骤')),
        ((20, 20, 35, 25), 85, ('正常业务路径有用例', '业务失败分支有用例', '跨角色越权有用例', '业务恢复有用例')),
        ((15, 25, 35, 25), 85, ('业务改动文件可追溯', '业务缺陷已有失败证据', '修复后原测试通过', '业务实现记录和评审齐备')),
        ((20, 20, 40, 20), 85, ('业务验证范围已说明', '业务验证结论有记录', '业务回归命令成功', '业务集成已有评审')),
        ((30, 35, 20, 15), 90, ('业务发布获明确授权', '企业站点仅本人可访问', '业务发布后已核验', '业务发布记录可追溯')),
        ((20, 15, 40, 25), 85, ('业务经验有复盘结论', '业务交付有完成阶段', '业务阶段完整且不重复', '业务归档有独立正文')),
    ),
    'c': (
        ((35, 15, 20, 30), 80, ('个人使用目标已指定', '体验开发工具清单已登记', '预览环境有检测结果', '个人项目初始化有记录')),
        ((30, 25, 20, 25), 80, ('用户场景需求有正文', '体验原型有离线文件', '体验预览图已生成', '用户需求已获确认')),
        ((15, 30, 30, 25), 80, ('用户操作路径有记录', '体验演示文件与预览图齐备', '使用体验有评审结论', '体验原型已获确认')),
        ((35, 20, 25, 20), 80, ('用户场景已映射到方案', '个人数据存储方案完整', '个人资料访问边界已说明', '用户数据回退有步骤')),
        ((30, 30, 20, 20), 80, ('核心用户路径有用例', '操作失败有用例', '他人访问私有数据有用例', '用户操作恢复有用例')),
        ((15, 20, 30, 35), 80, ('体验改动文件可追溯', '用户问题已有失败证据', '修复后原测试通过', '体验实现记录和评审齐备')),
        ((25, 25, 25, 25), 80, ('用户体验验证范围已说明', '体验验证结论有记录', '用户路径回归命令成功', '体验集成已有评审')),
        ((25, 30, 30, 15), 90, ('个人发布获明确授权', '个人站点仅本人可访问', '发布后体验已核验', '个人发布记录可追溯')),
        ((35, 15, 25, 25), 80, ('用户体验改进有复盘结论', '个人交付有完成阶段', '体验阶段完整且不重复', '体验归档有独立正文')),
    ),
}


def _scope(stage, product):
    if type(stage) is not int or stage not in range(len(STAGES)) or product not in ('b', 'c'):
        raise ValueError('Invalid artifact scope')


def rubric_name(stage, product):
    _scope(stage, product)
    return f'buildflow-{product}-{STAGES[stage]}-rubric'


def backup(stage, product):
    """Produce independent JSON-compatible data; no project can mutate another's defaults."""
    _scope(stage, product)
    weights, threshold, labels = _DEFAULTS[product][stage]
    return dict(stage=stage, product=product, threshold=threshold, weights=list(weights),
                criteria=[dict(label=name, keywords=[]) for name in labels])


def _words(values, count, limit):
    if (type(values) is not list or len(values) > count or
            any(type(v) is not str or not v or v.strip() != v or len(v) > limit
                or not re.fullmatch(r'[\w ·，、（）()＋+#-]+', v) for v in values) or
            len({v.casefold() for v in values}) != len(values)):
        raise ValueError('Invalid criterion text')
    return list(values)


def validate(stage, product, obj):
    """Accept a bounded data-only schema and return a detached, normalized object."""
    _scope(stage, product)
    if (type(obj) is not dict or set(obj) != {'stage','product','threshold','weights','criteria'} or
            type(obj['stage']) is not int or obj['stage'] != stage or obj['product'] != product):
        raise ValueError('Rubric scope mismatch')
    weights, threshold, criteria = obj['weights'], obj['threshold'], obj['criteria']
    if (type(weights) is not list or len(weights) != 4 or
            any(type(w) is not int or not 1 <= w <= 97 for w in weights) or sum(weights) != 100 or
            type(threshold) is not int or not 1 <= threshold <= 100):
        raise ValueError('Invalid weighting or threshold')
    if (type(criteria) is not list or len(criteria) != 4 or any(
            type(row) is not dict or set(row) not in ({'label'}, {'label','keywords'}) for row in criteria)):
        raise ValueError('Expected four criteria')
    labels = _words([row['label'] for row in criteria], 4, 48)
    # Initialization has no human-authored submission to amend if a keyword is missing.
    normalized = [dict(label=label, keywords=_words(row.get('keywords', []), 8 if stage else 0, 32))
                  for label, row in zip(labels, criteria)]
    return dict(stage=stage, product=product, threshold=threshold, weights=list(weights), criteria=normalized)


def evaluator(stage, product):
    """Generate a fixed evaluator from known constants. No prompt string becomes TypeScript."""
    _scope(stage, product)
    return (_EVALUATOR.replace('__SCOPE__', f'{product}:{stage}')
            .replace('__PREFIX__', f'BuildFlow {product} {STAGES[stage]}'))


_EVALUATOR = r'''function evaluate(ctx: EvaluationContext): EvaluationResult {
  const input = ctx.observation.output;
  const invalid = () => ({ scores: [{ name: "__PREFIX__ verified", dataType: "BOOLEAN" as const,
    value: false, comment: "Invalid artifact evidence" }] });
  if (typeof input !== "string" || input.length > 96 || input.trim() !== input) return invalid();
  const fields = /^bfq:__SCOPE__:(100|[1-9]?[0-9]):(1[0-5]|[0-9]):([1-9][0-9]?(?:,[1-9][0-9]?){3}):(100|[1-9][0-9]?):(0|[1-9][0-9]{0,15})$/.exec(input);
  if (!fields || !Number.isSafeInteger(Number(fields[5]))) return invalid();
  const mask = Number(fields[2]);
  const weights = fields[3].split(",").map(Number);
  if (weights.reduce((a,b) => a+b, 0) !== 100) return invalid();
  const score = weights.reduce((total, weight, i) => total + ((mask & (1 << i)) ? weight : 0), 0);
  const verified = score === Number(fields[1]);
  return { scores: [
    { name: "__PREFIX__ quality", dataType: "NUMERIC", value: score,
      comment: "Recomputed with pinned rubric weights" },
    { name: "__PREFIX__ verified", dataType: "BOOLEAN", value: verified,
      comment: "Declared score agrees with evidence bits" },
    { name: "__PREFIX__ threshold met", dataType: "BOOLEAN", value: verified && score >= Number(fields[4]),
      comment: "Score threshold only. Approval remains local." }
  ] };
}'''
