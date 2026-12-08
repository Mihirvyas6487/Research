import type { ItemStatus, TopComment } from '@painradar/shared';

export interface FilterSettingsInput {
  signalScoreMin: number;
  maxItemAgeDays: number;
  signalPhrases: string[];
  blocklistedCommunities: string[];
}

export interface FilterItemInput {
  source?: string;
  title: string;
  body: string;
  topComments: TopComment[];
  score: number;
  commentCount: number;
  createdAtSource: Date;
  communityLabel: string;
}

export interface SignalEvaluationResult {
  excluded: boolean;
  exclusionReason?: string;
  signalScore: number;
  signalMatches: string[];
  status: Extract<ItemStatus, 'queued_for_extraction' | 'filtered_out'>;
}

const SPAM_PATTERNS = [
  /\b(buy now|promo code|discount code|limited time offer|click here to buy)\b/i,
  /\b(check out my new app|launching today on product hunt|we just launched)\b/i,
];

const QUESTION_COMPLAINT_PATTERNS = [
  /\?/,
  /\b(how do you|anyone else|struggling with|tired of|looking for|is there any|why is it so hard|pain point|nightmare)\b/i,
];

export function evaluateSignal(
  item: FilterItemInput,
  settings: FilterSettingsInput,
  now: Date = new Date(),
): SignalEvaluationResult {
  const ageDays = (now.getTime() - item.createdAtSource.getTime()) / (1000 * 60 * 60 * 24);
  if (ageDays > settings.maxItemAgeDays) {
    return {
      excluded: true,
      exclusionReason: 'max_age_exceeded',
      signalScore: 0,
      signalMatches: [],
      status: 'filtered_out',
    };
  }

  const normalizedCommunity = item.communityLabel.toLowerCase().trim();
  if (
    settings.blocklistedCommunities.some(
      (c) => c.toLowerCase().trim() === normalizedCommunity && normalizedCommunity.length > 0,
    )
  ) {
    return {
      excluded: true,
      exclusionReason: 'blocklisted_community',
      signalScore: 0,
      signalMatches: [],
      status: 'filtered_out',
    };
  }

  const combinedText = [item.title, item.body, ...item.topComments.map((c) => c.text)]
    .join('\n')
    .toLowerCase();

  if (SPAM_PATTERNS.some((pattern) => pattern.test(combinedText))) {
    return {
      excluded: true,
      exclusionReason: 'spam_or_self_promo',
      signalScore: 0,
      signalMatches: [],
      status: 'filtered_out',
    };
  }

  const signalMatches: string[] = [];
  for (const phrase of settings.signalPhrases) {
    const clean = phrase.trim().toLowerCase();
    if (clean && combinedText.includes(clean)) {
      signalMatches.push(phrase.trim());
    }
  }

  const phraseScore = Math.min(signalMatches.length * 1.5, 6.0);
  const engagementScore =
    Math.log10(1 + Math.max(0, item.score)) * 0.8 +
    Math.log10(1 + Math.max(0, item.commentCount)) * 0.7;

  const hasQuestionOrComplaint = QUESTION_COMPLAINT_PATTERNS.some((p) => p.test(combinedText));
  const patternScore = hasQuestionOrComplaint ? 1.0 : 0;

  const signalScore = Number((phraseScore + engagementScore + patternScore).toFixed(2));
  const isPreFilteredComplaint = item.source === 'cfpb' || item.source === 'appstore';
  const status =
    isPreFilteredComplaint || signalScore >= settings.signalScoreMin
      ? 'queued_for_extraction'
      : 'filtered_out';

  return {
    excluded: false,
    signalScore,
    signalMatches,
    status,
  };
}
