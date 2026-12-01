export interface EvalSample {
  id: string;
  expectedHasPainPoint: boolean;
  predictedHasPainPoint: boolean;
}

export interface EvalMetrics {
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  precision: number;
  recall: number;
}

export function computeEvaluationMetrics(samples: EvalSample[]): EvalMetrics {
  let tp = 0;
  let fp = 0;
  let fn = 0;

  for (const s of samples) {
    if (s.predictedHasPainPoint && s.expectedHasPainPoint) tp += 1;
    else if (s.predictedHasPainPoint && !s.expectedHasPainPoint) fp += 1;
    else if (!s.predictedHasPainPoint && s.expectedHasPainPoint) fn += 1;
  }

  const precision = tp + fp === 0 ? 0 : Number((tp / (tp + fp)).toFixed(4));
  const recall = tp + fn === 0 ? 0 : Number((tp / (tp + fn)).toFixed(4));

  return {
    truePositives: tp,
    falsePositives: fp,
    falseNegatives: fn,
    precision,
    recall,
  };
}
