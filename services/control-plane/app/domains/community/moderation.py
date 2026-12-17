"""P1-C 机审规则（纯函数）：敏感词、PII 正则、风险分与自动打码。

设计要点（见 ADR-0009）：
- 标题/正文/标签/联系方式全部运行敏感词；正文类字段还对手机号/学号/身份证自动打码；
- 联系方式是结构化字段：整段手机号不视为违规，但学号/身份证与敏感词仍命中；
- matched_rules 可解释（记录规则名与命中词，不记录明文 PII 取值），仅用于管理台复核。
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from app.core.config import settings

# 内置最小敏感词库（词 -> 风险权重）。仅覆盖高风险明显违规词，避免误伤正常校园内容。
BUILTIN_SENSITIVE_WORDS: dict[str, float] = {
    "代考": 0.9,
    "替考": 0.9,
    "卖答案": 0.9,
    "枪手": 0.8,
    "赌博": 0.8,
    "博彩": 0.8,
    "六合彩": 0.8,
    "毒品": 0.95,
    "冰毒": 0.95,
    "大麻": 0.9,
    "色情": 0.9,
    "约炮": 0.95,
    "裸聊": 0.95,
    "援交": 0.95,
    "卖淫": 0.95,
    "刷单": 0.7,
    "套现": 0.7,
    "傻逼": 0.6,
    "操你": 0.7,
}
EXTRA_SENSITIVE_WORD_WEIGHT = 0.7

ID_CARD_RE = re.compile(r"(?<![0-9A-Za-z])\d{17}[\dXx](?![0-9A-Za-z])")
STUDENT_ID_RE = re.compile(r"(?<![0-9A-Za-z])(?:19|20)\d{2}\d{6,8}(?![0-9A-Za-z])")
PHONE_RE = re.compile(r"(?<!\d)(?:\+?86[-\s]?)?1[3-9]\d{9}(?!\d)")

# 执行顺序：先匹配更长的身份证，再学号，最后手机号，避免重复命中/误打码
PII_RULES: tuple[tuple[str, str, float, re.Pattern[str]], ...] = (
    ("id_card", "身份证", 0.65, ID_CARD_RE),
    ("student_id", "学号", 0.55, STUDENT_ID_RE),
    ("phone", "手机号", 0.25, PHONE_RE),
)
PII_RULE_ORDER = ("phone", "student_id", "id_card")
PII_WEIGHTS = {key: weight for key, _label, weight, _pattern in PII_RULES}

REPORT_REASON_WEIGHTS: dict[str, float] = {
    "fraud": 0.8,
    "privacy": 0.8,
    "abuse": 0.7,
    "inappropriate": 0.6,
    "spam": 0.4,
    "other": 0.3,
}


@dataclass
class ModerationResult:
    title: str
    body: str
    tags: list[str]
    contact: str
    risk_score: float
    matched_rules: list[str]
    preview: str


def _sensitive_words(extra_words: tuple[str, ...] | list[str] = ()) -> dict[str, float]:
    words = dict(BUILTIN_SENSITIVE_WORDS)
    for raw in settings.community_sensitive_words.split(","):
        word = raw.strip()
        if word:
            words.setdefault(word, EXTRA_SENSITIVE_WORD_WEIGHT)
    # P1-E1 学校自定义敏感词：追加在全局词库之后（权重 0.7，去重）
    for raw in extra_words:
        word = raw.strip()
        if word:
            words.setdefault(word, EXTRA_SENSITIVE_WORD_WEIGHT)
    return words


def _scan_words(text: str, words: dict[str, float]) -> dict[str, float]:
    lowered = text.lower()
    hits: dict[str, float] = {}
    for word, weight in words.items():
        if word.lower() in lowered:
            hits[word] = weight
    return hits


def _mask_pii(text: str, *, include_phone: bool) -> tuple[str, dict[str, int]]:
    counts: dict[str, int] = {}
    masked = text
    for key, label, _weight, pattern in PII_RULES:
        if key == "phone" and not include_phone:
            continue
        masked, replaced = pattern.subn(f"[已打码:{label}]", masked)
        if replaced:
            counts[key] = replaced
    return masked, counts


def moderate_post(
    *,
    title: str,
    body: str,
    tags: list[str],
    contact: str,
    extra_words: tuple[str, ...] | list[str] = (),
) -> ModerationResult:
    """对帖子字段执行机审并返回打码后的内容、风险分与可解释规则列表。"""
    words = _sensitive_words(extra_words)

    word_hits: dict[str, float] = {}
    for text in (title, body, *tags, contact):
        for word, weight in _scan_words(text, words).items():
            word_hits[word] = max(weight, word_hits.get(word, 0.0))

    masked_title, title_counts = _mask_pii(title, include_phone=True)
    masked_body, body_counts = _mask_pii(body, include_phone=True)
    pii_counts: dict[str, int] = {}
    for key, count in title_counts.items():
        pii_counts[key] = pii_counts.get(key, 0) + count
    for key, count in body_counts.items():
        pii_counts[key] = pii_counts.get(key, 0) + count

    masked_tags: list[str] = []
    for tag in tags:
        masked_tag, tag_counts = _mask_pii(tag, include_phone=True)
        masked_tags.append(masked_tag)
        for key, count in tag_counts.items():
            pii_counts[key] = pii_counts.get(key, 0) + count

    # 联系方式允许手机号，但仍扫描学号/身份证（敏感词在上方已统一扫描）
    masked_contact, contact_counts = _mask_pii(contact, include_phone=False)
    for key, count in contact_counts.items():
        pii_counts[key] = pii_counts.get(key, 0) + count

    matched_rules: list[str] = [
        f"sensitive_word:{word}"
        for word in sorted(word_hits, key=lambda item: (-word_hits[item], item))
    ]
    pii_weights: list[float] = []
    for key in PII_RULE_ORDER:
        if pii_counts.get(key):
            matched_rules.append(f"pii.{key}")
            pii_weights.append(PII_WEIGHTS[key])

    word_score = max(word_hits.values()) if word_hits else 0.0
    if len(word_hits) > 1:
        word_score = min(1.0, word_score + 0.05 * (len(word_hits) - 1))
    pii_score = max(pii_weights) if pii_weights else 0.0
    if len(pii_weights) > 1:
        pii_score = min(1.0, pii_score + 0.05 * (len(pii_weights) - 1))

    risk_score = round(min(1.0, max(word_score, pii_score)), 2)
    preview = f"{masked_title}｜{masked_body}"[:200]
    return ModerationResult(
        title=masked_title,
        body=masked_body,
        tags=masked_tags,
        contact=masked_contact,
        risk_score=risk_score,
        matched_rules=matched_rules,
        preview=preview,
    )


def score_report(reason: str, prior_open_reports: int) -> tuple[float, list[str]]:
    """举报审核项的风险分：原因权重 + 同目标已有待处理举报数量加成。"""
    base = REPORT_REASON_WEIGHTS.get(reason, 0.3)
    rules = [f"report.reason:{reason}"]
    score = base
    if prior_open_reports > 0:
        score = min(1.0, score + min(0.2, 0.05 * prior_open_reports))
        rules.append(f"report.repeat:{prior_open_reports}")
    return round(score, 2), rules
