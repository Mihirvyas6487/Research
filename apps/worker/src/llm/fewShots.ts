export interface FewShotExample {
  inputTitle: string;
  inputBody: string;
  outputJson: string;
}

export const EXTRACTION_FEW_SHOTS: FewShotExample[] = [
  {
    inputTitle: 'Ask HN: How do you reconcile Stripe payouts with QuickBooks?',
    inputBody:
      'Every Friday I spend 3 hours exporting CSVs from Stripe and manually matching fees in QuickBooks. We tried Zapier but it broke on refunds.',
    outputJson: JSON.stringify({
      hasPainPoint: true,
      painPoints: [
        {
          who: 'small business founder or bookkeeper',
          problem:
            'Reconciling Stripe payouts and processing fees with QuickBooks requires manual weekly CSV exports because existing automations break on refunds.',
          workaround: 'Exporting CSVs from Stripe every Friday and matching fees manually',
          toolsMentioned: ['Stripe', 'QuickBooks', 'Zapier'],
          painLevel: 4,
          payingSignal: 'weak',
          evidenceQuote:
            'Every Friday I spend 3 hours exporting CSVs from Stripe and manually matching fees in QuickBooks.',
          confidence: 0.92,
        },
      ],
    }),
  },
  {
    inputTitle: 'Show HN: My new weekend weather app',
    inputBody: 'Built a minimal weather dashboard using React and OpenMeteo.',
    outputJson: JSON.stringify({
      hasPainPoint: false,
      painPoints: [],
    }),
  },
];
