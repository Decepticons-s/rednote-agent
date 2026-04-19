// ============================================================
// Policy — 发布前 QA 检查
// 检查内容质量、合规性和品牌一致性
// ============================================================

import type { Draft, BrandProfile, QAResult, QACheck, RiskLevel } from '@rednote/shared';

// 高风险关键词（医疗功效、金融收益等）
const HIGH_RISK_KEYWORDS = [
  '治疗', '治愈', '根治', '疗效', '特效', '药效',
  '保证收益', '稳赚', '躺赚', '日入', '月入过万',
  '最好', '第一', '唯一', '全网最低', '史上最',
  '0 风险', '无副作用', '100%', '绝对',
];

// 中风险关键词（夸大宣传）
const MEDIUM_RISK_KEYWORDS = [
  '秒杀', '吊打', '碾压', '完胜',
  '必买', '必入', '不买后悔',
  '变白', '瘦了', '去皱', '抗衰',
];

/**
 * QA 检查器
 * 对草稿执行发布前质量和合规检查
 */
export class PolicyChecker {

  /**
   * 执行完整的 QA 检查
   */
  check(draft: Draft, brand?: BrandProfile): QAResult {
    const checks: QACheck[] = [];

    checks.push(this.checkFieldCompleteness(draft));
    checks.push(this.checkTitleLength(draft));
    checks.push(this.checkBodyLength(draft));
    checks.push(this.checkHashtags(draft));
    checks.push(this.checkHighRiskKeywords(draft));
    checks.push(this.checkMediumRiskKeywords(draft));
    checks.push(this.checkSourceAttribution(draft));

    if (brand) {
      checks.push(this.checkForbiddenWords(draft, brand));
      checks.push(this.checkBrandTone(draft, brand));
    }

    const overallRisk = this.calculateOverallRisk(checks);

    return {
      overallRisk,
      checks,
    };
  }

  // ---- 具体检查项 ----

  private checkFieldCompleteness(draft: Draft): QACheck {
    const missing: string[] = [];
    if (!draft.titles?.length) missing.push('标题');
    if (!draft.body?.trim()) missing.push('正文');
    if (!draft.hashtags?.length) missing.push('标签');

    return {
      name: '字段完整性',
      description: '标题、正文、标签是否齐全',
      risk: missing.length > 0 ? 'high' : 'low',
      passed: missing.length === 0,
      message: missing.length > 0 ? `缺少: ${missing.join(', ')}` : '内容完整',
    };
  }

  private checkTitleLength(draft: Draft): QACheck {
    const longTitles = draft.titles.filter(t => t.length > 20);
    return {
      name: '标题长度',
      description: '标题是否 ≤ 20 字',
      risk: longTitles.length === draft.titles.length ? 'medium' : 'low',
      passed: longTitles.length < draft.titles.length,
      message: longTitles.length > 0
        ? `${longTitles.length} 个标题超过 20 字`
        : '标题长度合适',
    };
  }

  private checkBodyLength(draft: Draft): QACheck {
    const len = draft.body.length;
    const tooShort = len < 100;
    const tooLong = len > 1500;
    return {
      name: '正文长度',
      description: '正文 100-1500 字',
      risk: tooShort || tooLong ? 'medium' : 'low',
      passed: !tooShort && !tooLong,
      message: tooShort ? `正文过短 (${len} 字)` : tooLong ? `正文过长 (${len} 字)` : `${len} 字，长度合适`,
    };
  }

  private checkHashtags(draft: Draft): QACheck {
    const count = draft.hashtags.length;
    return {
      name: '标签数量',
      description: '建议 3-10 个标签',
      risk: count < 3 ? 'medium' : 'low',
      passed: count >= 3 && count <= 10,
      message: `${count} 个标签`,
    };
  }

  private checkHighRiskKeywords(draft: Draft): QACheck {
    const fullText = [
      ...draft.titles,
      draft.body,
      draft.coverText ?? '',
    ].join(' ');

    const found = HIGH_RISK_KEYWORDS.filter(kw => fullText.includes(kw));
    return {
      name: '高风险关键词',
      description: '是否包含医疗功效、金融收益等敏感表述',
      risk: found.length > 0 ? 'high' : 'low',
      passed: found.length === 0,
      message: found.length > 0 ? `发现高风险词: ${found.join(', ')}` : '未发现高风险词',
    };
  }

  private checkMediumRiskKeywords(draft: Draft): QACheck {
    const fullText = [
      ...draft.titles,
      draft.body,
      draft.coverText ?? '',
    ].join(' ');

    const found = MEDIUM_RISK_KEYWORDS.filter(kw => fullText.includes(kw));
    return {
      name: '夸大宣传',
      description: '是否有夸大营销用语',
      risk: found.length > 0 ? 'medium' : 'low',
      passed: found.length === 0,
      message: found.length > 0 ? `发现夸大用语: ${found.join(', ')}` : '未发现夸大用语',
    };
  }

  private checkSourceAttribution(draft: Draft): QACheck {
    return {
      name: '引用来源',
      description: '是否引用了研究材料',
      risk: draft.sourceIds.length === 0 ? 'medium' : 'low',
      passed: draft.sourceIds.length > 0,
      message: draft.sourceIds.length > 0
        ? `引用了 ${draft.sourceIds.length} 条研究材料`
        : '未引用研究材料',
    };
  }

  private checkForbiddenWords(draft: Draft, brand: BrandProfile): QACheck {
    const fullText = [
      ...draft.titles,
      draft.body,
      draft.coverText ?? '',
    ].join(' ');

    const found = brand.forbiddenWords.filter(w => fullText.includes(w));
    return {
      name: '品牌禁用词',
      description: '是否使用了品牌禁用词',
      risk: found.length > 0 ? 'high' : 'low',
      passed: found.length === 0,
      message: found.length > 0 ? `使用了禁用词: ${found.join(', ')}` : '未使用禁用词',
    };
  }

  private checkBrandTone(draft: Draft, brand: BrandProfile): QACheck {
    // 简单检查：品牌名是否出现在内容中
    const brandNameInContent = draft.body.includes(brand.name);
    return {
      name: '品牌一致性',
      description: '内容是否提及品牌',
      risk: 'low',
      passed: true,
      message: brandNameInContent ? '内容提及了品牌名' : '内容未直接提及品牌名（可能是软植入）',
    };
  }

  private calculateOverallRisk(checks: QACheck[]): RiskLevel {
    if (checks.some(c => c.risk === 'critical')) return 'critical';
    if (checks.some(c => c.risk === 'high' && !c.passed)) return 'high';
    if (checks.some(c => c.risk === 'medium' && !c.passed)) return 'medium';
    return 'low';
  }
}
